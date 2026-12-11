// A host that keeps workbooks on its own server: the server (server.ts) keeps them in a backend
// and gives each workbook's log over HTTP; the client (client.ts) is a backend that calls it.
// The backend conformance suite checks the client, then two people edit one workbook through
// the server and follow each other.
//
//   node main.ts

import { load } from '@usual-office/core';
import { Document } from '@usual-office/core/docs';
import { testBackend } from '@usual-office/core/testing';
import { Sheets } from '@usual-office/core/sheets';
import { openWorkbook, type Session } from '@usual-office/session';
import { memoryBackend } from '@usual-office/session/memory';

import { HttpBackend } from './client.ts';
import { serve } from './server.ts';

await load({ engines: ['book', 'docs', 'sheets'] });

// The server keeps workbooks in memory; a real one keeps them in its database.
const server = await serve(memoryBackend());
const client = new HttpBackend(server.url);

try {
  // The client does what any backend must.
  const failures = await testBackend(() => client);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else {
    console.log(`${await together()} (testBackend passed)`);
  }
} finally {
  await server.close();
}

/** Two sessions edit one workbook, a document tab and a sheet, through the server. */
async function together(): Promise<string> {
  using doc = Document.create();
  doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
  using grids = Sheets.create();
  grids.apply({ type: 'renameSheet', sheet: grids.sheets()[0]?.id ?? '', name: 'Sheet1' });
  const first = grids.sheets()[0]?.id ?? '';
  await client.create(
    {
      id: 'w1',
      name: 'Budget',
      timezone: 'Europe/Berlin',
      tabs: [
        { id: 'd1', kind: 'document', name: 'Notes' },
        { id: 's1', kind: 'sheet', name: 'Sheet1', part: 'sheet-1' },
      ],
    },
    [
      { of: 'd1', json: doc.toJson() },
      { of: 'sheets', json: grids.toJson().replaceAll(first, 'sheet-1') },
    ],
  );

  const open = (name: string) =>
    openWorkbook({
      backend: client,
      id: 'w1',
      author: { id: name.toLowerCase(), kind: 'person', name },
      presence: client.presence('w1'),
    });
  await using ana = await open('Ana');
  await using ben = await open('Ben');

  // Both edit at once: one of them is behind, and applies the other's change first.
  ana.edit(ana.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'Hi' }));
  ben.edit(ben.change().sheets({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '7' }));
  ana.presence.set({ tab: 'd1' });
  await Promise.all([ana.flush(), ben.flush()]);

  await until(() => ana.revision === 2 && state(ana) === state(ben));
  await until(() => ben.presence.peers().some((p) => p.author.name === 'Ana'));
  const cell = ben.workbook.engine<Sheets>('sheets')?.cell('sheet-1', 0, 0)?.input;
  const seen = ben.presence.peers().map((p) => `${p.author.name} on ${String(p.tab)}`);
  return `Ana and Ben agree at revision ${ben.revision}: cell A1 is ${cell}; Ben sees ${seen.join(', ')}`;
}

/** What a session has: its revision, the document and the grids. */
function state(s: Session): string {
  const doc = s.workbook.engine<Document>('d1')?.toJson();
  return `${s.revision} ${doc} ${s.workbook.engine<Sheets>('sheets')?.toJson()}`;
}

/** Waits until `done`; throws after two seconds. */
async function until(done: () => boolean): Promise<void> {
  for (const end = Date.now() + 2000; !done();) {
    if (Date.now() > end) throw new Error(`Still waiting for ${String(done)}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

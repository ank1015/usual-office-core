// A workbook holding documents and tallies, a kind of tab the core has never heard of, run in
// Node from the example's own wasm bundle (src/lib.rs: `usual_bundle::bundle!`). Build it with
// ./build.sh, then: node main.ts

import { readFileSync } from 'node:fs';
import { WorkbookRuntime } from '@usual-office/core/server';
import { initSync, WorkbookRuntime as TallyBundle } from './pkg/usual_example_custom_engine.js';

initSync({
  module: readFileSync(new URL('./pkg/usual_example_custom_engine_bg.wasm', import.meta.url)),
});

const book = {
  id: 'w1',
  name: 'Votes',
  timezone: 'UTC',
  tabs: [
    { id: 'd1', kind: 'document', name: 'Notes' },
    { id: 't1', kind: 'tally', name: 'Votes' },
  ],
};
using wb = WorkbookRuntime.fromBookJson(JSON.stringify(book), { WorkbookRuntime: TallyBundle });
console.log(
  'engines:',
  wb
    .engines()
    .map((e) => e.kind)
    .join(', '),
);
wb.mountNew('document', 'd1');
wb.mountNew('tally', 't1');

const bot = { id: 'bot', kind: 'agent', name: 'Bot' } as const;
const change = (id: string, parts: unknown[]) =>
  JSON.stringify({ id, author: bot, time: { unixMs: Date.now(), utcOffsetMinutes: 0 }, parts });

// One change across both engines, all or none.
const applied = wb.applyChangeJson(
  change('c1', [
    { kind: 'tally', tab: 't1', ops: [{ type: 'add', counter: 'yes', by: 3 }] },
    {
      kind: 'document',
      tab: 'd1',
      ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: 'Three votes so far.' }],
    },
  ]),
);
console.log('touched:', applied.touched.join(', '));

// A refused part leaves the document as it was too.
try {
  wb.applyChangeJson(
    change('c2', [
      {
        kind: 'document',
        tab: 'd1',
        ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: '!' }],
      },
      { kind: 'tally', tab: 't1', ops: [{ type: 'add', counter: 'yes', by: -10 }] },
    ]),
  );
  throw new Error('the change should have been refused');
} catch (error) {
  console.log('refused:', (error as Error).message);
}

// Another tab links to a count; the tally saves like any engine.
const link = wb.linkValue('t1', { anchor: 'yes' });
console.log('link:', JSON.stringify(link));
console.log('tally:', wb.tabJson('t1'));
const saved = wb.checkpointFullPacked('t1');
wb.unmountTab('t1');
wb.mountPacked('tally', 't1', saved);
if (!('value' in link) || wb.tabJson('t1') !== '{"counters":{"yes":3}}') {
  throw new Error('the tally did not come back as it was');
}
if (wb.tabJson('d1').includes('!')) throw new Error('the refused change was kept');
console.log('ok');

// spec/changes "The log": copies of one workbook kept by its changes, through the in-memory
// backend. Each copy commits its edits in order and follows the others'; a copy that was behind
// takes back its own, applies the others' and applies its own again.
import { expect, test } from 'vitest';

import type { Opened, WorkbookSession } from '../../packages/core/src/backend.ts';
import { applyChange, Book, type Change, type Part } from '../../packages/core/src/book.ts';
import { WorkbookCopy } from '../../packages/core/src/copy.ts';
import { Document } from '../../packages/core/src/index.ts';
import { MemoryBackend } from '../../packages/core/src/memoryBackend.ts';
import { Workbook } from '../../packages/core/src/sheets.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const time = { unixMs: 1_765_190_400_000, utcOffsetMinutes: 60 };
const change = (id: string, ...parts: Part[]): Change => ({ id, author: ana, time, parts });
const cell = (row: number, input: string): Part => ({
  kind: 'sheets',
  ops: [{ type: 'setCell', sheet: 'sheet-1', row, col: 0, input }],
});
const rename = (id: string, name: string): Part => ({
  kind: 'book',
  ops: [{ type: 'renameTab', id, name }],
});

const BOOK = {
  id: 'w1',
  name: 'Budget',
  timezone: 'Europe/Berlin',
  tabs: [
    { id: 'd1', kind: 'document' as const, name: 'Notes' },
    { id: 's1', kind: 'sheet' as const, name: 'Sheet1', sheet: 'sheet-1' },
  ],
};

async function created() {
  const backend = new MemoryBackend();
  await backend.create('w1', BOOK, [
    { of: 'd1', json: Document.create().toJson() },
    { of: 'sheets', json: Workbook.create().toJson() },
  ]);
  return backend;
}

/** One copy: the engines opened from the backend, its own changes after them. */
function copyOf(session: WorkbookSession, opened: Opened) {
  const content = (of: string) => opened.contents.find((c) => c.of === of)?.json ?? '';
  const book = Book.from(opened.book);
  const doc = Document.fromJson(content('d1'));
  const grids = Workbook.fromJson(content('sheets'));
  const holder = {
    book,
    document: (tab: string) => (tab === 'd1' ? doc : undefined),
    sheets: () => ({
      apply: grids.apply.bind(grids),
      sheets: () => grids.sheets(),
      lastChange: () => grids.lastChange(),
      setLastChange: (id: string | undefined) => grids.setLastChange(id),
    }),
    canvas: () => undefined,
  };
  for (const accepted of opened.changes) applyChange(accepted.change, holder);
  const last = opened.changes.at(-1)?.revision ?? opened.revision;
  const dropped: string[] = [];
  const copy = new WorkbookCopy(session, holder, last, {
    dropped: (c) => dropped.push(c.id),
  });
  const state = () => [book.toJson(), doc.toJson(), grids.toJson()];
  return { copy, book, grids, state, dropped };
}

async function open(backend: MemoryBackend) {
  const session = backend.session('w1');
  return copyOf(session, await session.open());
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

test('[CHANGE-LOG-001] [CHANGE-LOG-002] [CHANGE-LOG-004] a copy follows the changes another commits', async () => {
  const backend = await created();
  const a = await open(backend);
  const b = await open(backend);
  a.copy.edit(change('c1', cell(0, '1')));
  a.copy.edit(
    change('c2', cell(1, '=A1*2'), rename('s1', 'Plan'), {
      kind: 'sheets',
      ops: [{ type: 'renameSheet', sheet: 'sheet-1', name: 'Plan' }],
    }),
  );
  expect(a.copy.saved).toBe(false);
  await a.copy.flush();
  expect(a.copy.saved).toBe(true);
  expect(a.copy.revision).toBe(2);
  await settle();
  expect(b.copy.revision).toBe(2);
  expect(b.state()).toEqual(a.state());
  // A third copy opened now applies the same changes and is the same.
  expect((await open(backend)).state()).toEqual(a.state());
});

test('[CHANGE-LOG-003] a copy that was behind applies the others first, then its own again', async () => {
  const backend = await created();
  const a = await open(backend);
  const b = await open(backend);
  a.copy.edit(change('a1', cell(0, '1')));
  b.copy.edit(change('b1', cell(1, '=A1+RAND()*0')));
  await a.copy.flush();
  // b's commit is answered with a's change: b takes back its own, applies a's, then its own.
  await b.copy.flush();
  await settle();
  expect(b.copy.revision).toBe(2);
  expect(a.copy.revision).toBe(2);
  expect(b.dropped).toEqual([]);
  expect(a.state()).toEqual(b.state());
  expect(a.grids.lastChange()).toBe('b1');
  expect((await open(backend)).state()).toEqual(a.state());
});

test('[CHANGE-LOG-003] an own change that no longer applies is dropped, and the copies agree', async () => {
  const backend = await created();
  const a = await open(backend);
  const b = await open(backend);
  a.copy.edit(change('a1', rename('d1', 'Plan')));
  b.copy.edit(
    change('b1', rename('s1', 'Plan'), {
      kind: 'sheets',
      ops: [{ type: 'renameSheet', sheet: 'sheet-1', name: 'Plan' }],
    }),
  );
  b.copy.edit(change('b2', cell(0, 'kept')));
  await a.copy.flush();
  await b.copy.flush();
  await settle();
  expect(b.dropped).toEqual(['b1']);
  expect(b.book.value.tabs.map((t) => t.name)).toEqual(['Plan', 'Sheet1']);
  expect(a.state()).toEqual(b.state());
  expect(a.copy.revision).toBe(2);
});

test('[CHANGE-LOG-004] [CHANGE-LOG-006] a copy that missed changes reads them; one folded past opens again', async () => {
  const backend = await created();
  const a = await open(backend);
  const asleep = await open(backend);
  const b = backend.session('w1');
  const opened = await b.open();
  const late = copyOf(b, opened);
  a.copy.edit(change('a1', cell(0, '1')));
  await a.copy.flush();
  await late.copy.catchUp();
  expect(late.state()).toEqual(a.state());

  // Folded: content at revision 1, and a copy opened from it is the same as one from the log.
  backend.fold('w1', 1, a.book.value, [
    { of: 'd1', json: Document.create().toJson() },
    { of: 'sheets', json: a.grids.toJson() },
  ]);
  expect((await open(backend)).state()).toEqual(a.state());
  let reopened = false;
  const stale = copyOf(backend.session('w1'), { ...opened, changes: [] });
  stale.copy.events.reopen = () => (reopened = true);
  await stale.copy.catchUp();
  expect(reopened).toBe(true);
  void asleep;
});

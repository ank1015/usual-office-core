// spec/changes "The log": copies of one workbook kept by its changes, through the in-memory
// backend. Each copy commits its edits in order and follows the others'; a copy that was behind
// takes back its own, applies the others' and applies its own again.
import { expect, test } from 'vitest';

import type { WorkbookSession } from '../../packages/core/src/backend.ts';
import {
  applyChange,
  Book,
  type Change,
  type Part,
  type Time,
} from '../../packages/core/src/book.ts';
import { type MoveOwn, WorkbookCopy } from '../../packages/core/src/copy.ts';
import { Document } from '../../packages/core/src/index.ts';
import { MemoryBackend } from '../../packages/core/src/memoryBackend.ts';
import { Access, protectionHash, Workbook } from '../../packages/core/src/sheets.ts';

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
const text = (value: string): Part => ({
  kind: 'document',
  tab: 'd1',
  ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: value }],
});
const renameSheet = (name: string): Part[] => [
  rename('s1', name),
  { kind: 'sheets', ops: [{ type: 'renameSheet', sheet: 'sheet-1', name }] },
];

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
  await backend.create(BOOK, [
    { of: 'd1', json: Document.create().toJson() },
    { of: 'sheets', json: Workbook.create().toJson() },
  ]);
  return backend;
}

/** One copy: the book and the engines asked for, each brought to the latest revision. */
async function open(
  backend: MemoryBackend,
  engines: ('d1' | 'sheets')[] = ['d1', 'sheets'],
  move?: MoveOwn,
) {
  const session: WorkbookSession = backend.session('w1');
  const opened = await session.open();
  const book = Book.from(opened.book);
  let doc: Document | undefined;
  let grids: Workbook | undefined;
  const holder = {
    book,
    document: (tab: string) => (tab === 'd1' ? doc : undefined),
    sheets: () =>
      grids && {
        // Others' accepted changes, and reverses, are applied without checking access again.
        apply: (
          ops: Parameters<Workbook['apply']>[0],
          clock: Time,
          id?: string,
          accepted?: boolean,
        ) => {
          if (!grids) throw new Error('no grids');
          if (!accepted) return grids.apply(ops, clock, id);
          const own = grids.swapAccess(Access.accepted());
          try {
            return grids.apply(ops, clock, id);
          } finally {
            grids.swapAccess(own).free();
          }
        },
        sheets: () => grids?.sheets() ?? [],
        lastChange: () => grids?.lastChange(),
        setLastChange: (id: string | undefined) => grids?.setLastChange(id),
      },
    canvas: () => undefined,
  };
  for (const accepted of opened.changes)
    applyChange(accepted.change, holder, { only: (e) => e === 'book' });
  const dropped: string[] = [];
  const gone: string[] = [];
  const copy = new WorkbookCopy(session, holder, opened.revision, {
    dropped: (c) => dropped.push(c.id),
    gone: (c) => gone.push(c.id),
    ...(move && { move }),
    contents: () => [
      { of: 'book', json: book.toJson() },
      ...(doc ? [{ of: 'd1', json: doc.toJson() }] : []),
      ...(grids ? [{ of: 'sheets', json: grids.toJson() }] : []),
    ],
  });
  const attach = async (engine: 'd1' | 'sheets') => {
    const content = await session.content(engine);
    if (!content) throw new Error(`no ${engine}`);
    if (engine === 'd1') doc = Document.fromJson(content.json);
    else grids = Workbook.fromJson(content.json);
    await copy.attach(engine, content.revision);
  };
  for (const engine of engines) await attach(engine);
  const state = () => [book.toJson(), doc?.toJson(), grids?.toJson()];
  return { copy, book, grids: () => grids, state, dropped, gone, attach };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

test('[CHANGE-LOG-004] [CHANGE-LOG-003] changes that come together are followed together: own changes are moved past them once', async () => {
  const backend = await created();
  const a = await open(backend);
  const asked: { own: string[]; past: string[] }[] = [];
  const move: MoveOwn = (_, own, past) => {
    asked.push({ own: own.map((c) => c.id), past: past.map((c) => c.id) });
    return own.map((c) => ({ change: c }));
  };
  const b = await open(backend, ['d1', 'sheets'], move);
  b.copy.edit(change('b1', cell(9, 'mine')));
  a.copy.edit(change('a1', cell(0, '1')));
  a.copy.edit(change('a2', cell(1, '2')));
  a.copy.edit(change('a3', cell(2, '3')));
  await a.copy.flush();
  await settle();
  expect(asked).toEqual([{ own: ['b1'], past: ['a1', 'a2', 'a3'] }]);
  await b.copy.flush();
  await settle();
  expect(b.copy.revision).toBe(4);
  expect(a.state()).toEqual(b.state());
});

test('[CHANGE-LOG-001] [CHANGE-LOG-002] [CHANGE-LOG-004] a copy follows the changes another commits', async () => {
  const backend = await created();
  const a = await open(backend);
  const b = await open(backend);
  a.copy.edit(change('c1', cell(0, '1'), text('Hi')));
  a.copy.edit(change('c2', cell(1, '=A1*2'), ...renameSheet('Plan')));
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
  expect(a.grids()?.lastChange()).toBe('b1');
  expect((await open(backend)).state()).toEqual(a.state());
});

test('[CHANGE-LOG-003] an own change that no longer applies is dropped, and the copies agree', async () => {
  const backend = await created();
  const a = await open(backend);
  const b = await open(backend);
  a.copy.edit(change('a1', rename('d1', 'Plan')));
  b.copy.edit(change('b1', ...renameSheet('Plan')));
  b.copy.edit(change('b2', cell(0, 'kept')));
  await a.copy.flush();
  await b.copy.flush();
  await settle();
  expect(b.dropped).toEqual(['b1']);
  expect(b.book.value.tabs.map((t) => t.name)).toEqual(['Plan', 'Sheet1']);
  expect(a.state()).toEqual(b.state());
  expect(a.copy.revision).toBe(2);
});

test('[CHANGE-LOG-003] a copy given a move function applies its own changes as moved past the others', async () => {
  const backend = await created();
  const a = await open(backend);
  const asked: { name: string | undefined; own: string[]; past: string[] }[] = [];
  const move: MoveOwn = (holder, own, past) => {
    // Asked with the engines as both started from: a's rename is not applied yet.
    asked.push({
      name: holder.book.value.tabs[0]?.name,
      own: own.map((c) => c.id),
      past: past.map((c) => c.id),
    });
    return own.map((c) =>
      c.id === 'b1'
        ? { change: { ...c, parts: [cell(5, 'moved')] } }
        : c.id === 'b2'
          ? { refused: new Error('taken') }
          : { gone: true },
    );
  };
  const b = await open(backend, ['d1', 'sheets'], move);
  a.copy.edit(change('a1', rename('d1', 'Plan')));
  b.copy.edit(change('b1', cell(0, 'made')));
  b.copy.edit(change('b2', rename('d1', 'Other')));
  b.copy.edit(change('b3', cell(1, 'gone')));
  await a.copy.flush();
  await b.copy.flush();
  await settle();
  expect(asked).toEqual([{ name: 'Notes', own: ['b1', 'b2', 'b3'], past: ['a1'] }]);
  expect(b.dropped).toEqual(['b2']);
  expect(b.gone).toEqual(['b3']);
  expect(b.copy.revision).toBe(2);
  const cells = b
    .grids()
    ?.cells('sheet-1')
    .map((c) => [c.row, c.input]);
  expect(cells).toEqual([[5, 'moved']]);
  expect(b.book.value.tabs[0]?.name).toBe('Plan');
  expect(a.state()).toEqual(b.state());
});

test('[CHANGE-LOG-004] a copy follows only the engines it has open, and attaches one later', async () => {
  const backend = await created();
  const a = await open(backend);
  const docOnly = await open(backend, ['d1']);
  a.copy.edit(change('a1', cell(0, '7'), text('Hi')));
  a.copy.edit(change('a2', ...renameSheet('Plan')));
  await a.copy.flush();
  await settle();
  expect(docOnly.copy.revision).toBe(2);
  expect(docOnly.state().slice(0, 2)).toEqual(a.state().slice(0, 2));
  // The grids opened now are brought to the copy's revision.
  await docOnly.attach('sheets');
  expect(docOnly.state()).toEqual(a.state());
});

test('[CHANGE-LOG-004] [CHANGE-LOG-006] a copy that missed changes reads them; one folded past opens again', async () => {
  const backend = await created();
  const a = await open(backend);
  const late = await open(backend);
  late.copy[Symbol.dispose]();
  a.copy.edit(change('a1', cell(0, '1')));
  await a.copy.flush();
  await late.copy.catchUp();
  expect(late.state()).toEqual(a.state());

  // Folded: every engine's content at revision 1, and a copy opened from it is the same.
  const stale = await open(backend);
  stale.copy[Symbol.dispose]();
  a.copy.edit(change('a2', cell(1, '2')));
  await a.copy.flush();
  await a.copy.fold();
  backend.compact('w1');
  const fresh = await open(backend);
  expect(fresh.copy.revision).toBe(2);
  expect(fresh.state()).toEqual(a.state());
  let reopened = false;
  const older = new WorkbookCopy(backend.session('w1'), stale.copy.holder, 0, {
    reopen: () => (reopened = true),
  });
  await older.catchUp();
  expect(reopened).toBe(true);
});

test("[CHANGE-LOG-003] [CHANGE-SAME-003] others' changes apply whatever this copy has unlocked", async () => {
  const backend = await created();
  const a = await open(backend);
  const b = await open(backend);
  a.copy.edit(
    change('protect', {
      kind: 'sheets',
      ops: [
        {
          type: 'setSheetProtection',
          sheet: 'sheet-1',
          protection: { enabled: true, allowed: [], password: protectionHash('secret') },
        },
      ],
    }),
  );
  await a.copy.flush();
  await settle();
  // a unlocks the sheet and edits it; b, which does not know the password, follows.
  a.grids()?.accessProtection('sheet-1', undefined, 'secret');
  a.copy.edit(change('a1', cell(0, 'by a')));
  expect(() => b.copy.edit(change('b1', cell(1, 'by b')))).toThrow();
  await a.copy.flush();
  await settle();
  expect(b.copy.revision).toBe(2);
  expect(b.state()).toEqual(a.state());
  expect(b.grids()?.protectionPaused('sheet-1')).toBe(false);
});

test("[CHANGE-LOG-010] an own change that comes back among the others' is not applied again", async () => {
  const backend = await created();
  const a = await open(backend);
  // A page closed after its commit was accepted, before it was told: its change was kept, and
  // the page opened next, at the revision before it, commits it again.
  const closed = await open(backend);
  closed.copy[Symbol.dispose]();
  const kept = change('k1', {
    kind: 'sheets',
    ops: [{ type: 'insertRows', sheet: 'sheet-1', at: 0, count: 1 }],
  });
  a.copy.edit(kept);
  await a.copy.flush();
  const accepted: string[] = [];
  const again = new WorkbookCopy(backend.session('w1'), closed.copy.holder, 0, {
    accepted: (changes) => accepted.push(...changes.map((c) => c.id)),
  });
  again.edit(kept);
  await again.flush();
  expect(accepted).toEqual(['k1']);
  expect(again.revision).toBe(1);
  expect(closed.state()).toEqual(a.state());
  expect(await backend.session('w1').accepted?.(['k1', 'k2'])).toEqual(new Set(['k1']));
});

test('[CHANGE-LOG-005] a change an editor applied itself is queued with its reverse', async () => {
  const backend = await created();
  const a = await open(backend);
  const b = await open(backend);
  const grids = a.grids();
  if (!grids) throw new Error('no grids');
  const before = grids.lastChange();
  const made = change('e1', cell(0, 'typed'));
  const { reverse } = grids.apply(cell(0, 'typed').ops as never, time, 'e1');
  a.copy.record(
    made,
    { ...made, id: 'e1:undo', parts: [{ kind: 'sheets', ops: reverse }] },
    before,
  );
  // b commits first: a takes its own back with that reverse, and applies it again.
  b.copy.edit(change('b1', cell(1, 'other')));
  await b.copy.flush();
  await a.copy.flush();
  await settle();
  expect(a.copy.revision).toBe(2);
  expect(a.state()).toEqual(b.state());
  expect(a.grids()?.lastChange()).toBe('e1');
});

// spec/changes through the engine's TypeScript interface: the workbook's structure as operations,
// and a change applied across engines, all or none, with its reverse.
import { expect, test } from 'vitest';

import {
  applyChange,
  Book,
  type Change,
  type ChangeHolder,
  type Part,
} from '../../packages/core/src/book.ts';
import { CoreError, Document } from '../../packages/core/src/index.ts';
import { Workbook } from '../../packages/core/src/sheets.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const time = { unixMs: 1_765_190_400_000, utcOffsetMinutes: 60 };
const change = (id: string, ...parts: Part[]): Change => ({ id, author: ana, time, parts });

function refusal(fn: () => unknown): CoreError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return error as CoreError;
  }
  throw new Error('expected a refusal');
}

/** A workbook of a document (d1) and a sheet (s1, the grids' sheet-1), with its engines. */
function workbook() {
  const book = Book.from({
    id: 'w1',
    name: 'Budget',
    timezone: 'Europe/Berlin',
    tabs: [
      { id: 'd1', kind: 'document', name: 'Notes' },
      { id: 's1', kind: 'sheet', name: 'Sheet1', sheet: 'sheet-1' },
    ],
  });
  const doc = Document.create();
  const grids = Workbook.create();
  const holder: ChangeHolder = {
    book,
    document: (tab) => (tab === 'd1' ? doc : undefined),
    sheets: () => ({
      apply: (ops, clock, id) => grids.apply(ops, clock, id),
      sheets: () => grids.sheets(),
      lastChange: () => grids.lastChange(),
      setLastChange: (id) => grids.setLastChange(id),
    }),
    canvas: () => undefined,
  };
  const state = () => [book.toJson(), doc.toJson(), grids.toJson()];
  return { book, doc, grids, holder, state };
}

test('[CHANGE-BOOK-002] [CHANGE-BOOK-003] the structure changes by operations, checked', () => {
  using book = Book.from({
    id: 'w1',
    name: 'Budget',
    timezone: 'UTC',
    tabs: [
      { id: 'a', kind: 'document', name: 'Notes' },
      { id: 'b', kind: 'canvas', name: 'Board' },
    ],
  });
  const before = book.toJson();
  const reverse = book.apply([
    { type: 'addTab', tab: { id: 'c', kind: 'html', name: 'Page' }, at: 1 },
    { type: 'setTabGroup', id: 'a', group: { id: 'g', name: 'Work' } },
    { type: 'setTabGroup', id: 'c', group: { id: 'g', name: 'Work' } },
  ]);
  expect(book.value.tabs.map((t) => t.id)).toEqual(['a', 'c', 'b']);
  expect(book.value.tabs[1]?.group).toEqual({ id: 'g', name: 'Work' });
  book.apply(reverse);
  expect(book.toJson()).toBe(before);

  const taken = refusal(() => book.apply({ type: 'renameTab', id: 'b', name: 'notes' }));
  expect(taken.code).toBe('name_taken');
  expect(taken.message).toBe('There is already a document named notes.');
  expect(refusal(() => book.apply({ type: 'removeTab', id: 'zz' })).code).toBe('not_found');
  refusal(() => book.apply({ type: 'setTabHidden', id: 'a', hidden: true }));
  expect(book.toJson()).toBe(before);
});

test('[CHANGE-ENV-002] [CHANGE-ENV-003] a change applies to every engine it names, and reverses', () => {
  const { holder, state, doc, grids } = workbook();
  const before = state();
  const reverse = applyChange(
    change(
      'c1',
      { kind: 'book', ops: [{ type: 'renameTab', id: 's1', name: 'Plan' }] },
      { kind: 'sheets', ops: [{ type: 'renameSheet', sheet: 'sheet-1', name: 'Plan' }] },
      {
        kind: 'document',
        tab: 'd1',
        ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: 'Hi' }],
      },
    ),
    holder,
  );
  expect(holder.book.value.tabs[1]?.name).toBe('Plan');
  expect(doc.view().blocks[0]).toMatchObject({ runs: [{ text: 'Hi' }] });
  expect(reverse.id).toBe('c1:undo');
  expect(reverse.parts.map((p) => p.kind)).toEqual(['document', 'sheets', 'book']);

  const redo = applyChange(reverse, holder);
  // Every engine is as it was; the grids keep the reverse's ID as their latest change.
  expect(grids.lastChange()).toBe('c1:undo');
  grids.setLastChange(undefined);
  expect(state()).toEqual(before);
  applyChange(redo, holder);
  expect(holder.book.value.tabs[1]?.name).toBe('Plan');
});

test('[CHANGE-ENV-002] a refused part leaves every engine as it was', () => {
  const { holder, state } = workbook();
  const before = state();
  const error = refusal(() =>
    applyChange(
      change(
        'c2',
        {
          kind: 'document',
          tab: 'd1',
          ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: 'Hi' }],
        },
        { kind: 'book', ops: [{ type: 'renameTab', id: 'd1', name: 'Draft' }] },
        {
          kind: 'document',
          tab: 'd1',
          ops: [{ type: 'insertText', paragraph: 'nope', at: 0, text: '!' }],
        },
      ),
      holder,
    ),
  );
  expect(error.message).toMatch(/^Part 3 of the change/);
  expect(state()).toEqual(before);
  expect(
    refusal(() => applyChange(change('c3', { kind: 'canvas', tab: 'x', ops: [] }), holder)).code,
  ).toBe('not_found');
});

test('[CHANGE-BOOK-004] a sheet tab and its grid sheet change together', () => {
  const { holder, state } = workbook();
  const before = state();
  const error = refusal(() =>
    applyChange(
      change('c4', { kind: 'book', ops: [{ type: 'renameTab', id: 's1', name: 'Plan' }] }),
      holder,
    ),
  );
  expect(error.message).toMatch(/differ/);
  expect(state()).toEqual(before);
  refusal(() =>
    applyChange(
      change('c5', { kind: 'sheets', ops: [{ type: 'addSheet', id: 'sheet-2', name: 'Sheet2' }] }),
      holder,
    ),
  );
  expect(state()).toEqual(before);
  applyChange(
    change(
      'c6',
      { kind: 'sheets', ops: [{ type: 'addSheet', id: 'sheet-2', name: 'Sheet2' }] },
      {
        kind: 'book',
        ops: [
          {
            type: 'addTab',
            tab: { id: 's2', kind: 'sheet', name: 'Sheet2', sheet: 'sheet-2' },
            at: 2,
          },
        ],
      },
    ),
    holder,
  );
  expect(holder.book.value.tabs.map((t) => t.name)).toEqual(['Notes', 'Sheet1', 'Sheet2']);
});

test('[CHANGE-ENV-001] the envelope is checked before any part', () => {
  const { holder, state } = workbook();
  const before = state();
  const parts: Part[] = [{ kind: 'book', ops: [{ type: 'renameBook', name: 'Plan' }] }];
  for (const bad of [
    { ...change('', ...parts) },
    { ...change('c7', ...parts), time: { unixMs: 1.5, utcOffsetMinutes: 0 } },
    { ...change('c8', ...parts), time: { unixMs: 0, utcOffsetMinutes: 900 } },
    { ...change('c9', ...parts), author: { ...ana, name: '' } },
    change('c10'),
  ]) {
    expect(refusal(() => applyChange(bad, holder)).code).toBe('invalid_value');
  }
  expect(state()).toEqual(before);
});

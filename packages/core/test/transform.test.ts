import { bodyParagraphs } from '@usual-office/core';
import { expect, test } from 'vitest';

import { type Op, Workbook } from '../src/index.ts';

const sheet = 'sheet-1';
const set = (row: number, col: number, input: string): Op => ({
  type: 'setCell',
  sheet,
  row,
  col,
  input,
});

test('an edit made at the same time as an insertion moves past it, with its formula', () => {
  using book = Workbook.create();
  const insert: Op = { type: 'insertRows', sheet, at: 0, count: 2 };
  expect(book.transform(set(4, 2, '=A5+$B$1'), insert)).toEqual([set(6, 2, '=A7+$B$3')]);
  // An edit to a deleted row is dropped.
  expect(book.transform(set(4, 2, 'x'), { type: 'deleteRows', sheet, start: 3, end: 5 })).toEqual(
    [],
  );
  // A range with rows inserted among those deleted comes back in pieces.
  const hide: Op = { type: 'hideRows', sheet, start: 3, end: 5 };
  expect(book.transform(hide, { type: 'insertRows', sheet, at: 4, count: 2 })).toEqual([
    { type: 'hideRows', sheet, start: 3, end: 3 },
    { type: 'hideRows', sheet, start: 6, end: 7 },
  ]);
});

test('of two insertions at one place, the later in the order goes after', () => {
  using book = Workbook.create();
  const mine: Op = { type: 'insertRows', sheet, at: 2, count: 2 };
  const theirs: Op = { type: 'insertRows', sheet, at: 2, count: 1 };
  expect(book.transform(mine, theirs)).toEqual([{ ...mine, at: 3 }]);
  expect(book.transform(mine, theirs, false)).toEqual([mine]);

  // Both copies end the same: one applies theirs then mine moved, the other mine then theirs.
  using a = Workbook.create();
  a.apply(set(2, 0, 'kept'));
  using b = Workbook.fromJson(a.toJson());
  a.apply(theirs);
  for (const op of book.transform(mine, theirs)) a.apply(op);
  b.apply(mine);
  for (const op of book.transform(theirs, mine, false)) b.apply(op);
  expect(a.cells(sheet)).toEqual(b.cells(sheet));
  expect(a.cells(sheet).map(({ row, input }) => [row, input])).toEqual([[5, 'kept']]);
});

test('both sides of a change use the paragraphs their preceding operations created', () => {
  using book = Workbook.create();
  const doc = 'memo';
  book.apply({ type: 'addTab', id: doc, kind: 'doc', name: 'Memo' });
  book.apply({
    type: 'setDoc',
    sheet: doc,
    paragraphs: ['A', 'B'].map((id) => ({
      id,
      style: 'Normal',
      runs: [{ text: id }],
    })),
  });
  const splitAndType = (paragraph: string, id: string): Op[] => [
    { type: 'splitParagraph', sheet: doc, paragraph, at: 1, id },
    { type: 'insertText', sheet: doc, paragraph: id, at: 0, text: id },
  ];
  const later = splitAndType('B', 'b');
  const earlier = splitAndType('A', 'a');
  const file = book.toJson();
  const [afterEarlier, afterLater] = book.transformSequences(later, earlier);
  expect(book.toJson()).toBe(file);
  for (const ops of [
    [...earlier, ...afterEarlier],
    [...later, ...afterLater],
  ]) {
    using copy = Workbook.fromJson(file);
    for (const op of ops) copy.apply(op);
    expect(bodyParagraphs(copy.doc(doc).blocks).map((p) => p.runs)).toEqual(
      ['A', 'a', 'B', 'b'].map((text) => [{ text }]),
    );
  }
});

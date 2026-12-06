import { expect, test } from 'vitest';

import { CoreError, type Op, Workbook } from '@usual-office/core/sheets';

// Operations cross to the engine as JSON; they must read as the JavaScript values they are.

const sheet = 'sheet-1';
const a1 = { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };

test('a property set to undefined reads as null', () => {
  using unset = Workbook.create();
  using cleared = Workbook.create();
  for (const book of [unset, cleared]) {
    book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '0.5' });
    book.apply({
      type: 'setFormat',
      sheet,
      range: a1,
      format: { numberFormat: { kind: 'percent' } },
    });
  }
  // The types forbid it; a value spread from elsewhere can still be undefined.
  const format = { numberFormat: undefined } as unknown as { numberFormat: null };
  unset.apply({ type: 'setFormat', sheet, range: a1, format });
  cleared.apply({ type: 'setFormat', sheet, range: a1, format: { numberFormat: null } });
  expect(unset.cells(sheet)).toEqual(cleared.cells(sheet));
  expect(unset.toJson()).toBe(cleared.toJson());
});

test('a lone surrogate reads as U+FFFD, a pair as itself', () => {
  using book = Workbook.create();
  book.apply([
    { type: 'setCell', sheet, row: 0, col: 0, input: 'a\uD800b' },
    { type: 'setCell', sheet, row: 1, col: 0, input: 'c\uDC00' },
    { type: 'setCell', sheet, row: 2, col: 0, input: '😀 \\uD800' },
  ]);
  expect(book.cells(sheet).map((c) => c.input)).toEqual(['a�b', 'c�', '😀 \\uD800']);
});

test('a refused operation keeps its code, and its message has no place in the text', () => {
  using book = Workbook.create();
  const refusal = (op: unknown) => {
    try {
      book.apply(op as Op);
    } catch (error) {
      return error;
    }
    throw new Error('applied');
  };
  const row = refusal({ type: 'setCell', sheet, row: -1, col: 0, input: 'x' });
  expect(row).toBeInstanceOf(CoreError);
  expect(row).toMatchObject({ code: 'out_of_bounds' });
  expect((row as Error).message).toMatch(/whole number.*-1.*expected u32$/);
  const kind = refusal({ type: 'nope', sheet });
  expect(kind).toMatchObject({ code: 'unknown' });
  expect((kind as Error).message).toMatch(/^Unknown variant `nope`.*`protectWorkbook`$/);
  expect(book.cells(sheet)).toEqual([]);
});

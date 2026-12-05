import { expect, test } from 'vitest';

import { Workbook, type Range } from '../../packages/core/src/sheets.ts';

const sheet = 'sheet-1';
const range = (startRow: number, startCol: number, endRow: number, endCol: number): Range => ({
  startRow,
  startCol,
  endRow,
  endCol,
});
function put(book: Workbook, row: number, col: number, input: string) {
  book.apply({ type: 'setCell', sheet, row, col, input });
}
/** The hidden rows, one by one: the layout lists a run of rows alike as `{ row, end }`. */
function hiddenRows(book: Workbook): number[] {
  return book
    .layout(sheet)
    .rows.filter(({ hidden }) => hidden)
    .flatMap(({ row, end = row }) => Array.from({ length: end - row + 1 }, (_, i) => row + i));
}
function text(book: Workbook, row: number, col: number) {
  return book.cells(sheet).find((cell) => cell.row === row && cell.col === col)?.display;
}

test('[SHEETS-DATA-001] custom sort reorders columns by a row', () => {
  using book = Workbook.create();
  put(book, 0, 0, 'B');
  put(book, 0, 1, 'A');
  put(book, 1, 0, '20');
  put(book, 1, 1, '10');
  book.apply({
    type: 'sortData',
    sheet,
    range: range(0, 0, 1, 1),
    options: { axis: 'columns', keys: [{ index: 0, order: { type: 'values', ascending: true } }] },
  });
  expect([text(book, 0, 0), text(book, 1, 0), text(book, 1, 1)]).toEqual(['A', '10', '20']);
});

test('[SHEETS-DATA-002] validation is saved and refuses blocking input', () => {
  using book = Workbook.create();
  book.apply({
    type: 'setDataValidation',
    sheet,
    range: range(0, 1, 4, 1),
    rule: {
      criteria: {
        type: 'wholeNumber',
        comparison: {
          operator: 'between',
          first: { type: 'value', value: 1 },
          second: { type: 'value', value: 3 },
        },
      },
      ignoreBlank: true,
      errorAlert: { style: 'blocking' },
    },
  });
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.validateCellInput(sheet, { row: 2, col: 1 }, '4').valid).toBe(false);
  expect(() => put(reopened, 2, 1, '4')).toThrow();
  put(reopened, 2, 1, '3');
  expect(text(reopened, 2, 1)).toBe('3');
});

test('[SHEETS-DATA-003] splitting previews quotes and preserves an occupied destination', () => {
  using book = Workbook.create();
  put(book, 0, 0, 'Ada,"London, UK"');
  put(book, 0, 1, 'existing');
  const source = range(0, 0, 0, 0);
  const delimiters = [{ type: 'comma' }] as const;
  expect(book.splitTextPreview(sheet, source, [...delimiters]).conflict).toEqual({
    row: 0,
    col: 1,
  });
  expect(() =>
    book.apply({
      type: 'splitTextToColumns',
      sheet,
      range: source,
      delimiters: [...delimiters],
      overwrite: false,
    }),
  ).toThrow();
  expect(text(book, 0, 1)).toBe('existing');
  book.apply({
    type: 'splitTextToColumns',
    sheet,
    range: source,
    delimiters: [...delimiters],
    overwrite: true,
  });
  expect([text(book, 0, 0), text(book, 0, 1)]).toEqual(['Ada', 'London, UK']);
});

test('[SHEETS-DATA-004] Flash Fill extracts words from supplied examples', () => {
  using book = Workbook.create();
  put(book, 0, 0, 'Ada Lovelace');
  put(book, 1, 0, 'Grace Hopper');
  put(book, 2, 0, 'Katherine Johnson');
  put(book, 0, 1, 'Ada');
  put(book, 1, 1, 'Grace');
  book.apply({ type: 'flashFill', sheet, source: range(0, 0, 2, 0), outputColumn: 1 });
  expect(text(book, 2, 1)).toBe('Katherine');
  expect(text(book, 1, 1)).toBe('Grace');
});

test('[SHEETS-DATA-005] duplicate removal compacts a selected rectangle', () => {
  using book = Workbook.create();
  ['City', 'Pune', 'PUNE', 'Chennai'].forEach((input, row) => put(book, row, 0, input));
  put(book, 2, 1, 'outside');
  const selection = range(0, 0, 3, 0);
  expect(book.duplicateRows(sheet, selection, [0], true)).toEqual([2]);
  book.apply({ type: 'removeDuplicates', sheet, range: selection, columns: [0], hasHeader: true });
  expect([text(book, 1, 0), text(book, 2, 0), text(book, 3, 0)]).toEqual([
    'Pune',
    'Chennai',
    undefined,
  ]);
  expect(text(book, 2, 1)).toBe('outside');
});

test('[SHEETS-DATA-006] an outline round-trips independently of manually hidden rows', () => {
  using book = Workbook.create();
  book.apply({ type: 'hideRows', sheet, start: 2, end: 2 });
  book.apply({
    type: 'addOutlineGroup',
    sheet,
    group: { id: 'regional', axis: 'rows', start: 1, end: 4, collapsed: true },
  });
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.outlineGroups(sheet)[0]?.collapsed).toBe(true);
  expect(hiddenRows(reopened)).toEqual([1, 2, 3, 4]);
  reopened.apply({ type: 'setOutlineCollapsed', sheet, id: 'regional', collapsed: false });
  expect(hiddenRows(reopened)).toEqual([2]);
});

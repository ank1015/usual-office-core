import { expect, test } from 'vitest';

import { Workbook, type Range } from '@usual-office/core/sheets';

const sheet = 'sheet-1';
function area(startRow: number, startCol: number, endRow: number, endCol: number): Range {
  return { startRow, startCol, endRow, endCol };
}
/** The hidden rows, one by one: the layout lists a run of rows alike as `{ row, end }`. */
function hiddenRows(book: Workbook): number[] {
  return book
    .layout(sheet)
    .rows.filter(({ hidden }) => hidden)
    .flatMap(({ row, end = row }) => Array.from({ length: end - row + 1 }, (_, i) => row + i));
}
function write(book: Workbook, row: number, col: number, input: string) {
  book.apply({ type: 'setCell', sheet, row, col, input });
}

test('the WASM split preview returns literal fields and applies them safely', () => {
  using book = Workbook.create();
  write(book, 0, 0, 'City,"=1+2",,"a""b";10');
  const delimiters = [{ type: 'comma' }, { type: 'semicolon' }] as const;
  const preview = book.splitTextPreview(sheet, area(0, 0, 0, 0), [...delimiters]);
  expect(preview.conflict).toBeNull();
  expect(preview.writes.map(({ text }) => text)).toEqual(['City', '=1+2', '', 'a"b', '10']);
  book.apply({
    type: 'splitTextToColumns',
    sheet,
    range: area(0, 0, 0, 0),
    delimiters: [...delimiters],
    overwrite: false,
  });
  expect(book.cells(sheet).map(({ display }) => display)).toEqual(['City', '=1+2', 'a"b', '10']);
});

test('Flash Fill learns a lower-case join from multiple source columns', () => {
  using book = Workbook.create();
  for (const [row, first, last, output] of [
    [0, 'Ada', 'Lovelace', 'ada.lovelace@example.com'],
    [1, 'Grace', 'Hopper', 'grace.hopper@example.com'],
    [2, 'Katherine', 'Johnson', ''],
  ] as const) {
    write(book, row, 0, first);
    write(book, row, 1, last);
    if (output) write(book, row, 2, output);
  }
  expect(book.flashFillPreview(sheet, area(0, 0, 2, 1), 2)).toEqual([
    { at: { row: 2, col: 2 }, text: 'katherine.johnson@example.com' },
  ]);
});

test('a warning returns its saved alert and allows typing the value', () => {
  using book = Workbook.create();
  book.apply({
    type: 'setDataValidation',
    sheet,
    range: area(0, 0, 0, 0),
    rule: {
      criteria: { type: 'list', source: { type: 'values', values: ['East', 'West'] } },
      ignoreBlank: true,
      errorAlert: { style: 'warning', message: { title: 'Region' } },
    },
  });
  expect(book.dataValidation(sheet, { row: 0, col: 0 })?.criteria.type).toBe('list');
  expect(book.validateCellInput(sheet, { row: 0, col: 0 }, 'South')).toMatchObject({
    valid: false,
    alert: { style: 'warning', message: { title: 'Region' } },
  });
  write(book, 0, 0, 'South');
  expect(book.cells(sheet)[0]?.display).toBe('South');
});

test('custom sort uses direct and conditional fill colors before value ties', () => {
  using book = Workbook.create();
  ['Z', 'B', 'A'].forEach((text, row) => write(book, row, 0, text));
  book.apply({
    type: 'setFormat',
    sheet,
    range: area(0, 0, 1, 0),
    format: { fillColor: '#FF0000' },
  });
  book.apply({
    type: 'setConditionalRule',
    sheet,
    rule: {
      id: 'fill',
      ranges: [area(1, 0, 1, 0)],
      effect: {
        type: 'condition',
        condition: { type: 'customFormula', formula: '=TRUE' },
        format: { fillColor: '#ff0000' },
      },
    },
  });
  book.apply({
    type: 'sortData',
    sheet,
    range: area(0, 0, 2, 0),
    options: {
      axis: 'rows',
      keys: [
        { index: 0, order: { type: 'cellColor', color: '#ff0000', first: true } },
        { index: 0, order: { type: 'values', ascending: true } },
      ],
    },
  });
  expect(book.cells(sheet).map(({ display }) => display)).toEqual(['B', 'Z', 'A']);
});

test('opening an outer group preserves its collapsed child when rows move', () => {
  using book = Workbook.create();
  for (const [id, start, end] of [
    ['outer', 1, 8],
    ['inner', 3, 5],
  ] as const) {
    book.apply({
      type: 'addOutlineGroup',
      sheet,
      group: { id, start, end, axis: 'rows', collapsed: true },
    });
  }
  book.apply({ type: 'insertRows', sheet, at: 0, count: 2 });
  book.apply({ type: 'setOutlineCollapsed', sheet, id: 'outer', collapsed: false });
  expect(hiddenRows(book)).toEqual([5, 6, 7]);
});

test('split options reach the engine: fixed widths, a destination and a skipped column', () => {
  using book = Workbook.create();
  write(book, 0, 0, 'AB  12CD');
  const preview = book.splitTextPreview(sheet, area(0, 0, 0, 0), [], {
    fixedWidths: [4, 6],
    destination: { row: 2, col: 1 },
    columns: [{ type: 'general' }, { type: 'skip' }],
  });
  expect(preview.writes).toEqual([
    { at: { row: 2, col: 1 }, text: 'AB' },
    { at: { row: 2, col: 2 }, text: 'CD' },
  ]);
});

test('Excel grouping joins groups side by side and Clear Outline removes them', () => {
  using book = Workbook.create();
  book.apply({ type: 'groupLines', sheet, axis: 'rows', start: 1, end: 2, id: 'g' });
  book.apply({ type: 'groupLines', sheet, axis: 'rows', start: 3, end: 4, id: 'h' });
  expect(book.outlineGroups(sheet).map(({ id, start, end }) => [id, start, end])).toEqual([
    ['g', 1, 4],
  ]);
  book.apply({ type: 'clearOutline', sheet });
  expect(book.outlineGroups(sheet)).toEqual([]);
});

test('invalid cells are listed for Circle Invalid Data', () => {
  using book = Workbook.create();
  write(book, 0, 0, '7');
  write(book, 1, 0, 'x');
  book.apply({
    type: 'setDataValidation',
    sheet,
    range: area(0, 0, 1, 0),
    rule: {
      criteria: {
        type: 'wholeNumber',
        comparison: { operator: 'greater', first: { type: 'value', value: 0 } },
      },
      ignoreBlank: true,
    },
  });
  expect(book.invalidCells(sheet, area(0, 0, 9, 0))).toEqual([{ row: 1, col: 0 }]);
});

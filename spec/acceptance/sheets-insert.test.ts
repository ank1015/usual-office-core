import { expect, test } from 'vitest';

import { insertChartCatalog, Workbook, type Range } from '../../packages/core/src/sheets.ts';

const sheet = 'sheet-1';

function rect(startRow: number, startCol: number, endRow: number, endCol: number): Range {
  return { startRow, startCol, endRow, endCol };
}

function put(book: Workbook, row: number, col: number, input: string) {
  book.apply({ type: 'setCell', sheet, row, col, input });
}

test('[SHEETS-INSERT-001] checkboxes write booleans that formulas can read', () => {
  using book = Workbook.create();
  put(book, 0, 1, '=IF(A1, 7, 3)');
  book.apply({ type: 'setCheckboxes', sheet, ranges: [rect(0, 0, 0, 0)], enabled: true });
  expect(book.format(sheet, 0, 0).checkbox).toBe(true);
  expect(book.cells(sheet).find(({ col }) => col === 1)?.display).toBe('3');
  book.apply({ type: 'toggleCheckboxes', sheet, ranges: [rect(0, 0, 0, 0)] });
  expect(book.cells(sheet).find(({ col }) => col === 1)?.display).toBe('7');
});

test('[SHEETS-INSERT-002] anchored text survives reopening and insertion above it', () => {
  using book = Workbook.create();
  book.apply({
    type: 'setDrawing',
    sheet,
    drawing: {
      id: 'message',
      placement: {
        type: 'overCells',
        anchor: { row: 1, col: 2, dx: 0, dy: 0 },
        width: 180,
        height: 24,
      },
      content: { type: 'textBox', text: 'Notes on this budget' },
    },
  });
  using reopened = Workbook.fromJson(book.toJson());
  reopened.apply({ type: 'insertRows', sheet, at: 1, count: 1 });
  expect(reopened.drawings(sheet)[0]).toMatchObject({
    id: 'message',
    placement: { type: 'overCells', anchor: { row: 2, col: 2 } },
    content: { type: 'textBox', text: 'Notes on this budget' },
  });
});

test('[SHEETS-INSERT-003] a slicer filters a PivotTable result', () => {
  using book = Workbook.create();
  const items = [
    ['Category', 'Cost'],
    ['Books', '10'],
    ['Tools', '7'],
    ['Books', '4'],
  ];
  for (const [row, values] of items.entries()) {
    for (const [col, input] of values.entries()) put(book, row, col, input);
  }
  book.apply({
    type: 'setPivotTable',
    sheet,
    pivot: {
      id: 'p',
      anchor: { row: 1, col: 4 },
      source: { type: 'range', sheet, range: rect(0, 0, 3, 1) },
      rows: [0],
      columns: [],
      measures: [{ field: 1, aggregate: 'sum' }],
      filters: [],
    },
  });
  expect(book.pivotData(sheet, 'p').grandTotals).toEqual([21]);
  book.apply({
    type: 'setSlicer',
    sheet,
    slicer: {
      id: 's',
      pivots: ['p'],
      field: 0,
      selected: [{ type: 'text', value: 'Books' }],
      anchor: { row: 1, col: 7, dx: 0, dy: 0 },
      width: 140,
      height: 120,
    },
  });
  expect(book.pivotData(sheet, 'p').grandTotals).toEqual([14]);
});

test('[SHEETS-INSERT-004] histogram data is binned in the engine', () => {
  using book = Workbook.create();
  for (const [row, input] of ['0', '1', '3', '4'].entries()) put(book, row, 0, input);
  expect(insertChartCatalog().find(({ kind }) => kind === 'histogram')).toBeDefined();
  book.apply({
    type: 'addChart',
    sheet,
    id: 'histogram',
    spec: {
      kind: 'histogram',
      series: [{ range: { sheet, range: rect(0, 0, 3, 0) }, rightAxis: false }],
      insertOptions: { bins: 2 },
    },
    anchor: { row: 1, col: 4, dx: 0, dy: 0 },
    width: 300,
    height: 240,
  });
  expect(book.insertChartData(sheet, 'histogram')).toEqual({
    type: 'histogram',
    bins: [
      { start: 0, end: 2, count: 2 },
      { start: 2, end: 4, count: 2 },
    ],
  });
});

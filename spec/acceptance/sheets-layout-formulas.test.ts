import { expect, test } from 'vitest';

import { functionCatalog, Workbook, type Range } from '../../packages/core/src/sheets.ts';

const sheet = 'sheet-1';
const area = (startRow: number, startCol: number, endRow: number, endCol: number): Range => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

function put(book: Workbook, row: number, col: number, input: string, id = sheet) {
  book.apply({ type: 'setCell', sheet: id, row, col, input });
}

test('[SHEETS-LAYOUT-001] page setup and sheet direction survive reopening', () => {
  using book = Workbook.create();
  book.apply({
    type: 'setPageSetup',
    sheet,
    setup: { ...book.pageLayout(sheet).setup, paper: 'a3', orientation: 'landscape' },
  });
  book.apply({ type: 'setSheetRightToLeft', sheet, enabled: true });
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.pageLayout(sheet)).toMatchObject({
    rightToLeft: true,
    setup: { paper: 'a3', orientation: 'landscape' },
  });
});

test('[SHEETS-LAYOUT-002] a manual break splits a saved print area', () => {
  using book = Workbook.create();
  book.apply({ type: 'setPrintAreas', sheet, areas: [area(0, 0, 4, 0)] });
  book.apply({ type: 'setPageBreak', sheet, row: 2, enabled: true });
  expect(book.printPlan({ sheet, scope: 'sheet' }).map((page) => page.rows)).toEqual([
    [0, 1],
    [2, 3, 4],
  ]);
});

test('[SHEETS-FORMULAS-001] a name expands its range and follows data changes', () => {
  using book = Workbook.create();
  put(book, 0, 0, '3');
  put(book, 1, 0, '8');
  book.apply({
    type: 'setDefinedName',
    definition: { id: 'sales', name: 'Sales', sheet, refersTo: '=A1:A2' },
  });
  put(book, 0, 1, '=SUM(sales)');
  expect(book.cells(sheet).find(({ col }) => col === 1)?.display).toBe('11');
  using reopened = Workbook.fromJson(book.toJson());
  put(reopened, 1, 0, '10');
  expect(reopened.cells(sheet).find(({ col }) => col === 1)?.display).toBe('13');
  reopened.apply({
    type: 'setDefinedName',
    definition: { id: 'sales', name: 'Revenue', sheet, refersTo: '=A1:A2' },
  });
  expect(reopened.cells(sheet).find(({ col }) => col === 1)?.input).toBe('=SUM(Revenue)');
});

test('[SHEETS-FORMULAS-002] manual mode defers edits until Calculate Sheet', () => {
  using book = Workbook.create();
  put(book, 0, 0, '3');
  put(book, 0, 1, '=A1+7');
  book.apply({ type: 'setCalculationMode', mode: 'manual' });
  put(book, 0, 0, '5');
  expect(book.cells(sheet)[1]?.display).toBe('10');
  book.apply({ type: 'calculateSheet', sheet });
  expect(book.cells(sheet)[1]?.display).toBe('12');
});

test('[SHEETS-FORMULAS-003] Engineering functions calculate and appear in the catalog', () => {
  using book = Workbook.create();
  put(book, 0, 0, '=BIN2DEC("1111111111")');
  put(book, 0, 1, '=BITAND(7, 5)');
  put(book, 0, 2, '=CONVERT(1,"km","m")');
  expect(book.cells(sheet).map(({ display }) => display)).toEqual(['-1', '5', '1000']);
  expect(functionCatalog()).toContainEqual(
    expect.objectContaining({ name: 'COMPLEX', category: 'Engineering' }),
  );
});

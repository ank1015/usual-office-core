import { expect, test } from 'vitest';
import {
  cellStyleCatalog,
  formatNumber,
  functionCatalog,
  homeNumberFormat,
  insertChartCatalog,
  shapeCatalog,
  tableStyleCatalog,
  themeColors,
  translateFormula,
  Workbook,
} from '../../packages/core/src/sheets.ts';

test('sheets WASM boundary: edits, formulas, formats, objects, undo, and catalogs', () => {
  using wb = Workbook.create();
  const s = wb.sheets()[0]?.id ?? '';
  expect(s).not.toBe('');

  const applied = wb.apply([
    { type: 'setCell', sheet: s, row: 0, col: 0, input: 'Item' },
    { type: 'setCell', sheet: s, row: 0, col: 1, input: 'Price' },
    { type: 'setCell', sheet: s, row: 1, col: 0, input: 'Pen' },
    { type: 'setCell', sheet: s, row: 1, col: 1, input: '12.5' },
    { type: 'setCell', sheet: s, row: 2, col: 0, input: 'Total' },
    { type: 'setCell', sheet: s, row: 2, col: 1, input: '=SUM(B2:B2)*2' },
    {
      type: 'setFormat',
      sheet: s,
      range: { startRow: 1, startCol: 1, endRow: 2, endCol: 1 },
      format: { bold: true, numberFormat: { kind: 'currency' } },
    },
    {
      type: 'addTable',
      sheet: s,
      id: 't1',
      name: 'Items',
      range: { startRow: 0, startCol: 0, endRow: 1, endCol: 1 },
      hasHeader: true,
    },
  ]);

  expect(wb.cell(s, 2, 1)?.display).toBe('$25.00');
  expect(wb.tables(s)).toHaveLength(1);
  expect(wb.readRange(s, 'A1:B3').rows).toHaveLength(3);

  // JSON roundtrip & undo restoration.
  const json = wb.toJson();
  using reopened = Workbook.fromJson(json);
  expect(reopened.cell(s, 2, 1)?.display).toBe('$25.00');

  wb.apply(applied.reverse);
  expect(wb.cells(s)).toEqual([]);
  expect(wb.tables(s)).toEqual([]);

  // Static catalogs & helpers across WASM.
  expect(functionCatalog().length).toBeGreaterThan(100);
  expect(cellStyleCatalog().length).toBeGreaterThan(0);
  expect(tableStyleCatalog().length).toBeGreaterThan(0);
  expect(themeColors()).toHaveLength(10);
  expect(shapeCatalog().length).toBeGreaterThan(0);
  expect(insertChartCatalog().length).toBeGreaterThan(0);
  expect(formatNumber(0.5, { kind: 'percent' }).text).toBe('50.00%');
  expect(homeNumberFormat('accountingDollar').kind).toBe('accounting');
  expect(translateFormula('=A1+$B$1', 1, 1)).toBe('=B2+$B$1');
});

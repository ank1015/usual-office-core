import { Workbook } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { chosenSheetsXlsx, valuesSaved } from './exportSheets.ts';

function book() {
  using wb = Workbook.create();
  const [first] = wb.sheets();
  if (!first) throw new Error('no sheet');
  wb.apply([
    { type: 'renameSheet', sheet: first.id, name: 'Data' },
    { type: 'addSheet', id: 'sum', name: 'Summary' },
    { type: 'addSheet', id: 'other', name: 'Other' },
    { type: 'setCell', sheet: first.id, row: 0, col: 0, input: '5' },
    { type: 'setCell', sheet: first.id, row: 1, col: 0, input: '7' },
    { type: 'setCell', sheet: 'sum', row: 0, col: 0, input: '=SUM(Data!A1:A2)' },
    { type: 'setCell', sheet: 'sum', row: 1, col: 0, input: '=A1*2' },
    { type: 'setCell', sheet: 'sum', row: 2, col: 0, input: '=SORT(Data!A1:A2)' },
    { type: 'setCell', sheet: 'sum', row: 0, col: 2, input: '=INDIRECT("Data!A2")' },
    { type: 'setCell', sheet: 'sum', row: 0, col: 3, input: '=TODAY()' },
    { type: 'setCell', sheet: 'sum', row: 0, col: 4, input: '=Data!A1/1000' },
    {
      type: 'setFormat',
      sheet: 'sum',
      range: { startRow: 0, startCol: 4, endRow: 0, endCol: 4 },
      format: { numberFormat: { kind: 'custom', pattern: '0.0%' } },
    },
  ]);
  return { json: wb.toJson(), data: first.id };
}

test('[DOCS-BOOK-009] formulas reading a sheet left out are saved as values', () => {
  const { json } = book();
  const keep = new Set(['sum', 'other']);
  // A1, the spill's two cells, C1 and E1; A2 reads only A1 and TODAY() reads nothing.
  expect(valuesSaved(json, keep)).toBe(5);
  const { bytes, valuesSaved: saved } = chosenSheetsXlsx(json, keep);
  expect(saved).toBe(5);
  using back = Workbook.fromJson(Workbook.readXlsx(bytes).content);
  expect(back.sheets().map((s) => s.name)).toEqual(['Summary', 'Other']);
  const sheet = back.sheets()[0]?.id ?? '';
  const cells = new Map(back.cells(sheet).map((c) => [`${c.row},${c.col}`, c]));
  expect(cells.get('0,0')?.input).toBe('12');
  expect(cells.get('1,0')?.input).toBe('=A1*2');
  expect(cells.get('1,0')?.value).toEqual({ type: 'number', value: 24 });
  expect(cells.get('2,0')?.value).toEqual({ type: 'number', value: 5 });
  expect(cells.get('3,0')?.value).toEqual({ type: 'number', value: 7 });
  expect(cells.get('0,2')?.value).toEqual({ type: 'number', value: 7 });
  expect(cells.get('0,3')?.input).toBe('=TODAY()');
  expect(cells.get('0,4')?.value).toEqual({ type: 'number', value: 0.005 });
  expect(cells.get('0,4')?.display).toBe('0.5%');
});

test('[DOCS-BOOK-009] keeping every sheet saves no values', () => {
  const { json, data } = book();
  expect(valuesSaved(json, new Set([data, 'sum', 'other']))).toBe(0);
});

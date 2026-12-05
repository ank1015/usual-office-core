import { Workbook } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { SHEET_ROWS } from '../sheetData.ts';
import { DEFAULT_SETTINGS, paginate, readSheet, usedRange } from './pages.ts';

function sheetWith(build: (wb: Workbook, sheet: string) => void) {
  using wb = Workbook.create();
  const sheet = wb.sheets()[0]?.id ?? '';
  build(wb, sheet);
  return readSheet(wb, sheet, 'Sheet1');
}

test('the used range runs from A1 to the last input, fill, border or merge', () => {
  expect(usedRange(sheetWith(() => {}))).toBeUndefined();
  const data = sheetWith((wb, sheet) => {
    wb.apply({ type: 'setCell', sheet, row: 3, col: 1, input: 'x' });
    wb.apply({
      type: 'merge',
      sheet,
      range: { startRow: 0, startCol: 2, endRow: 1, endCol: 4 },
      how: 'all',
    });
    wb.apply({
      type: 'setBorders',
      sheet,
      range: { startRow: 6, startCol: 0, endRow: 6, endCol: 0 },
      borders: { bottom: { style: 'solid', color: '#000000' } },
    });
  });
  expect(usedRange(data)).toEqual({ startRow: 0, startCol: 0, endRow: 6, endCol: 4 });
});

test('pages go down, then over; frozen rows repeat; fitting scales down', () => {
  const data = sheetWith((wb, sheet) => {
    wb.apply({ type: 'setCell', sheet, row: 99, col: 15, input: 'end' });
    wb.apply({ type: 'freeze', sheet, rows: 1, columns: 0 });
  });
  const area = usedRange(data);
  if (area === undefined) throw new Error('Nothing to print');
  // Letter, normal margins: 7.1 x 9.5 inches, 681 x 912 pixels: 10 columns, 45 rows a page.
  const pages = paginate(data, area, DEFAULT_SETTINGS);
  expect(pages.map((p) => [p.cols[0], p.rows[0], p.rows[1], p.rows.length])).toEqual([
    [0, 0, 1, 45],
    [0, 0, 45, 45],
    [0, 0, 89, 12],
    [10, 0, 1, 45],
    [10, 0, 45, 45],
    [10, 0, 89, 12],
  ]);
  const plain = paginate(data, area, { ...DEFAULT_SETTINGS, repeatFrozenRows: false });
  expect(plain.map((p) => p.rows[0])).toEqual([0, 45, 90, 0, 45, 90]);
  const fitted = paginate(data, area, { ...DEFAULT_SETTINGS, scale: 'page' });
  expect(fitted).toHaveLength(1);
  expect(fitted[0]?.scale).toBeCloseTo(912 / 2000);
  const wide = paginate(data, area, { ...DEFAULT_SETTINGS, scale: 'width' });
  expect(wide.map((p) => p.cols.length)).toEqual([16, 16]);
});

test('rows and columns hidden by hand or by a filter are not printed', () => {
  const data = sheetWith((wb, sheet) => {
    ['head', 'keep', 'drop', 'keep', 'drop'].forEach((input, row) =>
      wb.apply({ type: 'setCell', sheet, row, col: 0, input }),
    );
    wb.apply({ type: 'setCell', sheet, row: 0, col: 2, input: 'c' });
    wb.apply({ type: 'hideColumns', sheet, start: 1, end: 1 });
    wb.apply({ type: 'hideRows', sheet, start: 1, end: 1 });
    wb.apply({
      type: 'setFilter',
      sheet,
      range: { startRow: 0, startCol: 0, endRow: 4, endCol: 0 },
    });
    wb.apply({ type: 'setFilterCriteria', sheet, column: 0, criteria: { hiddenValues: ['drop'] } });
  });
  const area = usedRange(data);
  if (area === undefined) throw new Error('Nothing to print');
  const [page, ...more] = paginate(data, area, DEFAULT_SETTINGS);
  expect(more).toHaveLength(0);
  expect(page?.rows).toEqual([0, 3]);
  expect(page?.cols).toEqual([0, 2]);
});

test('a whole column filled or bordered does not make a million rows to print', () => {
  const column = { startRow: 0, startCol: 2, endRow: SHEET_ROWS - 1, endCol: 2 };
  const data = sheetWith((wb, sheet) => {
    wb.apply({ type: 'setCell', sheet, row: 4, col: 0, input: 'x' });
    wb.apply({ type: 'setFormat', sheet, range: column, format: { fillColor: '#ffff00' } });
    wb.apply({
      type: 'setBorders',
      sheet,
      range: column,
      borders: { innerHorizontal: { style: 'solid', color: '#000000' } },
    });
  });
  expect(usedRange(data)).toEqual({ startRow: 0, startCol: 0, endRow: 4, endCol: 2 });
  // A print area of whole columns is printed as far as the used range goes.
  const pages = paginate(data, { ...column, startCol: 0 }, DEFAULT_SETTINGS);
  expect(pages.map((p) => [p.rows.length, p.cols])).toEqual([[5, [0, 1, 2]]]);
});

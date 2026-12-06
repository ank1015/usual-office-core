import type { SheetLayout } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { pivotNumber, widenOps } from './fit.ts';

const layout: SheetLayout = {
  rowCount: 100,
  columnCount: 5,
  columns: [
    { col: 1, width: 200 },
    { col: 2, hidden: true },
  ],
  rows: [],
  frozenRows: 0,
  frozenColumns: 0,
};

test('only the columns too narrow for the report are widened, never past Excel’s widest', () => {
  expect(widenOps('s', layout, 0, [150, 120, 300, 40, 9000, 80])).toEqual([
    { type: 'setColumnWidth', sheet: 's', start: 0, end: 0, width: 150 },
    // Column B is wide enough; C is hidden and stays so; F is past the sheet's last column.
    { type: 'setColumnWidth', sheet: 's', start: 4, end: 4, width: 1789 },
  ]);
});

test('missing pivot intersections stay blank and genuine zeros keep their format', () => {
  const format = pivotNumber({
    id: 'pivot',
    anchor: { row: 0, col: 0 },
    source: { type: 'missing' },
    rows: [0],
    columns: [1],
    measures: [{ field: 2, aggregate: 'sum', showAs: 'percentOfGrandTotal' }],
    filters: [],
  });
  // The Wasm value of an absent aggregate is null in the JS array.
  expect(format(null, 0)).toBe('');
  expect(format(0, 0)).toBe('0.00%');
});

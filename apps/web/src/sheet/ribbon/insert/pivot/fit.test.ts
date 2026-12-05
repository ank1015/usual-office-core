import type { SheetLayout } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { widenOps } from './fit.ts';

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

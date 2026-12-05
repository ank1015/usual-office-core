import { expect, test } from 'vitest';

import type { CellView } from '@usual-office/core/sheets';

import { dataRegion, withFilteredRows } from './sheetFilter.ts';

const at = (row: number, col: number): CellView => ({
  row,
  col,
  input: 'x',
  value: { type: 'text', value: 'x' },
  display: 'x',
});

test('the filtered rows are put among the sized ones, in row order', () => {
  expect(
    withFilteredRows(
      [
        [1, 30, undefined],
        [4, undefined, true],
      ],
      [0, 1, 6],
    ),
  ).toEqual([
    [0, undefined, false, true],
    [1, 30, undefined, true],
    [4, undefined, true, false],
    [6, undefined, false, true],
  ]);
  expect(withFilteredRows([[2, 25, undefined]], [])).toEqual([[2, 25, undefined, false]]);
});

test('the data around a cell grows across edges and corners, and stops at a gap', () => {
  const cells = [at(1, 1), at(2, 2), at(3, 2), at(3, 5), at(6, 1)];
  expect(dataRegion(cells, { row: 1, col: 1 })).toEqual({
    startRow: 1,
    endRow: 3,
    startCol: 1,
    endCol: 2,
  });
  expect(dataRegion(cells, { row: 0, col: 0 })).toEqual({
    startRow: 0,
    endRow: 3,
    startCol: 0,
    endCol: 2,
  });
  expect(dataRegion(cells, { row: 9, col: 9 })).toEqual({
    startRow: 9,
    endRow: 9,
    startCol: 9,
    endCol: 9,
  });
});

import { expect, test } from 'vitest';

import { type CellView, Workbook } from '@usual-office/core/sheets';

import { dataRegion, sheetFilter, withFilteredRows } from './sheetFilter.ts';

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

test('a slicer on another sheet hides the rows of the table it filters', () => {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  [
    ['Type', 'Sale'],
    ['Book', '1'],
    ['Tools', '2'],
    ['Book', '3'],
  ].forEach((row, r) =>
    row.forEach((input, c) => workbook.apply({ type: 'setCell', sheet, row: r, col: c, input })),
  );
  workbook.apply({
    type: 'addTable',
    sheet,
    id: 't1',
    range: { startRow: 0, startCol: 0, endRow: 3, endCol: 1 },
    name: 'Sales',
    hasHeader: true,
  });
  workbook.apply({ type: 'addSheet', id: 'report', name: 'Report' });
  expect(sheetFilter({ workbook, sheet, version: 1 }).filtered).toEqual([]);
  workbook.apply({
    type: 'setSlicer',
    sheet: 'report',
    slicer: {
      id: 'type',
      table: 't1',
      pivots: [],
      field: 0,
      selected: [{ type: 'text', value: 'Book' }],
      anchor: { row: 1, col: 1, dx: 0, dy: 0 },
      width: 140,
      height: 140,
    },
  });
  expect(workbook.slicers(sheet)).toEqual([]);
  expect(sheetFilter({ workbook, sheet, version: 2 })).toEqual({ filter: null, filtered: [2] });
});

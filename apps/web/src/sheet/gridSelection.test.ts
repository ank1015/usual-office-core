import type { CellView } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { GridAxis } from './gridGeometry.ts';
import { between, cycleSelection, indexCells } from './gridSelection.ts';

test('SHEETS-GRID-005: selection traversal skips hidden lines and visits a merge once', () => {
  const rows = new GridAxis(6, 20, [[1, undefined, true]]);
  const cols = new GridAxis(6, 64, []);
  const first = { row: 0, col: 0 };
  const last = { row: 2, col: 2 };
  const selection = { active: first, prior: [], last: between(first, last) };
  const merges = [between(first, { row: 0, col: 1 })];
  expect(cycleSelection(selection, 'row', 1, rows, cols, merges)).toEqual({ row: 2, col: 0 });
  expect(cycleSelection(selection, 'col', 1, rows, cols, merges)).toEqual({ row: 0, col: 2 });
  expect(cycleSelection(selection, 'row', -1, rows, cols, merges)).toEqual(last);
  expect(
    cycleSelection({ ...selection, active: { row: 0, col: 2 } }, 'col', -1, rows, cols, merges),
  ).toEqual(first);
});

test('SHEETS-GRID-005: Tab wraps between areas without changing their bounds', () => {
  const rows = new GridAxis(6, 20, []);
  const cols = new GridAxis(6, 64, []);
  const earlier = between({ row: 0, col: 0 }, { row: 2, col: 0 });
  const active = { row: 3, col: 3 };
  const selection = { active, prior: [earlier], last: between(active, active) };
  expect(cycleSelection(selection, 'col', 1, rows, cols, [])).toEqual({ row: 0, col: 0 });
  expect(cycleSelection(selection, 'col', -1, rows, cols, [])).toEqual({ row: 2, col: 0 });
});

test('SHEETS-GRID-005: a current region includes interior blanks and stops at blank lines', () => {
  const points = [
    [1, 1],
    [1, 2],
    [1, 3],
    [1, 5],
    [2, 1],
    [2, 3],
    [3, 1],
    [3, 3],
    [5, 1],
  ] as const;
  const cells = points.map(([row, col]): CellView => ({
    row,
    col,
    input: 'x',
    display: 'x',
    value: { type: 'text', value: 'x' },
  }));
  expect(indexCells(cells).currentRegion({ row: 2, col: 2 })).toEqual(
    between({ row: 1, col: 1 }, { row: 3, col: 3 }),
  );
});

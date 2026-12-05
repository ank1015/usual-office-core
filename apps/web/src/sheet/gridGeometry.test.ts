import { expect, test } from 'vitest';

import { boundaryAt, GridAxis } from './gridGeometry.ts';

test('a sparse axis finds mixed-size rows and boundaries far from its origin', () => {
  const axis = new GridAxis(1_048_576, 21, [
    [1, 200],
    [999_999, 2],
  ]);
  const lastOverride = 999_999 * 21 + 179;
  expect(axis.offset(999_999)).toBe(lastOverride);
  expect(axis.at(lastOverride - 1)).toBe(999_998);
  expect(axis.at(lastOverride + 1)).toBe(999_999);
  expect(axis.at(lastOverride + 2)).toBe(1_000_000);
  expect(axis.window(lastOverride, 2).map(({ index }) => index)).toEqual([
    999_991, 999_992, 999_993, 999_994, 999_995, 999_996, 999_997, 999_998, 999_999, 1_000_000,
    1_000_001,
  ]);
  expect(axis.total).toBe(1_048_576 * 21 + 179 - 19);
});

test('paging counts only fully visible rows, and reveal prioritizes the leading edge of a tall row', () => {
  const axis = new GridAxis(5, 21, [[2, 2000]]);
  expect(axis.wholeRows(1, 41)).toEqual({ first: 1, count: 1 });
  expect(axis.wholeRows(50, 300).count).toBe(0);
  expect(axis.reveal(2, 50, 300)).toBe(42);
  expect(axis.reveal(2, 30, 300)).toBe(30);
  expect(axis.reveal(1, 0, 30)).toBe(12);
  expect(axis.reveal(1, 12, 30)).toBe(12);
});

test('hidden rows take no space, and moves find the nearest shown one', () => {
  const axis = new GridAxis(10, 21, [
    [0, undefined, true],
    [3, 40, true],
    [4, undefined, true],
    [6, 30],
    [9, undefined, true],
  ]);
  expect(axis.hidden).toEqual([
    { start: 0, end: 0 },
    { start: 3, end: 4 },
    { start: 9, end: 9 },
  ]);
  expect(axis.size(3)).toBe(0);
  expect(axis.offset(5)).toBe(2 * 21);
  expect(axis.at(0)).toBe(1);
  expect(axis.at(2 * 21)).toBe(5);
  expect(axis.total).toBe(5 * 21 + 30);
  expect(axis.shown(3, 1)).toBe(5);
  expect(axis.shown(4, -1)).toBe(2);
  expect(axis.shown(0, -1)).toBeUndefined();
  expect(axis.nearestShown(0, -1)).toBe(1);
  expect(axis.nearestShown(9, 1)).toBe(8);
  expect(
    axis
      .window(0, 100)
      .filter((item) => item.size > 0)
      .map(({ index }) => index),
  ).toEqual([1, 2, 5, 6, 7, 8]);
});

test('rows a filter hides take no space and are skipped, but are not hidden by hand', () => {
  const axis = new GridAxis(8, 21, [
    [1, undefined, false, true],
    [2, 40, true, true],
    [3, undefined, true],
    [5, 30, undefined, true],
  ]);
  expect(axis.hidden).toEqual([{ start: 2, end: 3 }]);
  expect(axis.size(1)).toBe(0);
  expect(axis.size(5)).toBe(0);
  expect(axis.isHidden(1)).toBe(true);
  expect(axis.total).toBe(4 * 21);
  expect(axis.shown(1, 1)).toBe(4);
  expect(axis.shown(5, 1)).toBe(6);
  expect(axis.shown(5, -1)).toBe(4);
});

test('the nearest boundary to a point, past the frozen part scrolled', () => {
  const axis = new GridAxis(100, 100, []);
  expect(boundaryAt(axis, 40, 0, 0)).toBe(0);
  expect(boundaryAt(axis, 160, 0, 0)).toBe(2);
  // Two frozen columns shown; the rest scrolled by 500.
  expect(boundaryAt(axis, 150, 500, 200)).toBe(2);
  expect(boundaryAt(axis, 260, 500, 200)).toBe(8);
  expect(boundaryAt(axis, 1e9, 0, 0)).toBe(100);
});

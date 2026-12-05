import { expect, test } from 'vitest';
import { filteredRowCount, pasteRows, visibleBands } from './visibleRows.ts';

const range = (startRow: number, endRow: number) => ({ startRow, endRow, startCol: 1, endCol: 2 });

test('TBL-08: visible selections split at filtered rows, including a hidden start or end', () => {
  expect(visibleBands(range(1, 9), [0, 1, 4, 5, 9, 10])).toEqual([range(2, 3), range(6, 8)]);
  expect(visibleBands(range(4, 5), [4, 5])).toEqual([]);
});

test('TBL-08: a dense paste starts at the first visible row and skips each filtered run', () => {
  const paste = pasteRows([0, 3, 4, 7, 10], 3);
  expect([3, 4, 5, 6, 7, 8].map(paste.rowAt)).toEqual([5, 6, 8, 9, 11, 12]);
  expect(paste.bands(range(3, 6))).toEqual([range(5, 6), range(8, 9)]);
});

test('TBL-09, TBL-10: counting hidden rows ignores any outside the data region', () => {
  expect(filteredRowCount([0, 2, 4, 5, 8], 1, 5)).toBe(3);
  expect(filteredRowCount([0, 2, 4, 5, 8], 4, 3)).toBe(0);
});

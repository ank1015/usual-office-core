import type { Range } from '@usual-office/core/sheets';
import { lowerBound } from '../gridGeometry.ts';

const find = (hidden: readonly number[], row: number) =>
  lowerBound(hidden.length, (index) => (hidden[index] ?? Infinity) >= row);

export function filteredRowCount(hidden: readonly number[], start: number, end: number) {
  return Math.max(0, find(hidden, end + 1) - find(hidden, start));
}

/** The visible runs in a selection, without writing an operation for each row. */
export function visibleBands(range: Range, hidden: readonly number[]): Range[] {
  const bands: Range[] = [];
  let start = range.startRow;
  for (let i = find(hidden, start); i < hidden.length; i++) {
    const row = hidden[i];
    if (row === undefined || row > range.endRow) break;
    if (row > start) bands.push({ ...range, startRow: start, endRow: row - 1 });
    start = row + 1;
  }
  if (start <= range.endRow) bands.push({ ...range, startRow: start });
  return bands;
}

/** Expands a dense sequence of paste rows as it steps over filtered rows. */
export function pasteRows(hidden: readonly number[], start: number) {
  const first = find(hidden, start);
  const rowAt = (row: number) =>
    row +
    lowerBound(hidden.length - first, (index) => (hidden[first + index] ?? Infinity) - index > row);
  return {
    rowAt,
    bands: (range: Range) =>
      visibleBands(
        { ...range, startRow: rowAt(range.startRow), endRow: rowAt(range.endRow) },
        hidden,
      ),
  };
}

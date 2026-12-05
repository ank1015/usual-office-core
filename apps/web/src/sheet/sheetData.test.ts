import type { Border, CellView, Range } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import {
  CellBorders,
  CellFormats,
  clipToUsed,
  clipWholeToUsed,
  intersect,
  SHEET_COLUMNS,
  SHEET_ROWS,
  setLinesOp,
  usedEnd,
} from './sheetData.ts';

const BLACK: Border = { style: 'solid', color: '#000000' };
const RED: Border = { style: 'dashed', color: '#ff0000' };

function range(startRow: number, startCol: number, endRow = startRow, endCol = startCol): Range {
  return { startRow, startCol, endRow, endCol };
}

const column = (col: number) => range(0, col, SHEET_ROWS - 1, col);
const wholeRow = (r: number) => range(r, 0, r, SHEET_COLUMNS - 1);
const cell = (r: number, c: number): CellView =>
  ({ row: r, col: c, input: 'x', value: { type: 'text', value: 'x' }, display: 'x' }) as CellView;

describe('a sheet’s formats', () => {
  const formats = new CellFormats([
    { range: column(0), format: { bold: true } },
    { range: range(2, 2, 3, 3), format: { italic: true } },
  ]);

  test('are found by cell, in a whole column as in a small rectangle', () => {
    expect(formats.at(0, 0)).toEqual({ bold: true });
    expect(formats.at(SHEET_ROWS - 1, 0)).toEqual({ bold: true });
    expect(formats.at(3, 3)).toEqual({ italic: true });
    expect(formats.get('2:2')).toEqual({ italic: true });
    expect(formats.at(4, 3)).toBeUndefined();
    expect(formats.at(0, 1)).toBeUndefined();
  });

  test('in an area are the rectangles cut to it', () => {
    expect(formats.within(range(1, 0, 2, 2))).toEqual([
      { range: range(1, 0, 2, 0), format: { bold: true } },
      { range: range(2, 2), format: { italic: true } },
    ]);
  });
});

describe('a sheet’s borders', () => {
  // A line above every cell of column B, and one left of B2:B3.
  const borders = new CellBorders({
    horizontal: [{ range: range(0, 1, SHEET_ROWS, 1), border: BLACK }],
    vertical: [{ range: range(1, 1, 2, 1), border: RED }],
  });

  test('are found by edge', () => {
    expect(borders.above(500_000, 1)).toEqual(BLACK);
    expect(borders.above(SHEET_ROWS, 1)).toEqual(BLACK);
    expect(borders.above(5, 2)).toBeUndefined();
    expect(borders.before(2, 1)).toEqual(RED);
    expect(borders.before(3, 1)).toBeUndefined();
  });

  test('in a window are the edges in it, not the whole column’s', () => {
    const window = range(1000, 0, 1002, 3);
    expect(borders.horizontalIn(window).map(({ row, col }) => [row, col])).toEqual([
      [1000, 1],
      [1001, 1],
      [1002, 1],
    ]);
    expect(borders.verticalIn(range(0, 0, 3, 3)).map(({ row, col }) => [row, col])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    expect(borders.within(window, false)).toEqual([
      { range: range(1000, 1, 1002, 1), border: BLACK },
    ]);
  });
});

describe('the used end', () => {
  test('is the last cell with an input, a merge or a format of some cells', () => {
    expect(usedEnd([], [], [])).toBeUndefined();
    expect(usedEnd([cell(4, 1)], [], [range(0, 3, 1, 5)])).toEqual({ row: 4, col: 5 });
    expect(usedEnd([], [{ range: range(2, 2, 9, 3), format: { bold: true } }], [])).toEqual({
      row: 9,
      col: 3,
    });
  });

  test('a format on whole columns or rows takes only the other way', () => {
    const formats = [
      { range: column(6), format: { bold: true } },
      { range: wholeRow(8), format: { italic: true } },
      { range: range(0, 0, SHEET_ROWS - 1, SHEET_COLUMNS - 1), format: { fontSize: 12 } },
    ];
    expect(usedEnd([cell(1, 1)], formats, [])).toEqual({ row: 8, col: 6 });
  });
});

describe('a range cut at the used end', () => {
  const end = { row: 9, col: 4 };

  test('keeps its start, and is nothing when none of it is used', () => {
    expect(clipToUsed(column(2), end)).toEqual(range(0, 2, 9, 2));
    expect(clipToUsed(range(3, 1, 20, 8), end)).toEqual(range(3, 1, 9, 4));
    expect(clipToUsed(column(5), end)).toBeUndefined();
    expect(clipToUsed(range(0, 0), undefined)).toBeUndefined();
  });

  test('only where it is whole columns or rows', () => {
    expect(clipWholeToUsed(column(2), end)).toEqual(range(0, 2, 9, 2));
    expect(clipWholeToUsed(wholeRow(3), end)).toEqual(range(3, 0, 3, 4));
    // A range that stops short of the sheet's end is kept, past the used end too.
    expect(clipWholeToUsed(range(3, 1, 20, 8), end)).toEqual(range(3, 1, 20, 8));
    expect(clipWholeToUsed(column(2), undefined)).toBeUndefined();
  });

  test('the part of a range in another', () => {
    expect(intersect(column(1), range(5, 0, 6, 3))).toEqual(range(5, 1, 6, 1));
    expect(intersect(column(1), range(5, 2, 6, 3))).toBeUndefined();
  });
});

test('a rectangle of lines is set by one operation, the sheet’s last line by its last row', () => {
  expect(setLinesOp('s', false, [0, SHEET_ROWS], [2, 2], BLACK)).toEqual({
    type: 'setBorders',
    sheet: 's',
    range: range(0, 2, SHEET_ROWS - 1, 2),
    borders: { top: BLACK, innerHorizontal: BLACK, bottom: BLACK },
  });
  expect(setLinesOp('s', true, [3, 3], [0, 9], RED)).toEqual({
    type: 'setBorders',
    sheet: 's',
    range: range(0, 3, 9, 3),
    borders: { left: RED },
  });
  expect(setLinesOp('s', false, [SHEET_ROWS, SHEET_ROWS], [1, 1], RED)).toMatchObject({
    range: range(SHEET_ROWS - 1, 1),
    borders: { bottom: RED },
  });
});

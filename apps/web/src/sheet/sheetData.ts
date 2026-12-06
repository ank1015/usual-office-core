// A sheet's formats and borders as the engine keeps them: rectangles, not cells. A sheet has
// Excel's 1,048,576 rows and 16,384 columns, so a format on a whole column is one rectangle of a
// million cells, read here without a record per cell.

import type {
  Border,
  BorderEdge,
  BorderPatch,
  BorderRegion,
  BorderRegions,
  CellFormat,
  CellRef,
  CellView,
  ColumnLayout,
  FormatRegion,
  Op,
  Range,
  RowLayout,
  SheetLayout,
} from '@usual-office/core/sheets';

import { indexCells } from './gridSelection.ts';

/** Excel's size: every sheet has as many rows and columns. */
export const SHEET_ROWS = 1_048_576;
export const SHEET_COLUMNS = 16_384;

/** A rectangle up to this many cells is kept cell by cell, for a quick lookup. */
const SMALL = 1024;

const key = (row: number, col: number) => `${row}:${col}`;

function cellCount(range: Range) {
  return (range.endRow - range.startRow + 1) * (range.endCol - range.startCol + 1);
}

function inside(range: Range, row: number, col: number) {
  return (
    row >= range.startRow && row <= range.endRow && col >= range.startCol && col <= range.endCol
  );
}

/** The part of `range` in `area`, if any. */
export function intersect(range: Range, area: Range): Range | undefined {
  const startRow = Math.max(range.startRow, area.startRow);
  const startCol = Math.max(range.startCol, area.startCol);
  const endRow = Math.min(range.endRow, area.endRow);
  const endCol = Math.min(range.endCol, area.endCol);
  return startRow <= endRow && startCol <= endCol
    ? { startRow, startCol, endRow, endCol }
    : undefined;
}

/**
 * Rectangles that do not overlap, each with a value: small ones looked up by cell, large ones
 * (a whole column, a whole sheet) searched, as there are few of them.
 */
class Rectangles<T> {
  readonly #cells = new Map<string, T>();
  readonly #large: { range: Range; value: T }[] = [];

  constructor(entries: Iterable<{ range: Range; value: T }>) {
    for (const entry of entries) {
      const { range, value } = entry;
      if (cellCount(range) > SMALL) {
        this.#large.push(entry);
        continue;
      }
      for (let row = range.startRow; row <= range.endRow; row++)
        for (let col = range.startCol; col <= range.endCol; col++)
          this.#cells.set(key(row, col), value);
    }
  }

  at(row: number, col: number): T | undefined {
    const found = this.#cells.get(key(row, col));
    if (found !== undefined) return found;
    for (const { range, value } of this.#large) if (inside(range, row, col)) return value;
    return undefined;
  }

  /**
   * Each cell of `area` with a value, in row and then column order. For an area of the window's
   * size: a large rectangle in a large area is that many cells.
   */
  each(area: Range): { row: number; col: number; value: T }[] {
    const out: { row: number; col: number; value: T }[] = [];
    if (cellCount(area) <= 4 * SMALL) {
      for (let row = area.startRow; row <= area.endRow; row++)
        for (let col = area.startCol; col <= area.endCol; col++) {
          const value = this.at(row, col);
          if (value !== undefined) out.push({ row, col, value });
        }
      return out;
    }
    for (const [at, value] of this.#cells) {
      const [row = 0, col = 0] = at.split(':').map(Number);
      if (inside(area, row, col)) out.push({ row, col, value });
    }
    for (const { range, value } of this.#large) {
      const part = intersect(range, area);
      if (part === undefined) continue;
      for (let row = part.startRow; row <= part.endRow; row++)
        for (let col = part.startCol; col <= part.endCol; col++) out.push({ row, col, value });
    }
    return out.toSorted((a, b) => a.row - b.row || a.col - b.col);
  }
}

/** The cells' formats, by cell, from the engine's rectangles of one format each. */
export class CellFormats {
  readonly regions: FormatRegion[];
  readonly #lookup: Rectangles<CellFormat>;

  constructor(regions: FormatRegion[]) {
    this.regions = regions;
    this.#lookup = new Rectangles(regions.map(({ range, format }) => ({ range, value: format })));
  }

  /** A cell's set format attributes; `undefined` when it has none. */
  at(row: number, col: number): CellFormat | undefined {
    return this.#lookup.at(row, col);
  }

  /** The same, by `row:col`, as the map of cells it replaces was read. */
  get(at: string): CellFormat | undefined {
    const [row = 0, col = 0] = at.split(':').map(Number);
    return this.at(row, col);
  }

  /** The formatted rectangles in `area`, cut to it. */
  within(area: Range): FormatRegion[] {
    return this.regions.flatMap(({ range, format }) => {
      const part = intersect(range, area);
      return part === undefined ? [] : [{ range: part, format }];
    });
  }
}

const lineEntries = (lines: BorderRegion[]) =>
  lines.map(({ range, border }) => ({ range, value: border }));

/** The border lines, by edge, from the engine's rectangles of one line each. */
export class CellBorders {
  readonly horizontal: BorderRegion[];
  readonly vertical: BorderRegion[];
  readonly #above: Rectangles<Border>;
  readonly #before: Rectangles<Border>;

  constructor(regions: BorderRegions) {
    this.horizontal = regions.horizontal;
    this.vertical = regions.vertical;
    this.#above = new Rectangles(lineEntries(regions.horizontal));
    this.#before = new Rectangles(lineEntries(regions.vertical));
  }

  /** The line on a cell's top edge (row `SHEET_ROWS` is the line under the last row). */
  above(row: number, col: number): Border | undefined {
    return this.#above.at(row, col);
  }

  /** The line on a cell's left edge (column `SHEET_COLUMNS` is the one right of the last). */
  before(row: number, col: number): Border | undefined {
    return this.#before.at(row, col);
  }

  /** Each horizontal edge in `area` (its rows are the lines above them), in row order. */
  horizontalIn(area: Range): BorderEdge[] {
    return this.#above.each(area).map(({ row, col, value }) => ({ row, col, border: value }));
  }

  verticalIn(area: Range): BorderEdge[] {
    return this.#before.each(area).map(({ row, col, value }) => ({ row, col, border: value }));
  }

  /** The rectangles of lines in `area`, cut to it. */
  within(area: Range, vertical: boolean): BorderRegion[] {
    return (vertical ? this.vertical : this.horizontal).flatMap(({ range, border }) => {
      const part = intersect(range, area);
      return part === undefined ? [] : [{ range: part, border }];
    });
  }
}

/**
 * The last row and column with anything in them: an input, a merge, or a format of some cells
 * (one on whole rows or columns is on all of them, so it does not count), as Excel's used range.
 * `undefined` for an empty sheet.
 */
export function usedEnd(
  cells: CellView[],
  formats: FormatRegion[],
  merges: Range[],
): CellRef | undefined {
  let maxRow = -1;
  let maxCol = -1;
  if (cells.length > 0) {
    const { row, col } = indexCells(cells).end;
    maxRow = row;
    maxCol = col;
  }
  for (const merge of merges) {
    if (merge.endRow > maxRow) maxRow = merge.endRow;
    if (merge.endCol > maxCol) maxCol = merge.endCol;
  }
  for (const { range } of formats) {
    const wholeColumns = range.endRow >= SHEET_ROWS - 1;
    const wholeRows = range.endCol >= SHEET_COLUMNS - 1;
    if (wholeColumns && wholeRows) continue;
    const r = wholeColumns ? 0 : range.endRow;
    const c = wholeRows ? 0 : range.endCol;
    if (r > maxRow) maxRow = r;
    if (c > maxCol) maxCol = c;
  }
  return maxRow >= 0 ? { row: maxRow, col: maxCol } : undefined;
}

/**
 * A range cut at the sheet's used end (its start kept): what a command on `A:A` or the whole
 * sheet reads. `undefined` when none of it is used.
 */
export function clipToUsed(range: Range, end: CellRef | undefined): Range | undefined {
  if (end === undefined) return undefined;
  const clipped = {
    ...range,
    endRow: Math.min(range.endRow, end.row),
    endCol: Math.min(range.endCol, end.col),
  };
  return clipped.startRow <= clipped.endRow && clipped.startCol <= clipped.endCol
    ? clipped
    : undefined;
}

/**
 * A range whose rows run to the sheet's last row (whole columns, the whole sheet) cut at the used
 * end's row, and whose columns run to the last column at its column; a range that does not reach
 * the sheet's end kept as it is. What a command that writes into a selection (a fill, a paste)
 * walks cell by cell: past the used end of a whole column there is nothing to continue.
 * `undefined` when nothing is left.
 */
export function clipWholeToUsed(range: Range, end: CellRef | undefined): Range | undefined {
  const wholeColumns = range.endRow >= SHEET_ROWS - 1;
  const wholeRows = range.endCol >= SHEET_COLUMNS - 1;
  const clipped = {
    ...range,
    endRow: wholeColumns ? Math.min(range.endRow, end?.row ?? -1) : range.endRow,
    endCol: wholeRows ? Math.min(range.endCol, end?.col ?? -1) : range.endCol,
  };
  return clipped.startRow <= clipped.endRow && clipped.startCol <= clipped.endCol
    ? clipped
    : undefined;
}

/**
 * The operation that sets the border lines at `lines` (the row indices of horizontal lines, each
 * above its row, or the column indices of `vertical` ones), along the cells of `span`, to
 * `border`: what a rectangle of lines copied (filled, pasted) is put back with.
 */
export function setLinesOp(
  sheet: string,
  vertical: boolean,
  lines: [number, number],
  span: [number, number],
  border: Border,
): Op {
  const [first, last] = lines;
  let cells: [number, number];
  let borders: BorderPatch;
  if (last > first) {
    cells = [first, last - 1];
    borders = vertical
      ? { left: border, innerVertical: border, right: border }
      : { top: border, innerHorizontal: border, bottom: border };
  } else if (first < (vertical ? SHEET_COLUMNS : SHEET_ROWS)) {
    cells = [first, first];
    borders = vertical ? { left: border } : { top: border };
  } else {
    // The line after the sheet's last row (column) is that row's bottom.
    cells = [first - 1, first - 1];
    borders = vertical ? { right: border } : { bottom: border };
  }
  const range = vertical
    ? { startRow: span[0], endRow: span[1], startCol: cells[0], endCol: cells[1] }
    : { startRow: cells[0], endRow: cells[1], startCol: span[0], endCol: span[1] };
  return { type: 'setBorders', sheet, range, borders };
}

/** The entry of a sorted list of runs (`start` to `end ?? start`) that holds an index. */
function runAt<T>(
  runs: readonly T[],
  index: number,
  start: (run: T) => number,
  end: (run: T) => number | undefined,
) {
  let low = 0;
  let high = runs.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const run = runs[mid] as T;
    if ((end(run) ?? start(run)) < index) low = mid + 1;
    else high = mid;
  }
  const run = runs[low];
  return run !== undefined && start(run) <= index ? run : undefined;
}

/** What the layout sets for a row: its run's height and hiding. */
export function rowAt(layout: SheetLayout, row: number): RowLayout | undefined {
  return runAt(
    layout.rows,
    row,
    (r) => r.row,
    (r) => r.end,
  );
}

/** What the layout sets for a column: its run's width and hiding. */
export function columnAt(layout: SheetLayout, col: number): ColumnLayout | undefined {
  return runAt(
    layout.columns,
    col,
    (c) => c.col,
    (c) => c.end,
  );
}

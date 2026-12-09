// Rows grow to fit wrapped and rotated text and larger fonts, as Excel grows them, unless a
// height was set for them. The heights are only shown: the document keeps no height for a fitted row.

import type {
  CellFormat,
  CellView,
  Range,
  RowLayout,
  SheetLayout,
  Value,
} from '@usual-office/core/sheets';

import {
  fontPixels,
  lineHeight,
  rotatedBox,
  rowHeightFor,
  TEXT_PADDING,
  textWidth,
} from './cellStyle.ts';
import {
  type AxisRun,
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  GridAxis,
  lowerBound,
} from './gridGeometry.ts';
import { type CellIndex, indexCells, mergeAt } from './gridSelection.ts';
import { type CellFormats, SHEET_COLUMNS, SHEET_ROWS } from './sheetData.ts';

/** Room above and below the lines of a fitted row. */
const ROW_PADDING = 4;

function shown(value: Value): string {
  switch (value.type) {
    case 'number':
      return String(value.value);
    case 'bool':
      return value.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return '';
    case 'error':
    case 'text':
      return value.value;
  }
}

/** How many lines the text takes, wrapped at spaces (or anywhere in a longer word). */
function lineCount(text: string, format: CellFormat, width: number) {
  if (width <= 0) return 1;
  const space = textWidth(' ', format);
  let lines = 1;
  let used = 0;
  for (const word of text.split(' ')) {
    const size = textWidth(word, format);
    if (used > 0 && used + space + size <= width) {
      used += space + size;
      continue;
    }
    if (used > 0) lines++;
    // A word wider than the line breaks across lines of its own.
    const extra = Math.max(0, Math.ceil(size / width) - 1);
    lines += extra;
    used = size - extra * width;
  }
  return lines;
}

/** The height a cell's text needs, or 0 when it fits any row. */
function needed(text: string, format: CellFormat, width: number) {
  const rotation = format.rotation ?? 0;
  if (rotation === 'vertical') {
    return Math.ceil([...text].length * fontPixels(format) * 1.05 + 2 * TEXT_PADDING);
  }
  if (rotation !== 0) {
    return Math.ceil(rotatedBox(text, format, rotation).outerHeight + ROW_PADDING);
  }
  const line = ownsLine(format) ? rowHeightFor(format) : 0;
  if (format.wrap === 'wrap') {
    // One pixel is the cell's line, and one is room for the measure differing from the drawing.
    const lines = lineCount(text, format, width - 2 * TEXT_PADDING - 2);
    // Excel's wrapped lines are a row's height apart.
    return lines > 1 ? Math.max(line, lines * lineHeight(format)) : line;
  }
  return line;
}

/** Whether the format's font sets the row's height: its own size or family, or raised text. */
function ownsLine(format: CellFormat) {
  return (
    format.fontSize !== undefined ||
    format.fontFamily !== undefined ||
    format.baseline !== undefined ||
    format.accountingUnderline === true
  );
}

/** Whether a cell in the format may need a taller row than the default. */
export function mayFit(format: CellFormat) {
  return format.wrap === 'wrap' || (format.rotation ?? 0) !== 0 || ownsLine(format);
}

/** True when two `AxisRun` lists describe the exact same row heights and visibility. */
export function sameAxisRuns(a: readonly AxisRun[], b: readonly AxisRun[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x === undefined ||
      y === undefined ||
      x.start !== y.start ||
      x.end !== y.end ||
      x.size !== y.size ||
      x.hidden !== y.hidden ||
      x.filtered !== y.filtered
    ) {
      return false;
    }
  }
  return true;
}

/**
 * The rows' heights for the grid's axis, as runs in row order: the heights set (and hidden
 * rows), the fitted heights of rows with wrapped or rotated text or larger fonts and no height
 * set, and the rows
 * a filter hides (`filtered`, in order).
 */
export function rowRuns(
  layout: SheetLayout,
  formats: CellFormats,
  cells: CellView[] | CellIndex,
  merges: Range[],
  filtered: readonly number[] = [],
): AxisRun[] {
  const given = layout.rows.map(({ row, end, height, hidden }): AxisRun => ({
    start: row,
    end: end ?? row,
    size: height,
    hidden,
  }));
  const fitted = new Map<number, number>();
  const fitRegions = formats.regions.filter(({ format }) => mayFit(format));
  if (fitRegions.length > 0 && (!Array.isArray(cells) || cells.length > 0)) {
    const widths = new GridAxis(
      SHEET_COLUMNS,
      DEFAULT_COLUMN_WIDTH,
      layout.columns.map(({ col, end, width }) => ({ start: col, end: end ?? col, size: width })),
    );
    const own = new GridAxis(SHEET_ROWS, DEFAULT_ROW_HEIGHT, given);
    const data = Array.isArray(cells) ? indexCells(cells) : cells;
    for (const { range, format } of fitRegions) {
      data.eachInRows(range.startRow, range.endRow, ({ row, col, value }) => {
        if (col < range.startCol || col > range.endCol) return;
        // A height set, or a hidden row, is kept as it is.
        if (own.isHidden(row) || hasHeight(layout.rows, row)) return;
        // Sheets does not fit rows to merged cells.
        if (mergeAt(merges, row, col) !== undefined) return;
        const text = shown(value);
        if (text === '') return;
        const height = needed(text, format, widths.size(col));
        if (height > Math.max(DEFAULT_ROW_HEIGHT, fitted.get(row) ?? 0)) fitted.set(row, height);
      });
    }
  }
  return overlay(given, fitted, filtered);
}

function hasHeight(rows: RowLayout[], row: number) {
  const at = lowerBound(rows.length, (i) => (rows[i]?.end ?? rows[i]?.row ?? Infinity) >= row);
  const run = rows[at];
  return run !== undefined && run.row <= row && run.height !== undefined;
}

/**
 * Runs of rows with single rows laid over them: a fitted height, or hidden by a filter. The
 * runs come in order and do not overlap; so does the result.
 */
export function overlay(
  runs: readonly AxisRun[],
  fitted: ReadonlyMap<number, number>,
  filtered: readonly number[],
): AxisRun[] {
  if (fitted.size === 0 && filtered.length === 0) return [...runs];
  const points = [...new Set([...fitted.keys(), ...filtered])].toSorted((a, b) => a - b);
  const filteredSet = new Set(filtered);
  const out: AxisRun[] = [];
  let p = 0;
  const point = (row: number, base: AxisRun | undefined) => {
    const size = fitted.get(row) ?? base?.size;
    out.push({ start: row, end: row, size, hidden: base?.hidden, filtered: filteredSet.has(row) });
  };
  for (const run of runs) {
    let from = run.start;
    for (; p < points.length && (points[p] ?? Infinity) <= run.end; p++) {
      const row = points[p] ?? 0;
      if (row < run.start) {
        point(row, undefined);
        continue;
      }
      if (row > from) out.push({ ...run, start: from, end: row - 1 });
      point(row, run);
      from = row + 1;
    }
    if (from <= run.end) out.push({ ...run, start: from, end: run.end });
  }
  for (; p < points.length; p++) point(points[p] ?? 0, undefined);
  return out;
}

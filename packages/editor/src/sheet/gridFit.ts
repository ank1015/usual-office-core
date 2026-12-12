// Resizing rows and columns: which ones a resize applies to, and the size that fits their
// contents (Sheets' double-click on a header's edge).

import type { CellFormat, CellView, Op, Range } from '@usual-office/core/sheets';

import { DEFAULT_FONT, DEFAULT_FONT_SIZE, fontStack } from './cellStyle.ts';
import { DEFAULT_COLUMN_WIDTH, DEFAULT_ROW_HEIGHT } from './gridGeometry.ts';
import type { Dimension } from './gridSelection.ts';
import { display } from './GridWindow.tsx';
import { MAX_SIZE, MIN_SIZE } from './useGridResize.ts';

/** A cell's text is inset 4 pixels each side, and its right border takes one more. */
const TEXT_INSET = 9;
/** Room for the rounding between measuring text and laying it out. */
const SLACK = 2;
/** A row's height is its text's line height and 2 pixels: 20 at the default 11pt, as Excel. */
const LINE_HEIGHT = 1.22;
const ROW_INSET = 2;

/**
 * The rows or columns a resize of `index` applies to: every whole row or column selected, when
 * it is one of them (as Sheets does); otherwise it alone. As runs, start to end.
 */
export function resizeTargets(
  axis: Dimension,
  index: number,
  ranges: Range[],
  rowCount: number,
  columnCount: number,
): [number, number][] {
  const whole = ranges.filter((r) =>
    axis === 'col'
      ? r.startRow === 0 && r.endRow === rowCount - 1
      : r.startCol === 0 && r.endCol === columnCount - 1,
  );
  const runs = whole.map((r): [number, number] =>
    axis === 'col' ? [r.startCol, r.endCol] : [r.startRow, r.endRow],
  );
  return runs.some(([start, end]) => start <= index && index <= end) ? runs : [[index, index]];
}

export function resizeOps(
  sheet: string,
  axis: Dimension,
  runs: [number, number][],
  size: number,
): Op[] {
  return runs.map(([start, end]) =>
    axis === 'col'
      ? { type: 'setColumnWidth', sheet, start, end, width: size }
      : { type: 'setRowHeight', sheet, start, end, height: size },
  );
}

// Shared by every editor on the page: a canvas to measure text with, which holds nothing of one.
let canvas: CanvasRenderingContext2D | null | undefined;

function context() {
  canvas ??= document.createElement('canvas').getContext('2d');
  return canvas;
}

function font(format: CellFormat | undefined) {
  const f = format ?? {};
  const size = f.fontSize ?? DEFAULT_FONT_SIZE;
  return {
    css: `${f.italic === true ? 'italic ' : ''}${f.bold === true ? '600 ' : '400 '}${size}pt ${fontStack(f.fontFamily ?? DEFAULT_FONT)}`,
    pixels: (size * 4) / 3,
  };
}

function textWidth(text: string, css: string) {
  const ctx = context();
  if (!ctx) return text.length * 7;
  ctx.font = css;
  return ctx.measureText(text).width;
}

/** How many lines text wraps to in a width, breaking between words, and within long ones. */
function lineCount(text: string, css: string, width: number) {
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    let line = '';
    lines++;
    for (const word of paragraph.split(/(?<=\s)/)) {
      const next = line + word;
      if (line === '' || textWidth(next.trimEnd(), css) <= width) {
        line = next;
        continue;
      }
      lines++;
      line = word;
    }
    // A single word wider than the line breaks anywhere.
    lines += Math.max(0, Math.ceil(textWidth(line.trimEnd(), css) / Math.max(1, width)) - 1);
  }
  return lines;
}

type Content = {
  cells: CellView[];
  formatAt: (row: number, col: number) => CellFormat | undefined;
  merges: Range[];
  columnWidth: (col: number) => number;
};

const inMerge = (merges: Range[], row: number, col: number, axis: Dimension) =>
  merges.some(
    (m) =>
      m.startRow <= row &&
      row <= m.endRow &&
      m.startCol <= col &&
      col <= m.endCol &&
      (axis === 'col' ? m.startCol !== m.endCol : m.startRow !== m.endRow),
  );

/**
 * The size that fits a row's or column's contents: the widest text in a column, the tallest in
 * a row (wrapped text by its lines). An empty one gets the default size.
 */
export function fitSize(axis: Dimension, index: number, content: Content) {
  let fit: number | undefined;
  for (const cell of content.cells) {
    if ((axis === 'col' ? cell.col : cell.row) !== index) continue;
    const text = display(cell);
    if (text === '' || inMerge(content.merges, cell.row, cell.col, axis)) continue;
    const format = content.formatAt(cell.row, cell.col);
    const { css, pixels } = font(format);
    const size =
      axis === 'col'
        ? Math.ceil(textWidth(text, css)) + TEXT_INSET + SLACK
        : Math.ceil(
            (format?.wrap === 'wrap'
              ? lineCount(text, css, content.columnWidth(cell.col) - TEXT_INSET)
              : 1) *
              pixels *
              LINE_HEIGHT +
              ROW_INSET,
          );
    fit = Math.max(fit ?? 0, size);
  }
  if (fit === undefined) return axis === 'col' ? DEFAULT_COLUMN_WIDTH : DEFAULT_ROW_HEIGHT;
  return Math.min(
    MAX_SIZE,
    Math.max(MIN_SIZE, axis === 'row' ? Math.max(DEFAULT_ROW_HEIGHT, fit) : fit),
  );
}

/**
 * The operations that fit each row (or column) of the runs to its contents. Only those with
 * cells are measured: the empty ones between take the default size together, as a whole column
 * selected is a million rows.
 */
export function fitOps(
  sheet: string,
  axis: Dimension,
  runs: [number, number][],
  content: Content,
): Op[] {
  const lines = new Map<number, CellView[]>();
  for (const cell of content.cells) {
    const index = axis === 'row' ? cell.row : cell.col;
    if (!runs.some(([start, end]) => start <= index && index <= end)) continue;
    const line = lines.get(index);
    if (line) line.push(cell);
    else lines.set(index, [cell]);
  }
  const empty = axis === 'row' ? DEFAULT_ROW_HEIGHT : DEFAULT_COLUMN_WIDTH;
  const ops: Op[] = [];
  for (const [start, end] of runs) {
    let next = start;
    const inRun = [...lines].filter(([index]) => start <= index && index <= end);
    for (const [index, line] of inRun.toSorted(([a], [b]) => a - b)) {
      if (index > next) ops.push(...resizeOps(sheet, axis, [[next, index - 1]], empty));
      ops.push(
        ...resizeOps(
          sheet,
          axis,
          [[index, index]],
          fitSize(axis, index, { ...content, cells: line }),
        ),
      );
      next = index + 1;
    }
    if (next <= end) ops.push(...resizeOps(sheet, axis, [[next, end]], empty));
  }
  return ops;
}

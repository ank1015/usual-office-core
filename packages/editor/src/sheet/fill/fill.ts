// Filling, as Google Sheets does it: the fill handle dragged or double-clicked, and Ctrl+D and
// Ctrl+R. Each fill is one change: the cells filled get their inputs (`series.ts`), and the
// formats and borders of the cells they continue.

import {
  type BorderPatch,
  type BorderRegion,
  type CellRef,
  type Op,
  type Range,
  translateFormula,
} from '@usual-office/core/sheets';

import { isSpilled, valueInput } from '../clipboard.ts';
import { type ApplyOptions, cellKey, type Editor, type SheetView } from '../editor.tsx';
import { contains } from '../gridSelection.ts';
import { linksOf } from '../links/links.ts';
import { clipWholeToUsed, setLinesOp } from '../sheetData.ts';
import type { Shortcut } from '../shortcuts.ts';
import { fillLine, type FillMode, type LineCell } from './series.ts';

export type Direction = 'down' | 'up' | 'right' | 'left';

const same = (a: Range, b: Range) =>
  a.startRow === b.startRow &&
  a.startCol === b.startCol &&
  a.endRow === b.endRow &&
  a.endCol === b.endCol;

/**
 * The range the fill handle of `source` covers when dragged to the cell `to`: the source
 * stretched to it, down, up, right or left, whichever way it went further; or, dragged back
 * inside, the source cut back to it (the cells left out are cleared).
 */
export function fillTarget(source: Range, to: CellRef): Range {
  const { startRow: r0, endRow: r1, startCol: c0, endCol: c1 } = source;
  const down = to.row > r1 ? to.row - r1 : to.row < r0 ? r0 - to.row : 0;
  const across = to.col > c1 ? to.col - c1 : to.col < c0 ? c0 - to.col : 0;
  if (down === 0 && across === 0) {
    const fewerRows = r1 - to.row;
    const fewerCols = c1 - to.col;
    if (fewerRows === 0 && fewerCols === 0) return source;
    return fewerRows >= fewerCols ? { ...source, endRow: to.row } : { ...source, endCol: to.col };
  }
  if (down >= across) {
    return { ...source, startRow: Math.min(r0, to.row), endRow: Math.max(r1, to.row) };
  }
  return { ...source, startCol: Math.min(c0, to.col), endCol: Math.max(c1, to.col) };
}

/** The cells of `source` the fill to `target` clears: those a fill dragged back leaves out. */
export function clearedBy(source: Range, target: Range): Range | undefined {
  if (target.endRow < source.endRow) return { ...source, startRow: target.endRow + 1 };
  if (target.endCol < source.endCol) return { ...source, startCol: target.endCol + 1 };
}

function directionOf(source: Range, target: Range): Direction | undefined {
  if (target.endRow > source.endRow) return 'down';
  if (target.startRow < source.startRow) return 'up';
  if (target.endCol > source.endCol) return 'right';
  if (target.startCol < source.startCol) return 'left';
}

/** The cells filled: the target's part outside the source. */
function filledArea(source: Range, target: Range, direction: Direction): Range {
  switch (direction) {
    case 'down':
      return { ...target, startRow: source.endRow + 1 };
    case 'up':
      return { ...target, endRow: source.startRow - 1 };
    case 'right':
      return { ...target, startCol: source.endCol + 1 };
    case 'left':
      return { ...target, endCol: source.startCol - 1 };
  }
}

type Span = [number, number];

/** A range from its span along the fill (rows filling down) and its span across it. */
function rect(vertical: boolean, along: Span, across: Span): Range {
  return vertical
    ? { startRow: along[0], endRow: along[1], startCol: across[0], endCol: across[1] }
    : { startRow: across[0], endRow: across[1], startCol: along[0], endCol: along[1] };
}

const alongOf = (vertical: boolean, r: Range): Span =>
  vertical ? [r.startRow, r.endRow] : [r.startCol, r.endCol];
const acrossOf = (vertical: boolean, r: Range): Span =>
  vertical ? [r.startCol, r.endCol] : [r.startRow, r.endRow];

/** The copies of `part` repeated every `period`, both ways, that fall in `within`, cut to it. */
function tiled(part: Span, period: number, within: Span | undefined): Span[] {
  if (within === undefined) return [];
  const [lo, hi] = within;
  const out: Span[] = [];
  for (let k = Math.ceil((lo - part[1]) / period); part[0] + k * period <= hi; k++) {
    out.push([Math.max(lo, part[0] + k * period), Math.min(hi, part[1] + k * period)]);
  }
  return out;
}

/**
 * The operations that fill `target` from `source` (a range that holds it, stretched one way;
 * or a part of it, the rest then cleared). Empty when there is nothing to do.
 *
 * Formats and borders are the engine's rectangles repeated, so a fill over whole columns is a few
 * operations. Inputs and links are written cell by cell, so over whole columns (or rows) only as
 * far as the sheet's used end: past it there is nothing they continue into that Excel's used
 * range would keep.
 */
export function fillOps(
  sheet: string,
  view: SheetView,
  source: Range,
  target: Range,
  mode: FillMode,
  /** The sheet's links, by `row:col`: a cell filled gets the link of the cell it continues. */
  links: ReadonlyMap<string, string> = new Map(),
): Op[] {
  if (same(source, target)) return [];
  if (
    contains(source, target.startRow, target.startCol) &&
    contains(source, target.endRow, target.endCol)
  ) {
    const cleared = clearedBy(source, target);
    return cleared === undefined ? [] : [{ type: 'clearCells', sheet, ranges: [cleared] }];
  }
  const direction = directionOf(source, target);
  if (direction === undefined) return [];
  const area = filledArea(source, target, direction);
  const vertical = direction === 'down' || direction === 'up';
  /** The cells filled one by one: the area, but whole columns (rows) only to the used end. */
  const cellArea = clipWholeToUsed(area, view.used);

  const cells = new Map(
    view.cells.filter((c) => contains(source, c.row, c.col)).map((c) => [cellKey(c.row, c.col), c]),
  );
  const at = (row: number, col: number): LineCell => {
    const cell = cells.get(cellKey(row, col));
    if (cell === undefined) return undefined;
    // A spilled value continues as the value it shows.
    const input = isSpilled(cell) ? valueInput(cell.value) : cell.input;
    return { input, value: cell.value, format: view.formats.at(row, col) };
  };
  const height = source.endRow - source.startRow + 1;
  const width = source.endCol - source.startCol + 1;
  /** How far the source goes along the fill: the cells filled repeat it with this period. */
  const period = vertical ? height : width;
  const [origin, sourceEnd] = alongOf(vertical, source);
  const [across0, across1] = acrossOf(vertical, source);

  const setCells: Op[] = [];
  if (cellArea !== undefined) {
    // Only the lines (columns filling down) with a cell in the source have anything to fill.
    const lines = [...new Set([...cells.values()].map((c) => (vertical ? c.col : c.row)))];
    const [first, last] = alongOf(vertical, cellArea);
    const places: number[] = [];
    for (let spot = first; spot <= last; spot++) places.push(spot - origin);
    for (const line of lines.toSorted((a, b) => a - b)) {
      const sourceLine = Array.from({ length: period }, (_, i) =>
        vertical ? at(source.startRow + i, line) : at(line, source.startCol + i),
      );
      const inputs = fillLine(sourceLine, places, mode, (input, offset) =>
        vertical ? translateFormula(input, offset, 0) : translateFormula(input, 0, offset),
      );
      inputs.forEach((input, i) => {
        if (input === undefined) return;
        const spot = first + i;
        const [row, col] = vertical ? [spot, line] : [line, spot];
        setCells.push({ type: 'setCell', sheet, row, col, input });
      });
    }
  }

  // The links of the cells continued, as Sheets copies them with the cells.
  const setLinks: Op[] = [];
  for (const [key, url] of cellArea === undefined ? [] : links) {
    const [row = 0, col = 0] = key.split(':').map(Number);
    if (!contains(source, row, col)) continue;
    const spot = vertical ? row : col;
    for (const [to] of tiled([spot, spot], period, cellArea && alongOf(vertical, cellArea))) {
      const [r, c] = vertical ? [to, col] : [row, to];
      setLinks.push({ type: 'setLink', sheet, row: r, col: c, url });
    }
  }

  // The source's merged cells are merged again in each copy of it that fits in the cells filled;
  // those filled over are unmerged first.
  const merges: Op[] = [];
  const copies =
    cellArea === undefined
      ? 0
      : Math.ceil((alongOf(vertical, cellArea)[1] - alongOf(vertical, cellArea)[0] + 1) / period);
  const forward = direction === 'down' || direction === 'right';
  for (const merge of cellArea === undefined ? [] : view.merges) {
    if (!contains(source, merge.startRow, merge.startCol)) continue;
    if (!contains(source, merge.endRow, merge.endCol)) continue;
    for (let k = 1; k <= copies; k++) {
      const shift = (forward ? k : -k) * period;
      const copy = vertical
        ? { ...merge, startRow: merge.startRow + shift, endRow: merge.endRow + shift }
        : { ...merge, startCol: merge.startCol + shift, endCol: merge.endCol + shift };
      if (
        cellArea !== undefined &&
        contains(cellArea, copy.startRow, copy.startCol) &&
        contains(cellArea, copy.endRow, copy.endCol)
      ) {
        merges.push({ type: 'merge', sheet, range: copy, how: 'all' });
      }
    }
  }
  const unmerge: Op[] = view.merges.some(
    (m) =>
      m.startRow <= area.endRow &&
      area.startRow <= m.endRow &&
      m.startCol <= area.endCol &&
      area.startCol <= m.endCol,
  )
    ? [{ type: 'unmerge', sheet, range: area }]
    : [];

  // Formats and borders of the cells continued, as each cell's own: each rectangle of the source
  // repeated every period. One as long as the period repeats with no gap, as one rectangle over
  // the whole area; the others, a copy each, as far as the cells filled one by one go.
  const whole = alongOf(vertical, area);
  const limit = cellArea && alongOf(vertical, cellArea);
  const repeated = (part: Span) =>
    part[1] - part[0] + 1 >= period ? [whole] : tiled(part, period, limit);
  const formats: Op[] = [];
  for (const { range, format } of view.formats.within(source)) {
    for (const span of repeated(alongOf(vertical, range))) {
      const to = rect(vertical, span, acrossOf(vertical, range));
      formats.push({ type: 'setFormat', sheet, range: to, format });
    }
  }
  const borders: Op[] = [];
  // The lines along the fill (a cell's left and right, filling down) are the same for a cell and
  // its neighbour: each source line repeats.
  const sides = rect(vertical, [origin, sourceEnd], [across0, across1 + 1]);
  for (const { range, border } of view.borders.within(sides, vertical)) {
    for (const span of repeated(alongOf(vertical, range))) {
      borders.push(setLinesOp(sheet, vertical, acrossOf(vertical, range), span, border));
    }
  }
  // The lines across it (a cell's top and bottom): those inside the source repeat. Where one
  // copy meets the next, each cell's bottom then the next one's top was set: the source's first
  // line where it has one, else the line under it; the first line filled is only a top, the
  // last only a bottom.
  const crossing = (first: number, last: number) =>
    view.borders.within(rect(vertical, [first, last], [across0, across1]), !vertical);
  const put = (regions: BorderRegion[], lines: Span) => {
    for (const { range, border } of regions) {
      borders.push(setLinesOp(sheet, !vertical, lines, acrossOf(vertical, range), border));
    }
  };
  const lineLimit: Span | undefined = limit && [limit[0], limit[1] + 1];
  for (const region of period > 1 ? crossing(origin + 1, sourceEnd) : []) {
    for (const lines of tiled(alongOf(vertical, region.range), period, lineLimit)) {
      put([region], lines);
    }
  }
  const top = crossing(origin, origin);
  const bottom = crossing(sourceEnd + 1, sourceEnd + 1);
  const [first, last] = whole;
  const meeting: Span[] =
    period === 1 ? [[first, last + 1]] : tiled([origin, origin], period, lineLimit);
  for (const lines of meeting) {
    let [from, to] = lines;
    if (from === first) {
      put(top, [from, from]);
      from += 1;
    }
    if (to === last + 1 && to >= from) {
      put(bottom, [to, to]);
      to -= 1;
    }
    if (from <= to) {
      put(bottom, [from, to]);
      put(top, [from, to]);
    }
  }
  // The lines inside the cells filled and around them go, but not the one they share with the
  // source: that is the source's own.
  const clearLines: BorderPatch = {
    innerHorizontal: null,
    innerVertical: null,
    top: null,
    bottom: null,
    left: null,
    right: null,
  };
  const near = { down: 'top', up: 'bottom', right: 'left', left: 'right' } as const;
  delete clearLines[near[direction]];

  if (mode.format === 'only') {
    return [
      { type: 'clearFormat', sheet, range: area },
      { type: 'setBorders', sheet, range: area, borders: clearLines },
      ...formats,
      ...borders,
    ];
  }
  if (mode.format === 'keep') {
    return [{ type: 'clearCells', sheet, ranges: [area] }, ...setCells, ...setLinks];
  }
  return [
    ...unmerge,
    { type: 'clearCells', sheet, ranges: [area] },
    { type: 'clearFormat', sheet, range: area },
    { type: 'setBorders', sheet, range: area, borders: clearLines },
    ...merges,
    ...setCells,
    ...setLinks,
    ...formats,
    ...borders,
  ];
}

/** Fills the selection's single range to `target`, as one change, and selects the target. */
export function fillTo(editor: Editor, target: Range, mode: FillMode, options?: ApplyOptions) {
  const { selection, sheet, view } = editor;
  if (selection.prior.length > 0 || same(selection.last, target)) return;
  const ops = fillOps(sheet, view, selection.last, target, mode, linksOf(editor));
  if (ops.length > 0 && !editor.apply(ops, options)) return;
  const active = contains(target, selection.active.row, selection.active.col)
    ? selection.active
    : { row: target.startRow, col: target.startCol };
  editor.setSelection({ active, prior: [], last: target });
  return true;
}

/**
 * Where double-clicking the fill handle fills down to: as far as the data in the column to the
 * left goes (or, with none there, the column to the right), stopping before a cell that already
 * holds something. `undefined` when there is nowhere to fill.
 */
export function fillDownTarget(view: SheetView, source: Range): Range | undefined {
  const { rowCount, columnCount } = view.layout;
  if (source.endRow + 1 >= rowCount) return;
  const filled = new Set(view.cells.map((c) => cellKey(c.row, c.col)));
  const has = (row: number, col: number) => filled.has(cellKey(row, col));
  const next = source.endRow + 1;
  const beside = [source.startCol - 1, source.endCol + 1].find(
    (col) => col >= 0 && col < columnCount && has(next, col),
  );
  if (beside === undefined) return;
  let end = source.endRow;
  while (end + 1 < rowCount && has(end + 1, beside)) {
    const row = end + 1;
    let taken = false;
    for (let col = source.startCol; col <= source.endCol; col++) taken ||= has(row, col);
    if (taken) break;
    end = row;
  }
  return end === source.endRow ? undefined : { ...source, endRow: end };
}

/** Copies from the edge opposite the direction of travel. */
export function fillCopy(editor: Editor, direction: Direction, fromNeighbor = false) {
  const { sheet, view } = editor;
  const vertical = direction === 'down' || direction === 'up';
  const forward = direction === 'down' || direction === 'right';
  const links = linksOf(editor);
  const ops = editor.ranges.flatMap((range) => {
    const [first, last] = alongOf(vertical, range);
    const across = acrossOf(vertical, range);
    let line = forward ? first : last;
    let target = range;
    if (first === last) {
      if (!fromNeighbor || first === 0) return [];
      line -= 1;
      target = rect(vertical, [line, last], across);
    }
    return fillOps(
      sheet,
      view,
      rect(vertical, [line, line], across),
      target,
      { series: false },
      links,
    );
  });
  if (ops.length > 0) editor.apply(ops);
  editor.focusGrid();
}

export const fillShortcuts: Shortcut[] = [
  {
    command: 'home.fill-down',
    label: 'Fill Down',
    keys: 'mod+d',
    run: (editor) => fillCopy(editor, 'down', true),
  },
  {
    command: 'home.fill-right',
    label: 'Fill Right',
    keys: 'mod+r',
    run: (editor) => fillCopy(editor, 'right', true),
  },
];

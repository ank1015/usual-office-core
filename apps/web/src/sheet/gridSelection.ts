import {
  type CellRef,
  type CellView,
  CoreError,
  fromA1,
  type Range,
  toA1,
} from '@usual-office/core/sheets';

import { type GridAxis, lowerBound } from './gridGeometry.ts';

export type Selection = { active: CellRef; prior: Range[]; last: Range };
export type SelectionKind = 'cell' | 'row' | 'col';
export type Dimension = 'row' | 'col';

export function between(a: CellRef, b: CellRef): Range {
  return {
    startRow: Math.min(a.row, b.row),
    startCol: Math.min(a.col, b.col),
    endRow: Math.max(a.row, b.row),
    endCol: Math.max(a.col, b.col),
  };
}

export function contains(range: Range, row: number, col: number) {
  return (
    row >= range.startRow && row <= range.endRow && col >= range.startCol && col <= range.endCol
  );
}

export function single(active: CellRef): Selection {
  return { active, prior: [], last: between(active, active) };
}

export function across(range: Range, kind: SelectionKind, rows: number, columns: number): Range {
  if (kind === 'row') return { ...range, startCol: 0, endCol: columns - 1 };
  if (kind === 'col') return { ...range, startRow: 0, endRow: rows - 1 };
  return range;
}

/**
 * Moves the far edge of the selection's last range along an axis. `anchor` is what the active
 * cell takes up: itself, or the merged cell it is the top-left of. The edge on the anchor's side
 * stays; the far edge moves, and once it passes the anchor, the range turns round it.
 */
export function extend(
  selection: Selection,
  axis: Dimension,
  move: (from: CellRef) => CellRef,
  anchor: Range = between(selection.active, selection.active),
) {
  const { active, last } = selection;
  const start = axis === 'row' ? 'startRow' : 'startCol';
  const end = axis === 'row' ? 'endRow' : 'endCol';
  const low = anchor[start];
  const high = anchor[end];
  const farIsStart = last[end] === high && last[start] !== low;
  const far = last[farIsStart ? start : end];
  const moved = move({ ...active, [axis]: far })[axis];
  const crossed = farIsStart ? moved > low : moved < high;
  const [from, to] = crossed
    ? [Math.min(moved, low), Math.max(moved, high)]
    : farIsStart
      ? [moved, last[end]]
      : [last[start], moved];
  return {
    ...selection,
    last: { ...last, [start]: Math.min(from, to), [end]: Math.max(from, to) },
  };
}

export function sameRange(a: Range, b: Range) {
  return (
    a.startRow === b.startRow &&
    a.startCol === b.startCol &&
    a.endRow === b.endRow &&
    a.endCol === b.endCol
  );
}

function overlaps(a: Range, b: Range) {
  return (
    a.startRow <= b.endRow &&
    b.startRow <= a.endRow &&
    a.startCol <= b.endCol &&
    b.startCol <= a.endCol
  );
}

/** The merged cell that covers a cell, if one does. */
export function mergeAt(merges: Range[], row: number, col: number): Range | undefined {
  return merges.find((merge) => contains(merge, row, col));
}

/** The cell a selection lands on: the top-left of the merged cell covering it, or itself. */
export function topLeft(merges: Range[], at: CellRef): CellRef {
  const merge = mergeAt(merges, at.row, at.col);
  return merge === undefined ? at : { row: merge.startRow, col: merge.startCol };
}

/** What a cell takes up: the merged cell covering it, or itself. */
export function cellArea(merges: Range[], at: CellRef): Range {
  return mergeAt(merges, at.row, at.col) ?? between(at, at);
}

/** Grows a range until each merged cell it touches is wholly inside it, as Sheets selects. */
export function growToMerges(range: Range, merges: Range[]): Range {
  let grown = range;
  for (let changed = true; changed;) {
    changed = false;
    for (const merge of merges) {
      if (!overlaps(grown, merge)) continue;
      const next = {
        startRow: Math.min(grown.startRow, merge.startRow),
        startCol: Math.min(grown.startCol, merge.startCol),
        endRow: Math.max(grown.endRow, merge.endRow),
        endCol: Math.max(grown.endCol, merge.endCol),
      };
      if (!sameRange(next, grown)) {
        grown = next;
        changed = true;
      }
    }
  }
  return grown;
}

/** Selects one cell, or the whole merged cell covering it, from its top-left. */
export function selectCell(merges: Range[], at: CellRef): Selection {
  const area = cellArea(merges, at);
  return { active: { row: area.startRow, col: area.startCol }, prior: [], last: area };
}

/** The merged cells any part of which is in the range. */
export function mergesIn(merges: Range[], range: Range): Range[] {
  return merges.filter((merge) => overlaps(merge, range));
}

/** Visits a selection in column (Enter) or row (Tab) order, skipping hidden cells. */
export function cycleSelection(
  selection: Selection,
  axis: Dimension,
  direction: 1 | -1,
  rows: GridAxis,
  cols: GridAxis,
  merges: Range[],
): CellRef {
  const areas = [...selection.prior, selection.last];
  const cross = axis === 'row' ? 'col' : 'row';
  const along = axis === 'row' ? rows : cols;
  const acrossAxis = axis === 'row' ? cols : rows;
  const bounds = (range: Range, dimension: Dimension) =>
    dimension === 'row'
      ? ([range.startRow, range.endRow] as const)
      : ([range.startCol, range.endCol] as const);
  let index = areas.findLastIndex((range) =>
    contains(range, selection.active.row, selection.active.col),
  );
  let from: CellRef | undefined = selection.active;
  let wrapped = 0;
  for (;;) {
    const area = areas[index];
    if (!area) return selection.active;
    const [low, high] = bounds(area, axis);
    const [first, last] = bounds(area, cross);
    const leading = direction > 0 ? low : high;
    const edge = direction > 0 ? first : last;
    const occupied = from && cellArea(merges, from);
    const after = occupied ? bounds(occupied, axis)[direction > 0 ? 1 : 0] + direction : leading;
    let line: number | undefined = from?.[cross] ?? acrossAxis.shown(edge, direction);
    let position = along.shown(after, direction);
    if (from && (position === undefined || position < low || position > high)) {
      line = acrossAxis.shown(from[cross] + direction, direction);
      position = along.shown(leading, direction);
    }
    if (
      line !== undefined &&
      line >= first &&
      line <= last &&
      position !== undefined &&
      position >= low &&
      position <= high
    ) {
      const at: CellRef = { ...selection.active, [axis]: position, [cross]: line };
      const owner = topLeft(merges, at);
      if (
        (owner.row === at.row && owner.col === at.col) ||
        (direction < 0 && owner[cross] === at[cross])
      )
        return owner;
      from = at;
    } else {
      index = (index + direction + areas.length) % areas.length;
      from = undefined;
      if (++wrapped > areas.length) return selection.active;
    }
  }
}

/** The range shown by the Name box's tooltip, with compact row or column addresses. */
export function selectionAddress(range: Range, rows: number, columns: number) {
  const { startRow, startCol, endRow, endCol } = range;
  const wholeRows = startCol === 0 && endCol === columns - 1;
  const wholeColumns = startRow === 0 && endRow === rows - 1;
  if (wholeRows && !wholeColumns) return `${startRow + 1}:${endRow + 1}`;
  if (wholeColumns && !wholeRows)
    return `${toA1(0, startCol).slice(0, -1)}:${toA1(0, endCol).slice(0, -1)}`;
  const first = toA1(startRow, startCol);
  return startRow === endRow && startCol === endCol ? first : `${first}:${toA1(endRow, endCol)}`;
}

export function parseSelection(input: string, rows: number, columns: number, allowGrowth = false) {
  const [a, b, ...rest] = input.trim().split(':');
  if (!a || b === '' || rest.length) return;
  try {
    let range: Range;
    if (b !== undefined && /^[a-z]+$/i.test(a) && /^[a-z]+$/i.test(b)) {
      range = across(between(fromA1(`${a}1`), fromA1(`${b}1`)), 'col', rows, columns);
    } else if (b !== undefined && /^\d+$/.test(a) && /^\d+$/.test(b)) {
      range = across(between(fromA1(`A${a}`), fromA1(`A${b}`)), 'row', rows, columns);
    } else {
      range = between(fromA1(a), fromA1(b ?? a));
    }
    if (allowGrowth || (range.endRow < rows && range.endCol < columns)) return range;
  } catch (error) {
    // An address outside engine bounds is also invalid for the current sheet.
    if (!(
      error instanceof CoreError && ['invalid_address', 'out_of_bounds'].includes(error.code)
    )) {
      throw error;
    }
  }
}

function insert(index: Map<number, number[]>, key: number, value: number) {
  const entries = index.get(key);
  if (entries) entries.push(value);
  else index.set(key, [value]);
}

const keyOf = (row: number, col: number) => `${row}:${col}`;

function intersects(values: number[] | undefined, low: number, high: number) {
  return (
    values !== undefined &&
    (values[lowerBound(values.length, (i) => (values[i] ?? Infinity) >= low)] ?? Infinity) <= high
  );
}

/** Workbook cells come in row then column order, so each axis index is already sorted. */
export function indexCells(cells: CellView[]) {
  const byPlace = new Map<string, CellView>();
  const byRow = new Map<number, number[]>();
  const byCol = new Map<number, number[]>();
  const end = { row: 0, col: 0 };
  for (const cell of cells) {
    byPlace.set(keyOf(cell.row, cell.col), cell);
    insert(byRow, cell.row, cell.col);
    insert(byCol, cell.col, cell.row);
    end.row = Math.max(end.row, cell.row);
    end.col = Math.max(end.col, cell.col);
  }

  function jump(from: CellRef, axis: Dimension, delta: number, count: number): CellRef {
    const values = (axis === 'row' ? byCol.get(from.col) : byRow.get(from.row)) ?? [];
    const start = from[axis];
    const edge = delta < 0 ? 0 : count - 1;
    const index = lowerBound(values.length, (i) => (values[i] ?? Infinity) >= start);
    const occupied = values[index] === start;
    const next = index + (delta > 0 ? Number(occupied) : -1);
    if (occupied && values[next] === start + delta) {
      // Once there is a gap, no later entry can match the position it would have in the run.
      const length = delta > 0 ? values.length - next : next + 1;
      const run = lowerBound(length, (i) => values[next + i * delta] !== start + (i + 1) * delta);
      return { ...from, [axis]: start + run * delta };
    }
    return { ...from, [axis]: values[next] ?? edge };
  }

  function currentRegion(active: CellRef) {
    const range = between(active, active);
    for (;;) {
      const before = { ...range };
      if (intersects(byRow.get(range.startRow - 1), range.startCol, range.endCol)) range.startRow--;
      if (intersects(byRow.get(range.endRow + 1), range.startCol, range.endCol)) range.endRow++;
      if (intersects(byCol.get(range.startCol - 1), range.startRow, range.endRow)) range.startCol--;
      if (intersects(byCol.get(range.endCol + 1), range.startRow, range.endRow)) range.endCol++;
      if (sameRange(before, range)) return range;
    }
  }

  function nextInputColumn(row: number, col: number) {
    const values = byRow.get(row);
    if (!values) return;
    return values[lowerBound(values.length, (i) => (values[i] ?? Infinity) > col)];
  }

  return {
    get: (row: number, col: number) => byPlace.get(keyOf(row, col)),
    end,
    jump,
    nextInputColumn,
    currentRegion,
  };
}

/**
 * Whether a cell is on the sheet's first shown row or column, against the headers: there the
 * selected header's green line is the selection's edge, and the cell draws none of its own, as
 * in Excel (two lines, the header's and the cell's, would be drawn one beside the other).
 */
export function sheetEdges(rows: GridAxis, cols: GridAxis, row: number, col: number) {
  return `${row === rows.shown(0, 1) ? ' sheet-top' : ''}${col === cols.shown(0, 1) ? ' sheet-left' : ''}`;
}

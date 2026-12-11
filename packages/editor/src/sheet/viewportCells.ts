import type { CellRef, CellView, Range, Sheets } from '@usual-office/core/sheets';

import type { CellIndex, Dimension } from './gridSelection.ts';
import { SHEET_COLUMNS, SHEET_ROWS } from './sheetData.ts';

/** Number of rows fetched per WASM `cellsIn` chunk (~128 rows = ~1–2k cells in <0.5ms). */
const CHUNK_ROWS = 128;
/** Maximum cached chunks kept per viewport index (~4,096 rows max in JS heap). */
const MAX_CHUNKS = 32;

const EMPTY_CELLS: CellView[] = [];

type RowMap = Map<number, CellView[]>;
type ChunkMap = Map<number, RowMap>;

type ViewportState = {
  readonly chunks: ChunkMap;
  readonly used: CellRef | undefined;
  /** Lazily materialized full sheet cells, only populated if a bulk command reads `view.cells`. */
  allCells?: CellView[] | undefined;
};

// Shared by every editor on the page: kept by the index, which is one sheet's cells.
const states = new WeakMap<CellIndex, ViewportState>();

function chunkOf(row: number): number {
  return Math.floor(row / CHUNK_ROWS);
}

function binarySearchCol(cells: readonly CellView[], col: number, after = false): number {
  let low = 0;
  let high = cells.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const at = (cells[mid] as CellView).col;
    if (after ? at > col : at >= col) high = mid;
    else low = mid + 1;
  }
  return low;
}

function groupByRow(cells: readonly CellView[]): RowMap {
  const rows: RowMap = new Map();
  let curRow = -1;
  let curList: CellView[] | undefined;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i] as CellView;
    if (cell.row !== curRow) {
      curRow = cell.row;
      curList = [cell];
      rows.set(curRow, curList);
    } else {
      curList?.push(cell);
    }
  }
  return rows;
}

function patchChunks(
  prev: ChunkMap,
  delta: { areas: Range[]; cells: CellView[]; removed: CellRef[] },
): ChunkMap {
  if (prev.size === 0) return new Map();
  const touchedChunks = new Set<number>();
  for (const area of delta.areas) {
    const first = chunkOf(area.startRow);
    const last = chunkOf(area.endRow);
    for (const c of prev.keys()) {
      if (c >= first && c <= last) touchedChunks.add(c);
    }
  }
  for (const cell of delta.cells) {
    const c = chunkOf(cell.row);
    if (prev.has(c)) touchedChunks.add(c);
  }
  for (const at of delta.removed) {
    const c = chunkOf(at.row);
    if (prev.has(c)) touchedChunks.add(c);
  }
  if (touchedChunks.size === 0) return new Map(prev);

  const next: ChunkMap = new Map(prev);
  const deltaByRow = groupByRow(delta.cells);
  const removedByRow = new Map<number, Set<number>>();
  for (const at of delta.removed) {
    let cols = removedByRow.get(at.row);
    if (!cols) {
      cols = new Set();
      removedByRow.set(at.row, cols);
    }
    cols.add(at.col);
  }

  for (const c of touchedChunks) {
    const oldRows = prev.get(c);
    if (!oldRows) continue;
    const chunkStart = c * CHUNK_ROWS;
    const chunkEnd = chunkStart + CHUNK_ROWS - 1;
    const nextRows: RowMap = new Map(oldRows);

    const touchedRows = new Set<number>();
    for (const area of delta.areas) {
      if (area.endRow < chunkStart || area.startRow > chunkEnd) continue;
      const from = Math.max(area.startRow, chunkStart);
      const to = Math.min(area.endRow, chunkEnd);
      for (const r of oldRows.keys()) {
        if (r >= from && r <= to) touchedRows.add(r);
      }
    }
    for (const r of deltaByRow.keys()) {
      if (r >= chunkStart && r <= chunkEnd) touchedRows.add(r);
    }
    for (const r of removedByRow.keys()) {
      if (r >= chunkStart && r <= chunkEnd) touchedRows.add(r);
    }

    for (const r of touchedRows) {
      const existing = oldRows.get(r);
      const added = deltaByRow.get(r);
      const removedCols = removedByRow.get(r);
      const rowAreas = delta.areas.filter((a) => r >= a.startRow && r <= a.endRow);
      const updated = new Map<number, CellView>();
      if (existing) {
        for (const cell of existing) {
          if (removedCols?.has(cell.col)) continue;
          if (rowAreas.some((a) => cell.col >= a.startCol && cell.col <= a.endCol)) continue;
          updated.set(cell.col, cell);
        }
      }
      if (added) {
        for (const cell of added) updated.set(cell.col, cell);
      }
      if (updated.size === 0) {
        nextRows.delete(r);
      } else {
        const list = [...updated.values()];
        list.sort((a, b) => a.col - b.col);
        nextRows.set(r, list);
      }
    }

    next.set(c, nextRows);
  }
  return next;
}

function makeViewportIndex(
  book: Sheets,
  sheet: string,
  state: ViewportState,
): { index: CellIndex; allCells: () => CellView[] } {
  const { chunks, used } = state;
  const end: CellRef = used ?? { row: 0, col: 0 };

  function loadChunk(chunk: number): RowMap {
    const existing = chunks.get(chunk);
    if (existing !== undefined) return existing;
    const startRow = chunk * CHUNK_ROWS;
    if (used === undefined || startRow > used.row) {
      const empty: RowMap = new Map();
      chunks.set(chunk, empty);
      return empty;
    }
    const endRow = Math.min(SHEET_ROWS - 1, startRow + CHUNK_ROWS - 1, used.row);
    const cells = book.cellsIn(sheet, {
      startRow,
      startCol: 0,
      endRow,
      endCol: Math.min(SHEET_COLUMNS - 1, used.col),
    });
    const rows = groupByRow(cells);
    if (chunks.size >= MAX_CHUNKS) {
      const oldest = chunks.keys().next().value;
      if (oldest !== undefined) chunks.delete(oldest);
    }
    chunks.set(chunk, rows);
    return rows;
  }

  function rowCells(row: number): readonly CellView[] | undefined {
    if (row < 0 || used === undefined || row > used.row) return undefined;
    return loadChunk(chunkOf(row)).get(row);
  }

  function get(row: number, col: number): CellView | undefined {
    const list = rowCells(row);
    if (list === undefined || list.length === 0) return undefined;
    const at = binarySearchCol(list, col);
    const cell = list[at];
    return cell?.col === col ? cell : undefined;
  }

  function nextInputColumn(row: number, col: number): number | undefined {
    const list = rowCells(row);
    if (list === undefined || list.length === 0) return undefined;
    const at = binarySearchCol(list, col, true);
    return list[at]?.col;
  }

  function jump(from: CellRef, axis: Dimension, delta: number, count: number): CellRef {
    return book.jumpCell(sheet, from, axis, delta, count);
  }

  function currentRegion(active: CellRef): Range {
    return book.currentRegion(sheet, active);
  }

  function columnCells(col: number, startRow?: number, endRow?: number): readonly CellView[] {
    if (used === undefined || col > used.col) return EMPTY_CELLS;
    const from = Math.max(0, startRow ?? 0);
    const to = Math.min(used.row, endRow ?? used.row);
    if (from > to) return EMPTY_CELLS;
    return book.cellsIn(sheet, {
      startRow: from,
      startCol: col,
      endRow: to,
      endCol: col,
    });
  }

  function eachInRows(startRow: number, endRow: number, visit: (cell: CellView) => void): void {
    if (used === undefined || startRow > used.row) return;
    const from = Math.max(0, startRow);
    const to = Math.min(endRow, used.row);
    const firstChunk = chunkOf(from);
    const lastChunk = chunkOf(to);
    for (let c = firstChunk; c <= lastChunk; c++) {
      const rows = loadChunk(c);
      for (
        let r = Math.max(from, c * CHUNK_ROWS);
        r <= Math.min(to, (c + 1) * CHUNK_ROWS - 1);
        r++
      ) {
        const list = rows.get(r);
        if (list) {
          for (let i = 0; i < list.length; i++) visit(list[i] as CellView);
        }
      }
    }
  }

  function allCells(): CellView[] {
    return (state.allCells ??= book.cells(sheet));
  }

  function rowEquals(
    row: number,
    other: { cells: readonly CellView[]; rowBounds: (r: number) => readonly [number, number] },
  ): boolean {
    if (index === other) return true;
    const otherState = states.get(other as CellIndex);
    if (otherState === undefined) return false;
    const c = chunkOf(row);
    const aChunk = chunks.get(c);
    const bChunk = otherState.chunks.get(c);
    if (aChunk === undefined || bChunk === undefined) return false;
    const aRow = aChunk.get(row);
    const bRow = bChunk.get(row);
    if (aRow === bRow) return true;
    if (aRow === undefined || bRow === undefined || aRow.length !== bRow.length) return false;
    for (let i = 0; i < aRow.length; i++) {
      if (aRow[i] !== bRow[i]) return false;
    }
    return true;
  }

  const index: CellIndex = {
    get cells() {
      return allCells();
    },
    rowBounds: () => [0, 0] as const,
    rowEquals,
    get,
    end,
    jump,
    nextInputColumn,
    currentRegion,
    columnCells,
    eachInRows,
  };
  states.set(index, state);
  return { index, allCells };
}

export type ViewportDelta =
  'unchanged' | 'whole' | { areas: Range[]; cells: CellView[]; removed: CellRef[] };

export type ViewportEntry = {
  readonly index: CellIndex;
  readonly used: CellRef | undefined;
  readonly allCells: () => CellView[];
  readonly sheet: string;
  readonly version: number;
  readonly layoutVersion: number;
};

type DeltaLogEntry = { sheet: string; version: number; delta: ViewportDelta };
const MAX_DELTA_LOG = 32;
// By workbook: the engine's changes, whichever editor reads them.
const deltaLogs = new WeakMap<Sheets, DeltaLogEntry[]>();

function recordViewportDelta(book: Sheets, sheet: string, version: number, delta: ViewportDelta) {
  let log = deltaLogs.get(book);
  if (!log) {
    log = [];
    deltaLogs.set(book, log);
  }
  const last = log.at(-1);
  if (last && last.sheet === sheet && last.version === version) return;
  log.push({ sheet, version, delta });
  if (log.length > MAX_DELTA_LOG) log.shift();
}

/**
 * Returns every incremental cell delta recorded on `sheet` for cell versions `(fromVersion, toVersion]`,
 * or `'whole'` if history was evicted or a full sheet invalidation occurred.
 */
export function viewportDeltasSince(
  book: Sheets,
  sheet: string,
  fromVersion: number,
  toVersion: number,
): 'whole' | Exclude<ViewportDelta, 'unchanged' | 'whole'>[] {
  if (fromVersion === toVersion) return [];
  const log = deltaLogs.get(book);
  if (!log || log.length === 0) return 'whole';
  const collected: Exclude<ViewportDelta, 'unchanged' | 'whole'>[] = [];
  let expected = fromVersion + 1;
  for (const entry of log) {
    if (entry.sheet !== sheet || entry.version <= fromVersion) continue;
    if (entry.version > toVersion) break;
    if (entry.version !== expected) return 'whole';
    if (entry.delta === 'whole') return 'whole';
    if (entry.delta !== 'unchanged') collected.push(entry.delta);
    expected++;
  }
  return expected > toVersion ? collected : 'whole';
}

/**
 * Per-workbook viewport state synced incrementally with `book.watchCells` + `book.cellChanges`.
 * Caching by `(book, sheet, version, layoutVersion)` makes it idempotent under React StrictMode double renders.
 */
// By workbook: it follows the engine's own `cellChanges`, which every reader of it shares.
const entries = new WeakMap<Sheets, ViewportEntry>();

function sameRef(a: CellRef | undefined, b: CellRef | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.row === b.row && a.col === b.col);
}

function nextUsedAfterDelta(
  book: Sheets,
  sheet: string,
  prevUsed: CellRef | undefined,
  delta: { areas: Range[]; cells: CellView[]; removed: CellRef[] },
): CellRef | undefined {
  if (prevUsed === undefined) return book.usedEnd(sheet);
  const touchesEdge =
    delta.removed.some((at) => at.row >= prevUsed.row || at.col >= prevUsed.col) ||
    delta.areas.some((a) => a.endRow >= prevUsed.row || a.endCol >= prevUsed.col);
  if (touchesEdge) return book.usedEnd(sheet);
  let row = prevUsed.row;
  let col = prevUsed.col;
  for (const cell of delta.cells) {
    if (cell.row > row) row = cell.row;
    if (cell.col > col) col = cell.col;
  }
  return row === prevUsed.row && col === prevUsed.col ? prevUsed : { row, col };
}

export function syncViewportCells(
  book: Sheets,
  sheet: string,
  version: number,
  layoutVersion = 0,
): ViewportEntry {
  const prev = entries.get(book);
  if (
    prev !== undefined &&
    prev.sheet === sheet &&
    prev.version === version &&
    prev.layoutVersion === layoutVersion
  ) {
    return prev;
  }
  if (prev !== undefined && prev.sheet === sheet) {
    const prevState = states.get(prev.index);
    const delta = prev.version === version ? 'unchanged' : book.cellChanges();
    const layoutChanged = prev.layoutVersion !== layoutVersion;
    if (delta === 'unchanged' && prevState !== undefined) {
      if (!layoutChanged) {
        if (prev.version !== version) recordViewportDelta(book, sheet, version, 'unchanged');
        const reused: ViewportEntry = { ...prev, version, layoutVersion };
        entries.set(book, reused);
        return reused;
      }
      const used = book.usedEnd(sheet);
      if (sameRef(used, prevState.used)) {
        if (prev.version !== version) recordViewportDelta(book, sheet, version, 'unchanged');
        const reused: ViewportEntry = { ...prev, version, layoutVersion };
        entries.set(book, reused);
        return reused;
      }
      const nextState: ViewportState = {
        chunks: new Map(prevState.chunks),
        used,
        ...(prevState.allCells !== undefined ? { allCells: prevState.allCells } : {}),
      };
      const built = makeViewportIndex(book, sheet, nextState);
      if (prev.version !== version) recordViewportDelta(book, sheet, version, 'unchanged');
      const next: ViewportEntry = { ...built, used, sheet, version, layoutVersion };
      entries.set(book, next);
      return next;
    }
    if (delta !== 'whole' && delta !== 'unchanged' && prevState !== undefined) {
      recordViewportDelta(book, sheet, version, delta);
      const used = layoutChanged
        ? book.usedEnd(sheet)
        : nextUsedAfterDelta(book, sheet, prevState.used, delta);
      const nextState: ViewportState = {
        chunks: patchChunks(prevState.chunks, delta),
        used,
      };
      const built = makeViewportIndex(book, sheet, nextState);
      const next: ViewportEntry = { ...built, used, sheet, version, layoutVersion };
      entries.set(book, next);
      return next;
    }
  }
  recordViewportDelta(book, sheet, version, 'whole');
  book.watchCells(sheet);
  const used = book.usedEnd(sheet);
  const nextState: ViewportState = { chunks: new Map(), used };
  const built = makeViewportIndex(book, sheet, nextState);
  const next: ViewportEntry = { ...built, used, sheet, version, layoutVersion };
  entries.set(book, next);
  return next;
}

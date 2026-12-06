// The open sheet's cells, kept in step with the engine's changes (`Workbook.openCells`): an
// edit sends the cells of the areas it changed and the formulas' cells that show something new,
// not the sheet again. A sheet can hold millions of cells; this keeps the work per edit to a
// copy of the list's references, and to nothing when nothing on the sheet changed.
import type {
  SheetCellRef as CellRef,
  SheetCellView as CellView,
  SheetRange as Range,
} from '../wasm/usual_wasm.js';

/** What changed on a sheet since it was last read (the engine's `cellChanges`). */
export type CellChanges = { areas: Range[]; cells: CellView[]; removed: CellRef[] };

/** Excel's column count: a place's order key is its row, then its column. */
const COLUMNS = 16_384;
const place = (row: number, col: number) => row * COLUMNS + col;

/** The index of the first cell at or after a place, in cells ordered by place. */
function seek(cells: readonly { row: number; col: number }[], at: number, low = 0) {
  let high = cells.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const cell = cells[mid] as CellView;
    if (place(cell.row, cell.col) < at) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** A run of the old list (`start` to before `end`) and what replaces it. */
type Span = { start: number; end: number; at: number; cells: CellView[] };

/** The cells after the changes, as a new list; the same list when nothing changed. */
export function patchCells(cells: CellView[], changes: CellChanges): CellView[] {
  const { areas, removed } = changes;
  if (!areas.length && !changes.cells.length && !removed.length) return cells;
  const inArea = (row: number, col: number) =>
    areas.some((a) => row >= a.startRow && row <= a.endRow && col >= a.startCol && col <= a.endCol);
  // The rows the areas span, joined where they meet: each is rebuilt from the old cells outside
  // the areas and the new cells in its rows.
  const bands: [number, number][] = [];
  for (const { startRow, endRow } of areas.toSorted((a, b) => a.startRow - b.startRow)) {
    const last = bands.at(-1);
    if (last && startRow <= last[1] + 1) last[1] = Math.max(last[1], endRow);
    else bands.push([startRow, endRow]);
  }
  const inBand = (row: number) => bands.some(([first, last]) => row >= first && row <= last);
  const gone = new Set(removed.map(({ row, col }) => place(row, col)));
  const spans: Span[] = [];
  for (const [first, last] of bands) {
    const start = seek(cells, place(first, 0));
    const end = seek(cells, place(last + 1, 0), start);
    const from = seek(changes.cells, place(first, 0));
    const incoming = changes.cells.slice(from, seek(changes.cells, place(last + 1, 0), from));
    const kept = cells
      .slice(start, end)
      .filter((c) => !inArea(c.row, c.col) && !gone.has(place(c.row, c.col)));
    spans.push({ start, end, at: place(first, 0), cells: merge(kept, incoming) });
  }
  // Places outside the bands: one cell each, replaced, added or removed.
  const singles = [
    ...changes.cells.filter((c) => !inBand(c.row)).map((c) => ({ at: place(c.row, c.col), c })),
    ...removed.filter((r) => !inBand(r.row)).map((r) => ({ at: place(r.row, r.col), c: null })),
  ].toSorted((a, b) => a.at - b.at);
  for (const { at, c } of singles) {
    const start = seek(cells, at);
    const found = cells[start];
    const end = found && place(found.row, found.col) === at ? start + 1 : start;
    if (c || end > start) spans.push({ start, end, at, cells: c ? [c] : [] });
  }
  spans.sort((a, b) => a.start - b.start || a.at - b.at);
  if (spans.every((s) => s.end - s.start === s.cells.length)) {
    // Each place kept: copy the list and write the new cells over the old.
    const next = cells.slice();
    for (const { start, cells: some } of spans)
      for (let i = 0; i < some.length; i++) next[start + i] = some[i] as CellView;
    return next;
  }
  const pieces: CellView[][] = [];
  let from = 0;
  for (const { start, end, cells: some } of spans) {
    pieces.push(cells.slice(from, start), some);
    from = end;
  }
  pieces.push(cells.slice(from));
  return ([] as CellView[]).concat(...pieces);
}

/** Two lists in place order as one; on the same place, the second's cell. */
function merge(old: CellView[], incoming: CellView[]) {
  if (!incoming.length) return old;
  const out: CellView[] = [];
  let i = 0;
  let j = 0;
  while (i < old.length || j < incoming.length) {
    const a = old[i];
    const b = incoming[j];
    const pa = a ? place(a.row, a.col) : Infinity;
    const pb = b ? place(b.row, b.col) : Infinity;
    if (pb <= pa) {
      out.push(b as CellView);
      j++;
      if (pa === pb) i++;
    } else {
      out.push(a as CellView);
      i++;
    }
  }
  return out;
}

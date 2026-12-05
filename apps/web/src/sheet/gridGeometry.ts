import type { GridPoint } from '@usual-office/core/protocol';

export const ROW_HEADER = 42;
export const COLUMN_HEADER = 20;
export const DEFAULT_ROW_HEIGHT = 20;
export const DEFAULT_COLUMN_WIDTH = 64;
/** How thick the grid's scroll bars are, over the cells' right and bottom edges. */
export const SCROLL_BAR = 10;

// Keep the native scroll extent below browser layout limits. Larger sheets still use their
// real cell sizes in the rendered window; only their scrollbar travel is compressed.
export const MAX_SCROLL_EXTENT = 16_000_000;
// Keep just-scrolled-past cells mounted through a typical wheel step, within the ten-item budget.
const OVERSCAN_BEFORE = 8;
const OVERSCAN_AFTER = 2;

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** Index of the first entry that satisfies a monotone predicate, or the length. */
export function lowerBound(length: number, matches: (index: number) => boolean) {
  let low = 0;
  let high = length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (matches(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** A run of hidden rows or columns, `start` to `end` inclusive. */
export type HiddenRun = { start: number; end: number };

/**
 * A run of rows (or columns), `start` to `end`, each of the same size: its own (`size`), or
 * none when hidden by hand, or filtered out. Without a size, it is the default one.
 */
export type AxisRun = {
  start: number;
  end: number;
  size?: number | undefined;
  hidden?: boolean | undefined;
  filtered?: boolean | undefined;
};

/** One row or column's overrides, `[index, size, hidden, filtered]`, or a run of them. */
export type AxisEntry =
  readonly [number, number | undefined, (boolean | undefined)?, (boolean | undefined)?] | AxisRun;

function addToRuns(runs: HiddenRun[], start: number, end: number) {
  const run = runs.at(-1);
  if (run !== undefined && run.end >= start - 1) run.end = Math.max(run.end, end);
  else runs.push({ start, end });
}

/**
 * The pixel offset of any boundary, from the runs of rows (or columns) whose size is not the
 * default: a sheet has a million rows, and a height set on all of them is one run. A hidden row
 * or column takes no space: its size is 0. So does a row a filter hides (`filtered`), which is
 * not hidden by hand: it is not among `hidden`, which can be shown again.
 */
export class GridAxis {
  readonly count: number;
  readonly defaultSize: number;
  /** The ones hidden by hand, as runs in order. */
  readonly hidden: HiddenRun[] = [];
  /** Those and the filtered ones: every one that takes no space, as runs in order. */
  readonly #skipped: HiddenRun[] = [];
  /** The runs not of the default size, in order, each with the pixels added before it. */
  readonly #sized: { start: number; end: number; size: number; before: number }[] = [];

  constructor(count: number, defaultSize: number, entries: Iterable<AxisEntry>) {
    this.count = count;
    this.defaultSize = defaultSize;
    let before = 0;
    for (const entry of entries) {
      const run: AxisRun = Array.isArray(entry)
        ? { start: entry[0], end: entry[0], size: entry[1], hidden: entry[2], filtered: entry[3] }
        : (entry as AxisRun);
      if (run.start >= count) continue;
      const end = Math.min(run.end, count - 1);
      if (run.hidden === true) addToRuns(this.hidden, run.start, end);
      const skipped = run.hidden === true || run.filtered === true;
      if (skipped) addToRuns(this.#skipped, run.start, end);
      const size = skipped ? 0 : run.size;
      if (size === undefined || size === defaultSize) continue;
      this.#sized.push({ start: run.start, end, size, before });
      before += (end - run.start + 1) * (size - defaultSize);
    }
  }

  /** The run of hidden (or filtered) ones that holds an index, if it is one of them. */
  #runAt(index: number) {
    const runs = this.#skipped;
    const run = runs[lowerBound(runs.length, (i) => (runs[i]?.end ?? Infinity) >= index)];
    return run !== undefined && run.start <= index ? run : undefined;
  }

  isHidden(index: number) {
    return this.#runAt(index) !== undefined;
  }

  /**
   * The nearest shown index from `index` on, going `direction` (1 or -1), or `undefined` when
   * every one that way is hidden.
   */
  shown(index: number, direction: 1 | -1): number | undefined {
    if (index < 0 || index >= this.count) return undefined;
    const run = this.#runAt(index);
    if (run === undefined) return index;
    return this.shown(direction > 0 ? run.end + 1 : run.start - 1, direction);
  }

  /** The nearest shown index to `index`: forward first, then back; `index` if none is shown. */
  nearestShown(index: number, direction: 1 | -1 = 1) {
    const at = clamp(index, 0, this.count - 1);
    return this.shown(at, direction) ?? this.shown(at, direction > 0 ? -1 : 1) ?? at;
  }

  /** The size of one row or column (0 when hidden). */
  size(index: number) {
    return this.offset(index + 1) - this.offset(index);
  }

  offset(index: number) {
    const sized = this.#sized;
    // The last run that starts before the boundary: the ones after it add nothing yet.
    const run = sized[lowerBound(sized.length, (i) => (sized[i]?.start ?? Infinity) >= index) - 1];
    if (run === undefined) return index * this.defaultSize;
    const counted = Math.min(index, run.end + 1) - run.start;
    return index * this.defaultSize + run.before + counted * (run.size - this.defaultSize);
  }

  get total() {
    return this.offset(this.count);
  }

  at(pixel: number) {
    return lowerBound(this.count, (i) => this.offset(i + 1) > pixel);
  }

  window(start: number, length: number) {
    const first = Math.max(0, this.at(start) - OVERSCAN_BEFORE);
    const last = this.at(start + length);
    const end = Math.min(
      this.count,
      last + Number(this.offset(last) < start + length) + OVERSCAN_AFTER,
    );
    let offset = this.offset(first);
    return Array.from({ length: end - first }, (_, i) => {
      const index = first + i;
      const next = this.offset(index + 1);
      const item = { index, offset, size: next - offset };
      offset = next;
      return item;
    });
  }

  wholeRows(start: number, length: number) {
    const first = lowerBound(this.count, (i) => this.offset(i) >= start);
    const end = lowerBound(this.count, (i) => this.offset(i + 1) > start + length);
    return { first, count: Math.max(0, end - first) };
  }

  reveal(index: number, start: number, length: number) {
    const leading = this.offset(index);
    const trailing = this.offset(index + 1);
    if (trailing - leading > length) {
      return leading < start || leading >= start + length ? leading : start;
    }
    if (leading < start) return leading;
    return Math.max(start, trailing - length);
  }
}

/** The frozen rows and columns: how many, their full size, and the size shown (within the view). */
export type FrozenArea = {
  rows: number;
  columns: number;
  /** Their whole height and width, in pixels. */
  fullHeight: number;
  fullWidth: number;
  /** As much of that as the view shows, below and right of the headers. */
  height: number;
  width: number;
};

export function frozenArea(
  rows: GridAxis,
  cols: GridAxis,
  frozenRows: number,
  frozenColumns: number,
  view: { width: number; height: number },
): FrozenArea {
  const r = Math.min(frozenRows, rows.count);
  const c = Math.min(frozenColumns, cols.count);
  const fullHeight = rows.offset(r);
  const fullWidth = cols.offset(c);
  return {
    rows: r,
    columns: c,
    fullHeight,
    fullWidth,
    height: Math.min(fullHeight, Math.max(0, view.height - COLUMN_HEADER)),
    width: Math.min(fullWidth, Math.max(0, view.width - ROW_HEADER)),
  };
}

/**
 * The boundary nearest a point of the body (pixels from the end of the headers), as the count of
 * rows or columns before it. The frozen part does not scroll; the rest is `scroll` along.
 */
export function boundaryAt(axis: GridAxis, pixel: number, scroll: number, frozenShown: number) {
  const offset = pixel <= frozenShown ? pixel : pixel + scroll;
  const index = axis.at(offset);
  if (index >= axis.count) return axis.count;
  const start = axis.offset(index);
  const end = axis.offset(index + 1);
  return offset - start < end - offset ? index : index + 1;
}

/** A fraction kept to three places: a thousandth of a cell is less than a pixel. */
const fraction = (value: number) => Math.round(clamp(value, 0, 1) * 1000) / 1000;

/**
 * The place in the sheet under a point of the body (pixels from the end of the headers), as a
 * cell and where in it (`GridPoint`), whatever the zoom, scroll and sizes: what is sent of the
 * mouse to the others. The frozen part does not scroll; the rest is `scroll` along. `undefined`
 * past the sheet's last row or column, or over the headers.
 */
export function gridPointAt(
  rows: GridAxis,
  cols: GridAxis,
  at: { x: number; y: number },
  scroll: { x: number; y: number },
  frozenShown: { width: number; height: number },
): GridPoint | undefined {
  if (at.x < 0 || at.y < 0) return undefined;
  const x = at.x < frozenShown.width ? at.x : at.x + scroll.x;
  const y = at.y < frozenShown.height ? at.y : at.y + scroll.y;
  const col = cols.at(x);
  const row = rows.at(y);
  if (col >= cols.count || row >= rows.count) return undefined;
  const width = cols.size(col);
  const height = rows.size(row);
  return {
    row,
    col,
    x: width > 0 ? fraction((x - cols.offset(col)) / width) : 0,
    y: height > 0 ? fraction((y - rows.offset(row)) / height) : 0,
  };
}

/** Where a `GridPoint` is in the sheet's own pixels, from its top-left corner, as drawn here. */
export function pointPixels(rows: GridAxis, cols: GridAxis, point: GridPoint) {
  const col = clamp(point.col, 0, cols.count - 1);
  const row = clamp(point.row, 0, rows.count - 1);
  return {
    x: cols.offset(col) + clamp(point.x, 0, 1) * cols.size(col),
    y: rows.offset(row) + clamp(point.y, 0, 1) * rows.size(row),
  };
}

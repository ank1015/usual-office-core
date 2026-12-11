// What a chart is made of, from cells: Sheets' guess at the data, the series and the type when
// a chart is inserted, and the series again when the chart editor changes the data range, the
// orientation, the headers or the labels.

import {
  type CellView,
  type ChartKind,
  type ChartSpec,
  type DataRange,
  type NumberFormat,
  type Range,
  type SheetInfo,
  toA1,
} from '@usual-office/core/sheets';

import { parseSelection } from '../gridSelection.ts';

/** What the guess needs of a sheet. */
export type SheetCells = {
  sheet: string;
  cells: CellView[];
  rowCount: number;
  columnCount: number;
  /** A cell's number format, if it has one. */
  numberFormat: (row: number, col: number) => NumberFormat | undefined;
};

/** How a data range is cut into series. */
export type Cut = {
  /** Each column a series (else each row). */
  byColumns: boolean;
  /** The first cell of each series is its name. */
  header: boolean;
  /** The first column (row) is the labels. */
  labels: boolean;
};

const key = (row: number, col: number) => `${row}:${col}`;

function filled(cells: CellView[]) {
  const map = new Map<string, CellView>();
  for (const cell of cells) if (cell.value.type !== 'empty') map.set(key(cell.row, cell.col), cell);
  return map;
}

/**
 * The data a chart is made of: the range given, or for one cell the block of filled cells
 * around it (Sheets' "detect data"), trimmed to what is filled.
 */
export function dataRange(range: Range, data: SheetCells): Range | undefined {
  const map = filled(data.cells);
  const has = (row: number, col: number) => map.has(key(row, col));
  let r = { ...range };
  if (r.startRow === r.endRow && r.startCol === r.endCol) {
    // Grows by any filled cell touching it, corners too, until none does.
    for (let grew = true; grew;) {
      grew = false;
      const touches = (row: number, col: number) =>
        row >= 0 && col >= 0 && row < data.rowCount && col < data.columnCount && has(row, col);
      const side = (fixed: number, from: number, to: number, row: boolean) => {
        for (let i = from; i <= to; i++)
          if (row ? touches(fixed, i) : touches(i, fixed)) return true;
        return false;
      };
      if (side(r.startRow - 1, r.startCol - 1, r.endCol + 1, true)) {
        r.startRow--;
        grew = true;
      }
      if (side(r.endRow + 1, r.startCol - 1, r.endCol + 1, true)) {
        r.endRow++;
        grew = true;
      }
      if (side(r.startCol - 1, r.startRow, r.endRow, false)) {
        r.startCol--;
        grew = true;
      }
      if (side(r.endCol + 1, r.startRow, r.endRow, false)) {
        r.endCol++;
        grew = true;
      }
    }
  }
  // Trimmed to its filled cells: a whole column holds a million empty ones.
  let top = Infinity;
  let bottom = -1;
  let left = Infinity;
  let right = -1;
  for (const cell of map.values()) {
    if (cell.row < r.startRow || cell.row > r.endRow) continue;
    if (cell.col < r.startCol || cell.col > r.endCol) continue;
    top = Math.min(top, cell.row);
    bottom = Math.max(bottom, cell.row);
    left = Math.min(left, cell.col);
    right = Math.max(right, cell.col);
  }
  if (bottom < 0) return;
  r = { startRow: top, endRow: bottom, startCol: left, endCol: right };
  return r;
}

/** The lines (columns or rows) of a range, each as a one-column or one-row range. */
function lines(range: Range, byColumns: boolean): Range[] {
  if (byColumns) {
    return Array.from({ length: range.endCol - range.startCol + 1 }, (_, i) => ({
      ...range,
      startCol: range.startCol + i,
      endCol: range.startCol + i,
    }));
  }
  return Array.from({ length: range.endRow - range.startRow + 1 }, (_, i) => ({
    ...range,
    startRow: range.startRow + i,
    endRow: range.startRow + i,
  }));
}

/** The labels and the series of a data range cut that way. */
export function cutRange(
  sheet: string,
  range: Range,
  cut: Cut,
): { labels?: DataRange; series: { range: DataRange }[] } {
  const all = lines(range, cut.byColumns).map((r) => ({ sheet, range: r }));
  if (cut.labels && all.length > 1) {
    const [labels, ...series] = all;
    if (labels !== undefined) return { labels, series: series.map((r) => ({ range: r })) };
  }
  return { series: all.map((r) => ({ range: r })) };
}

const vertical = (r: Range) => r.startCol === r.endCol && r.startRow !== r.endRow;
const horizontal = (r: Range) => r.startRow === r.endRow && r.startCol !== r.endCol;
const firstCell = (r: Range): [number, number] => [r.startRow, r.startCol];

const isDate = (format: NumberFormat | undefined) =>
  format?.kind === 'date' || format?.kind === 'dateTime' || format?.kind === 'time';

/** Sheets' guess at a chart for a range: how it is cut, and its type. */
export function guess(range: Range, data: SheetCells): { cut: Cut; kind: ChartKind } {
  const { cut, kind } = infer(range, data);
  return { cut, kind };
}

function infer(range: Range, data: SheetCells) {
  const map = filled(data.cells);
  const type = (row: number, col: number) => map.get(key(row, col))?.value.type ?? 'empty';
  // The filled cells of a part of the range, read from the sheet's cells rather than walked:
  // the others are empty.
  const filledIn = (r: Range) =>
    [...map.values()].filter(
      (c) => c.row >= r.startRow && c.row <= r.endRow && c.col >= r.startCol && c.col <= r.endCol,
    );
  const rows = range.endRow - range.startRow + 1;
  const columns = range.endCol - range.startCol + 1;
  // Series go down the columns, unless the range is wider than it is high.
  const byColumns = rows >= columns;
  const series = lines(range, byColumns);
  const rest = (r: Range): Range =>
    byColumns ? { ...r, startRow: r.startRow + 1 } : { ...r, startCol: r.startCol + 1 };
  // A header: the first cells are not numbers, and below them are.
  const header =
    (byColumns ? rows : columns) > 1 &&
    series.every((s) => type(...firstCell(s)) !== 'number') &&
    series.some((s) => filledIn(rest(s)).some((c) => c.value.type === 'number'));
  const body = (s: Range) => filledIn(header ? rest(s) : s);
  const numeric = (s: Range) => {
    const cells = body(s);
    return cells.length > 0 && cells.every((c) => c.value.type === 'number');
  };
  const textOnly = (s: Range) => {
    const values = body(s);
    return values.length > 0 && values.every((c) => c.value.type === 'text');
  };
  const textLabel = series.find(textOnly);
  const first = series[0];
  const dated =
    first !== undefined &&
    body(first).some((c) => c.value.type === 'number' && isDate(data.numberFormat(c.row, c.col)));
  let labelLine: Range | undefined;
  let kind: ChartKind = 'column';
  if (first !== undefined && series.length > 1) {
    if (dated) {
      labelLine = first;
      kind = 'line';
    } else if (textLabel !== undefined) {
      labelLine = textLabel;
    } else if (!numeric(first)) {
      labelLine = first;
    } else if (series.length === 2) {
      labelLine = first;
      kind = 'scatter';
    }
  }
  return {
    cut: { byColumns, header, labels: labelLine !== undefined },
    kind,
    labelLine,
    numericLines: series.filter((line) => !textOnly(line)),
  };
}

/** The spec of a chart inserted on a range. Histograms use all numeric observations. */
export function newChartSpec(range: Range, data: SheetCells, observations = false): ChartSpec {
  const { cut, kind, labelLine, numericLines } = infer(range, data);
  return {
    kind,
    ...(!observations && labelLine !== undefined
      ? { labels: { sheet: data.sheet, range: labelLine } }
      : {}),
    series: numericLines
      .filter((line) => observations || line !== labelLine)
      .map((line) => ({ range: { sheet: data.sheet, range: line } })),
    header: cut.header,
  };
}

/** The range a chart's labels and series together cover, when they are on one sheet. */
export function specRange(spec: ChartSpec): DataRange | undefined {
  const parts = [...(spec.labels ? [spec.labels] : []), ...spec.series.map((s) => s.range)];
  const [head] = parts;
  if (head === undefined || parts.some((p) => p.sheet !== head.sheet)) return;
  return {
    sheet: head.sheet,
    range: {
      startRow: Math.min(...parts.map((p) => p.range.startRow)),
      startCol: Math.min(...parts.map((p) => p.range.startCol)),
      endRow: Math.max(...parts.map((p) => p.range.endRow)),
      endCol: Math.max(...parts.map((p) => p.range.endCol)),
    },
  };
}

/** How a chart's spec cuts its data range. */
export function cutOf(spec: ChartSpec): Cut {
  const ranges = [...(spec.labels ? [spec.labels] : []), ...spec.series.map((s) => s.range)];
  // A range of one cell says nothing: it is cut by columns.
  const byColumns =
    ranges.some((r) => vertical(r.range)) || !ranges.some((r) => horizontal(r.range));
  return { byColumns, header: spec.header ?? false, labels: spec.labels !== undefined };
}

/**
 * The spec with its series made again from a data range cut a new way. Each series keeps the
 * colour, type and axis of the one in its place.
 */
export function recut(spec: ChartSpec, data: DataRange, cut: Cut): ChartSpec {
  const { labels, series } = cutRange(data.sheet, data.range, cut);
  const next: ChartSpec = {
    ...spec,
    header: cut.header,
    series: series.map((s, i) => ({ ...spec.series[i], range: s.range })),
  };
  if (labels === undefined) delete next.labels;
  else next.labels = labels;
  return next;
}

/** A range as people write it, with its sheet's name when not on `here`. */
export function rangeText(data: DataRange, sheets: SheetInfo[], here: string): string {
  const { range } = data;
  const a = toA1(range.startRow, range.startCol);
  const b = toA1(range.endRow, range.endCol);
  const cells = a === b ? a : `${a}:${b}`;
  if (data.sheet === here) return cells;
  const name = sheets.find((s) => s.id === data.sheet)?.name ?? '';
  const quoted = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`;
  return `${quoted}!${cells}`;
}

/** A range typed in the chart editor (`B2:B9`, `'My sheet'!A1:C4`); `undefined` if it is not one. */
export function parseRange(
  text: string,
  sheets: SheetInfo[],
  here: string,
  size: (sheet: string) => { rows: number; columns: number },
): DataRange | undefined {
  const at = text.lastIndexOf('!');
  let sheet = here;
  let cells = text.trim();
  if (at >= 0) {
    let name = text.slice(0, at).trim();
    if (name.startsWith("'") && name.endsWith("'") && name.length >= 2)
      name = name.slice(1, -1).replaceAll("''", "'");
    const found = sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (found === undefined) return;
    sheet = found.id;
    cells = text.slice(at + 1).trim();
  }
  const { rows, columns } = size(sheet);
  const range = parseSelection(cells, rows, columns);
  return range === undefined ? undefined : { sheet, range };
}

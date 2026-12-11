// What a column's filter dropdown lists and reads: the column's values, as their cells show
// them, whether each is shown now, and its kind (number, date, text); and the colours its
// cells have.

import {
  type CellFormat,
  type CellView,
  type Filter,
  type Value,
  Sheets,
} from '@usual-office/core/sheets';

import type { CellFormats } from '../sheetData.ts';
import { type ColumnKind, isDateFormat } from './filterRules.ts';

export type ListedValue = {
  text: string;
  value: Value | undefined;
  kind: ColumnKind | undefined;
  /** Whether a row with it is shown now: checked in the list. */
  shown: boolean;
};

/**
 * The rows of the filter (below its header) another column's criteria hide: the ones whose
 * values this column's list leaves out, as Excel does. Worked out on a copy of the workbook
 * without this column's criteria; the document itself is not changed.
 */
function hiddenByOthers(workbook: Sheets, sheet: string, filter: Filter, column: number) {
  if (!filter.criteria.some((c) => c.column !== column)) return new Set<number>();
  if (!filter.criteria.some((c) => c.column === column)) {
    return new Set(workbook.filteredRows(sheet));
  }
  using copy = Sheets.fromCheckpointPacked(workbook.checkpointPacked(), {
    assets: workbook.assetStore,
  });
  copy.apply({ type: 'setFilterCriteria', sheet, column, criteria: null });
  return new Set(copy.filteredRows(sheet));
}

function rank(value: Value | undefined) {
  switch (value?.type) {
    case undefined:
    case 'empty':
      return 5;
    case 'number':
      return 1;
    case 'text':
      return value.value === '' ? 5 : 2;
    case 'bool':
      return 3;
    case 'error':
      return 4;
  }
}

/** Numbers (and dates) smallest first, text A to Z, booleans, errors, then (Blanks), as Excel. */
function compare(a: ListedValue, b: ListedValue) {
  const order = rank(a.value) - rank(b.value);
  if (order !== 0) return order;
  if (a.value?.type === 'number' && b.value?.type === 'number')
    return a.value.value - b.value.value;
  return a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true });
}

function kindOfCell(cell: CellView | undefined, format: CellFormat | undefined) {
  const value = cell?.value;
  if (value === undefined || value.type === 'empty') return undefined;
  if (value.type === 'text') return value.value === '' ? undefined : 'text';
  if (value.type === 'number') return isDateFormat(format?.numberFormat) ? 'date' : 'number';
  return 'text';
}

/**
 * The column's values in the filter's rows below its header, each once. The rows are read by
 * the cells the column has, so a filter over whole columns reads only what is in them: the rows
 * without a cell are all (Blanks).
 */
export function columnValues(
  workbook: Sheets,
  sheet: string,
  filter: Filter,
  column: number,
  cells: CellView[],
  formats: Pick<CellFormats, 'at'>,
): ListedValue[] {
  const { startRow, endRow } = filter.range;
  const others = hiddenByOthers(workbook, sheet, filter, column);
  const hidden = new Set(workbook.filteredRows(sheet));
  const inColumn = new Map<number, CellView>();
  for (const cell of cells) {
    if (cell.col === column && cell.row > startRow && cell.row <= endRow) {
      inColumn.set(cell.row, cell);
    }
  }
  const found = new Map<string, ListedValue>();
  const list = (
    text: string,
    value: Value | undefined,
    kind: ColumnKind | undefined,
    shown: boolean,
  ) => {
    const listed = found.get(text);
    if (listed === undefined) found.set(text, { text, value, kind, shown });
    else listed.shown ||= shown;
  };
  for (const [row, cell] of [...inColumn].toSorted(([a], [b]) => a - b)) {
    if (others.has(row)) continue;
    const kind = kindOfCell(cell, formats.at(row, column));
    list(cell.display, cell.value, kind, !hidden.has(row));
  }
  // The rows without a cell, counted rather than walked.
  const inRange = (row: number) => row > startRow && row <= endRow && !inColumn.has(row);
  const skipped = [...others].filter(inRange);
  const blanks = endRow - startRow - inColumn.size - skipped.length;
  if (blanks > 0) {
    const hiddenBlanks = [...hidden].filter((row) => inRange(row) && !others.has(row)).length;
    list('', undefined, undefined, blanks > hiddenBlanks);
  }
  return [...found.values()].toSorted(compare);
}

/**
 * The fill (or text) colours the column's cells below the header have, as `#rrggbb`, and
 * whether some have none (No Fill, Automatic).
 */
export function columnColors(
  filter: Filter,
  column: number,
  formats: Pick<CellFormats, 'within'>,
  target: 'fill' | 'text',
): { colors: string[]; none: boolean } {
  const colors = new Set<string>();
  const { startRow, endRow } = filter.range;
  const below = { startRow: startRow + 1, endRow, startCol: column, endCol: column };
  // The formats' rectangles, not the rows: the filter may be over whole columns.
  let colored = 0;
  for (const { range, format } of formats.within(below)) {
    const color = target === 'fill' ? format.fillColor : format.textColor;
    if (color === undefined) continue;
    colors.add(color.toLowerCase());
    colored += range.endRow - range.startRow + 1;
  }
  return { colors: [...colors].toSorted(), none: colored < endRow - startRow };
}

/** A date's year, month (1 to 12) and day, from its serial number, as Excel counts them. */
export function dateParts(serial: number): { year: number; month: number; day: number } {
  const whole = Math.floor(serial);
  // Excel's 1900 has a 29 February, serial 60, as Lotus 1-2-3's had.
  if (whole === 60) return { year: 1900, month: 2, day: 29 };
  const date = new Date(Date.UTC(1900, 0, whole < 60 ? whole : whole - 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** Orders by a number of each. */
const by =
  <T>(key: (t: T) => number) =>
  (a: T, b: T) =>
    key(a) - key(b);

export type DayNode = { day: number; values: ListedValue[] };
export type MonthNode = { month: number; days: DayNode[] };
export type YearNode = { year: number; months: MonthNode[] };

/**
 * A date column's values as Excel's filter lists them: the dates grouped by year, then month,
 * then day, each in order; the other values (text, (Blanks)) after them.
 */
export function dateTree(values: ListedValue[]): { years: YearNode[]; rest: ListedValue[] } {
  const years: YearNode[] = [];
  const rest: ListedValue[] = [];
  for (const v of values) {
    if (v.kind !== 'date' || v.value?.type !== 'number') {
      rest.push(v);
      continue;
    }
    const { year, month, day } = dateParts(v.value.value);
    let y = years.find((n) => n.year === year);
    if (y === undefined) years.push((y = { year, months: [] }));
    let m = y.months.find((n) => n.month === month);
    if (m === undefined) y.months.push((m = { month, days: [] }));
    let d = m.days.find((n) => n.day === day);
    if (d === undefined) m.days.push((d = { day, values: [] }));
    d.values.push(v);
  }
  years.sort(by((n) => n.year));
  for (const y of years) {
    y.months.sort(by((n) => n.month));
    for (const m of y.months) m.days.sort(by((n) => n.day));
  }
  return { years, rest };
}

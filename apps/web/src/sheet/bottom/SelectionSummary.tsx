// The selection's statistics on the status bar's right, as Excel shows them when more than one
// cell with something in it is selected: Average, Count and Sum. Excel's Customize Status Bar,
// which chooses others, is left out (the user's decision).

import {
  type CellView,
  formatNumber as engineFormatNumber,
  type NumberFormat,
  type Range,
} from '@usual-office/core/sheets';
import { useMemo } from 'react';

import { useEditor } from '../editor.tsx';
import { isDateFormat } from '../filter/filterRules.ts';
import { contains, indexCells } from '../gridSelection.ts';
import { useSheetFilter } from '../filter/sheetFilter.ts';
import type { CellFormats } from '../sheetData.ts';

export type Statistic = 'average' | 'count' | 'sum';

const NAMES: Record<Statistic, string> = {
  average: 'Average',
  count: 'Count',
  sum: 'Sum',
};

const SHOWN: Statistic[] = ['average', 'count', 'sum'];

type Totals = {
  count: number;
  numbers: number;
  sum: number;
  /** The number format of the first number selected: the statistics are shown in it. */
  format: NumberFormat | undefined;
};

/**
 * What the selection holds; each cell counted once, however many ranges cover it. Read from the
 * sheet's cells, not the selection's: a whole column selected is a million cells.
 */
export function summarize(
  cells: CellView[],
  ranges: Range[],
  formats?: Pick<CellFormats, 'at'>,
  hidden?: ReadonlySet<number>,
): Totals {
  const totals: Totals = {
    count: 0,
    numbers: 0,
    sum: 0,
    format: undefined,
  };
  const visit = ({ row, col, value }: CellView) => {
    if (
      value.type === 'empty' ||
      hidden?.has(row) ||
      !ranges.some((range) => contains(range, row, col))
    )
      return;
    totals.count++;
    if (value.type !== 'number') return;
    if (totals.numbers === 0) totals.format = formats?.at(row, col)?.numberFormat;
    totals.numbers++;
    totals.sum += value.value;
  };
  // Only the rows the ranges are on, each once and in order: the cells are visited in the same
  // order as a pass over them all, without the rest of the sheet.
  const spans = ranges
    .map((range) => [range.startRow, range.endRow] as const)
    .toSorted((a, b) => a[0] - b[0]);
  const index = indexCells(cells);
  let from = -1;
  let to = -2;
  for (const [start, end] of spans) {
    if (start <= to + 1) {
      to = Math.max(to, end);
      continue;
    }
    if (from <= to) index.eachInRows(from, to, visit);
    from = start;
    to = end;
  }
  if (from <= to) index.eachInRows(from, to, visit);
  return totals;
}

/**
 * A number as the General format shows it: thousands separated, up to ten significant digits
 * after the point, and without the noise of binary fractions (0.1 + 0.2).
 */
export function formatNumber(n: number): string {
  const clean = Number(n.toPrecision(15));
  const whole = clean === 0 ? 1 : Math.floor(Math.log10(Math.abs(clean))) + 1;
  const decimals = Math.min(10, Math.max(0, 10 - Math.max(1, whole)));
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: decimals }).format(clean);
}

function valueOf(statistic: Statistic, t: Totals): number {
  switch (statistic) {
    case 'sum':
      return t.sum;
    case 'average':
      return t.sum / t.numbers;
    case 'count':
      return t.count;
  }
}

const isMoreThanOneCell = (ranges: Range[]) =>
  ranges.some((r) => r.endRow > r.startRow || r.endCol > r.startCol) ||
  new Set(ranges.map((r) => `${r.startRow}:${r.startCol}`)).size > 1;

export function SelectionSummary() {
  const { view, selection, ranges } = useEditor();
  const { filtered } = useSheetFilter();
  const totals = useMemo(
    () =>
      summarize(view.cells, [...selection.prior, selection.last], view.formats, new Set(filtered)),
    [view.cells, view.formats, selection, filtered],
  );
  // As Excel: nothing for one cell, or for cells with nothing in them.
  const hasSummary = totals.count > 0 && isMoreThanOneCell(ranges);

  // In the first number's format. The counts are counts; with General or Text, a number is
  // shown as General shows it.
  const shownValue = (s: Statistic) => {
    const value = valueOf(s, totals);
    const { format } = totals;
    const plain =
      s === 'count' ||
      format === undefined ||
      format.kind === 'automatic' ||
      format.kind === 'text' ||
      isDateFormat(format);
    return plain ? formatNumber(value) : engineFormatNumber(value, format).text;
  };
  // Without numbers, only the count means anything.
  const visible = hasSummary ? SHOWN.filter((s) => totals.numbers > 0 || s === 'count') : [];
  if (visible.length === 0) return null;
  return (
    <div
      className="x-summary"
      role="group"
      aria-label="Selection statistics"
      // As the bar's buttons: clicking it leaves the keyboard in the cells.
      onPointerDown={(e) => e.preventDefault()}
    >
      {visible.map((s) => (
        <span key={s}>{`${NAMES[s]}: ${shownValue(s)}`}</span>
      ))}
    </div>
  );
}

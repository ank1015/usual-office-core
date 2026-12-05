// The selection's statistics on the status bar's right, as Excel shows them when more than one
// cell with something in it is selected: Average, Count and Sum by default. Clicking them opens
// "Customize Status Bar", which chooses the ones shown (Numerical Count, Minimum, Maximum too).

import {
  type CellView,
  formatNumber as engineFormatNumber,
  type NumberFormat,
  type Range,
} from '@usual-office/core/sheets';
import { useMemo, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { contains } from '../gridSelection.ts';
import { useSheetFilter } from '../filter/sheetFilter.ts';
import { Dropdown, MenuEntries, useDropdown } from '../ribbon/menu.tsx';
import type { CellFormats } from '../sheetData.ts';

export type Statistic = 'average' | 'count' | 'countNumbers' | 'min' | 'max' | 'sum';

const NAMES: Record<Statistic, string> = {
  average: 'Average',
  count: 'Count',
  countNumbers: 'Numerical Count',
  min: 'Min',
  max: 'Max',
  sum: 'Sum',
};

/** Their names in the Customize Status Bar menu. */
const MENU_NAMES: Record<Statistic, string> = {
  ...NAMES,
  min: 'Minimum',
  max: 'Maximum',
};

const ORDER: Statistic[] = ['average', 'count', 'countNumbers', 'min', 'max', 'sum'];

type Totals = {
  count: number;
  numbers: number;
  sum: number;
  min: number;
  max: number;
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
    min: Infinity,
    max: -Infinity,
    format: undefined,
  };
  for (const { row, col, value } of cells) {
    if (
      value.type === 'empty' ||
      hidden?.has(row) ||
      !ranges.some((range) => contains(range, row, col))
    )
      continue;
    totals.count++;
    if (value.type !== 'number') continue;
    if (totals.numbers === 0) totals.format = formats?.at(row, col)?.numberFormat;
    totals.numbers++;
    totals.sum += value.value;
    totals.min = Math.min(totals.min, value.value);
    totals.max = Math.max(totals.max, value.value);
  }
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
    case 'min':
      return t.min;
    case 'max':
      return t.max;
    case 'count':
      return t.count;
    case 'countNumbers':
      return t.numbers;
  }
}

const isMoreThanOneCell = (ranges: Range[]) =>
  ranges.some((r) => r.endRow > r.startRow || r.endCol > r.startCol) ||
  new Set(ranges.map((r) => `${r.startRow}:${r.startCol}`)).size > 1;

// The statistics shown, kept while the editor is open.
const DEFAULT_SHOWN: Statistic[] = ['average', 'count', 'sum'];

export function SelectionSummary() {
  const { view, selection, ranges } = useEditor();
  const { filtered } = useSheetFilter();
  const [shown, setShown] = useState<Statistic[]>(DEFAULT_SHOWN);
  const menu = useDropdown();
  const totals = useMemo(
    () =>
      summarize(view.cells, [...selection.prior, selection.last], view.formats, new Set(filtered)),
    [view.cells, view.formats, selection, filtered],
  );
  // As Excel: nothing for one cell, or for cells with nothing in them.
  if (totals.count === 0 || !isMoreThanOneCell(ranges)) return null;

  // In the first number's format. The counts are counts; with General or Text, a number is
  // shown as General shows it.
  const shownValue = (s: Statistic) => {
    const value = valueOf(s, totals);
    const { format } = totals;
    const plain =
      s === 'count' ||
      s === 'countNumbers' ||
      format === undefined ||
      format.kind === 'automatic' ||
      format.kind === 'text';
    return plain ? formatNumber(value) : engineFormatNumber(value, format).text;
  };
  // Without numbers, only the counts mean anything.
  const available = (s: Statistic) => totals.numbers > 0 || s === 'count' || s === 'countNumbers';
  const text = (s: Statistic) => `${NAMES[s]}: ${shownValue(s)}`;
  const visible = ORDER.filter((s) => shown.includes(s) && available(s));
  const label = visible.map(text).join('  ');

  return (
    <>
      <button
        type="button"
        className="x-status-button x-summary"
        aria-label={label === '' ? 'Customize Status Bar' : label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => menu.toggle(e.currentTarget)}
      >
        {visible.map((s) => (
          <span key={s}>{text(s)}</span>
        ))}
      </button>
      <Dropdown state={menu} label="Customize Status Bar">
        {() => (
          <MenuEntries
            entries={[
              { type: 'heading', label: 'Customize Status Bar' },
              ...ORDER.map((s) => ({
                label: MENU_NAMES[s],
                note: available(s) ? shownValue(s) : undefined,
                checked: shown.includes(s),
                keepOpen: true,
                run: () =>
                  setShown((now) => (now.includes(s) ? now.filter((x) => x !== s) : [...now, s])),
              })),
            ]}
          />
        )}
      </Dropdown>
    </>
  );
}

// The selection's statistics on the status bar's right, as Excel shows them when more than one
// cell with something in it is selected: Average, Count and Sum by default. Clicking them opens
// "Customize Status Bar", which chooses the ones shown (Numerical Count, Minimum, Maximum too).

import {
  type CellView,
  formatNumber as engineFormatNumber,
  type NumberFormat,
  type Range,
} from '@usual-office/core/sheets';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { isDateFormat } from '../filter/filterRules.ts';
import { contains, indexCells } from '../gridSelection.ts';
import { Icon } from '../ribbon/Icon.tsx';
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
    totals.min = Math.min(totals.min, value.value);
    totals.max = Math.max(totals.max, value.value);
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

const STATUS_PREFERENCES = 'usual-office:sheet-status-statistics';
const DEFAULT_SHOWN: Statistic[] = ['average', 'count', 'sum'];

function readShown(): Statistic[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STATUS_PREFERENCES) ?? 'null');
    if (Array.isArray(stored)) return ORDER.filter((stat) => stored.includes(stat));
  } catch {
    // Use the defaults if storage is unavailable.
  }
  return DEFAULT_SHOWN;
}

export function SelectionSummary() {
  const { view, selection, ranges } = useEditor();
  const { filtered } = useSheetFilter();
  const [shown, setShown] = useState(readShown);
  const anchor = useRef<HTMLButtonElement>(null);
  function toggle(stat: Statistic) {
    const next = shown.includes(stat) ? shown.filter((value) => value !== stat) : [...shown, stat];
    setShown(next);
    try {
      localStorage.setItem(STATUS_PREFERENCES, JSON.stringify(next));
    } catch {
      // The current session still has the chosen statistics.
    }
  }
  const menu = useDropdown();
  const { show } = menu;
  useEffect(() => {
    const button = anchor.current;
    const bar = button?.closest('.doc-status');
    if (!button || !bar) return;
    const openMenu = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('.doc-tabs, .x-menu')) return;
      event.preventDefault();
      show(button);
    };
    bar.addEventListener('contextmenu', openMenu);
    return () => bar.removeEventListener('contextmenu', openMenu);
  }, [show]);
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
      s === 'countNumbers' ||
      format === undefined ||
      format.kind === 'automatic' ||
      format.kind === 'text' ||
      isDateFormat(format);
    return plain ? formatNumber(value) : engineFormatNumber(value, format).text;
  };
  // Without numbers, only the counts mean anything.
  const available = (s: Statistic) =>
    hasSummary && (totals.numbers > 0 || s === 'count' || s === 'countNumbers');
  const text = (s: Statistic) => `${NAMES[s]}: ${shownValue(s)}`;
  const visible = ORDER.filter((s) => shown.includes(s) && available(s));
  const label = visible.map(text).join('  ');

  return (
    <>
      <div className="x-summary-controls">
        {label && (
          <button
            type="button"
            className="x-status-button x-summary"
            aria-label={label}
            aria-haspopup="menu"
            aria-expanded={menu.open}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              if (anchor.current) menu.toggle(anchor.current);
            }}
          >
            {visible.map((s) => (
              <span key={s}>{text(s)}</span>
            ))}
          </button>
        )}
        <button
          ref={anchor}
          type="button"
          className="x-bar-button"
          aria-label="Customize Status Bar"
          aria-haspopup="menu"
          aria-expanded={menu.open}
          onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => menu.toggle(e.currentTarget)}
        >
          <Icon icon="chevron-down" size={12} />
        </button>
      </div>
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
                run: () => toggle(s),
              })),
            ]}
          />
        )}
      </Dropdown>
    </>
  );
}

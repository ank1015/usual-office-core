// Charts in the editor (SLIDES-CHART-004, SLIDES-RIBBON-003): inserting one with PowerPoint's
// sample data in a sheet tab of the same workbook, and the link to that range, which the chart
// follows.
import type { Change } from '@usual-office/core/book';
import type { ChartLink, ChartSpec, ChartView, Op } from '@usual-office/core/slides';
import { useEffect } from 'react';

import { addSheet, renameDocument } from '../../workbook/tabOps.ts';
import { idMaker, run } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import type { SlidesView } from '../view.ts';

export type Cell = string | number | boolean | null;
export type Data = Cell[][];

export type ChartKind = {
  label: string;
  icon: string;
  spec: ChartSpec;
};

/** Chart ⌄'s kinds and subtypes, in PowerPoint's order. */
export const CHART_GROUPS: { name: string; kinds: ChartKind[] }[] = [
  {
    name: 'Column',
    kinds: [
      {
        label: 'Clustered Column',
        icon: 'insert:chart-clustered-column',
        spec: { kind: 'column', stacking: 'none' },
      },
      {
        label: 'Stacked Column',
        icon: 'insert:chart-stacked-column',
        spec: { kind: 'column', stacking: 'stacked' },
      },
      {
        label: '100% Stacked Column',
        icon: 'insert:chart-percent-column',
        spec: { kind: 'column', stacking: 'percent' },
      },
    ],
  },
  {
    name: 'Line',
    kinds: [
      {
        label: 'Line',
        icon: 'insert:chart-line',
        spec: { kind: 'line', stacking: 'none', markers: false },
      },
      {
        label: 'Stacked Line',
        icon: 'insert:chart-stacked-line',
        spec: { kind: 'line', stacking: 'stacked', markers: false },
      },
      {
        label: '100% Stacked Line',
        icon: 'insert:chart-percent-line',
        spec: { kind: 'line', stacking: 'percent', markers: false },
      },
      {
        label: 'Line with Markers',
        icon: 'insert:chart-line-markers',
        spec: { kind: 'line', stacking: 'none', markers: true },
      },
      {
        label: 'Stacked Line with Markers',
        icon: 'insert:chart-stacked-line-markers',
        spec: { kind: 'line', stacking: 'stacked', markers: true },
      },
      {
        label: '100% Stacked Line with Markers',
        icon: 'insert:chart-percent-line-markers',
        spec: { kind: 'line', stacking: 'percent', markers: true },
      },
    ],
  },
  {
    name: 'Pie',
    kinds: [
      { label: 'Pie', icon: 'insert:chart-pie', spec: { kind: 'pie' } },
      { label: 'Doughnut', icon: 'insert:chart-doughnut', spec: { kind: 'doughnut' } },
    ],
  },
  {
    name: 'Bar',
    kinds: [
      {
        label: 'Clustered Bar',
        icon: 'insert:chart-clustered-bar',
        spec: { kind: 'bar', stacking: 'none' },
      },
      {
        label: 'Stacked Bar',
        icon: 'insert:chart-stacked-bar',
        spec: { kind: 'bar', stacking: 'stacked' },
      },
      {
        label: '100% Stacked Bar',
        icon: 'insert:chart-percent-bar',
        spec: { kind: 'bar', stacking: 'percent' },
      },
    ],
  },
  {
    name: 'Area',
    kinds: [
      { label: 'Area', icon: 'insert:chart-area', spec: { kind: 'area', stacking: 'none' } },
      {
        label: 'Stacked Area',
        icon: 'insert:chart-stacked-area',
        spec: { kind: 'area', stacking: 'stacked' },
      },
      {
        label: '100% Stacked Area',
        icon: 'insert:chart-percent-area',
        spec: { kind: 'area', stacking: 'percent' },
      },
    ],
  },
  {
    name: 'X Y (Scatter)',
    kinds: [{ label: 'Scatter', icon: 'insert:chart-scatter', spec: { kind: 'scatter' } }],
  },
];

/** PowerPoint's sample data. */
export function sampleData(kind: string | undefined): Data {
  if (kind === 'scatter')
    return [
      ['X-Values', 'Y-Values'],
      [0.7, 2.7],
      [1.8, 3.2],
      [2.6, 0.8],
    ];
  if (kind === 'pie' || kind === 'doughnut')
    return [
      ['', 'Sales'],
      ['1st Qtr', 8.2],
      ['2nd Qtr', 3.2],
      ['3rd Qtr', 1.4],
      ['4th Qtr', 1.2],
    ];
  return [
    ['', 'Series 1', 'Series 2', 'Series 3'],
    ['Category 1', 4.3, 2.4, 2],
    ['Category 2', 2.5, 4.4, 2],
    ['Category 3', 3.5, 1.8, 3],
    ['Category 4', 4.5, 2.8, 5],
  ];
}

/** The column letters of a 0-based index: 0 is A. */
function columnName(n: number): string {
  let name = '';
  for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26))
    name = String.fromCharCode(65 + ((i - 1) % 26)) + name;
  return name;
}

/**
 * A sheet tab holding a new chart's data, as PowerPoint for the web makes a linked workbook:
 * "Chart Data", then "Chart Data 2", … Answers the link to its range.
 */
async function dataSheet(book: SlidesBook, data: Data): Promise<ChartLink | undefined> {
  const workbook = book.workbook;
  const taken = new Set(workbook.workbook.book.value.tabs.map((t) => t.name.toLowerCase()));
  let name = 'Chart Data';
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `Chart Data ${n}`;
  const tab = await addSheet(workbook);
  if (!tab.sheet) return undefined;
  // A workbook's first sheet tab brings the grids' first content: the log has it once accepted.
  await workbook.flush();
  if (!(await book.grids())) return undefined;
  await renameDocument(workbook, tab.id, name);
  const sheet = tab.sheet;
  const ops = data.flatMap((row, r) =>
    row.flatMap((value, col) =>
      value === null || value === ''
        ? []
        : [{ type: 'setCell' as const, sheet, row: r, col, input: String(value) }],
    ),
  );
  workbook.edit({ ...workbook.envelope(), parts: [{ kind: 'sheets', ops }] }, { undoable: false });
  const width = Math.max(...data.map((row) => row.length));
  return { tab: tab.id, range: `A1:${columnName(width - 1)}${data.length}` };
}

/**
 * Insert › Chart: adds a chart of a kind in the middle of the shown slide, selected, its sample
 * data in a new sheet tab it is linked to (SLIDES-CHART-004).
 */
export async function insertChart(
  book: SlidesBook,
  view: SlidesView,
  spec: ChartSpec,
): Promise<void> {
  const { slide } = view.state;
  if (!slide) return;
  const id = idMaker(book).object(slide);
  const data = sampleData(spec.kind);
  const op = { type: 'addShape', id, on: slide, kind: 'chart', chart: spec, data } as unknown as Op;
  if (!run(book, [op])) return;
  view.set({ objects: [id], drawing: undefined, focus: 'slide' });
  try {
    const link = await dataSheet(book, data);
    if (link) book.follow([{ type: 'updateChart', shape: id, set: { link } }]);
  } catch {
    // The chart keeps its own data.
  }
}

export function chartOf(book: SlidesBook, id: string): ChartView | null {
  try {
    return book.deck.chart(id);
  } catch {
    return null;
  }
}

/** A sheet tab of the workbook, by its book tab, with its grids sheet. */
export function sheetTabs(book: SlidesBook): { tab: string; sheet: string; name: string }[] {
  return book.workbook.workbook.book.value.tabs.flatMap((t) =>
    t.kind === 'sheet' && t.part ? [{ tab: t.id, sheet: t.part, name: t.name }] : [],
  );
}

/** A linked range's values, as chart data; undefined when it cannot be read yet. */
export async function readLink(
  book: SlidesBook,
  link: { tab: string; range: string },
): Promise<Data | undefined> {
  const sheet = sheetTabs(book).find((t) => t.tab === link.tab)?.sheet;
  if (!sheet) return undefined;
  const grids = await book.grids();
  if (!grids) return undefined;
  try {
    const read = grids.readRange(sheet, link.range.replace(/^.*!/, ''));
    return read.rows.map((row) =>
      row.map((c) =>
        c.value.type === 'number'
          ? c.value.value
          : c.value.type === 'empty'
            ? null
            : c.value.type === 'bool'
              ? c.value.value
              : c.display,
      ),
    );
  } catch {
    return undefined;
  }
}

function same(a: Data, b: readonly (readonly unknown[])[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, r) => {
    const other = b[r] ?? [];
    const width = Math.max(row.length, other.length);
    for (let c = 0; c < width; c++) {
      const x = row[c] ?? null;
      const y = (other[c] as Cell | undefined) ?? null;
      if (x === y) continue;
      if (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) < 1e-9) continue;
      if (String(x ?? '') === String(y ?? '')) continue;
      return false;
    }
    return true;
  });
}

/** Every linked chart in the deck follows its range: when the values differ, its data is set
 * without an undo step of its own. */
export async function followLinks(book: SlidesBook): Promise<void> {
  const charts: string[] = [];
  for (const s of book.deck.summary().slides)
    for (const o of book.deck.slide(s.id).shapes) if (o.kind === 'chart') charts.push(o.id);
  for (const id of charts) {
    const chart = chartOf(book, id);
    if (!chart?.link) continue;
    const data = await readLink(book, chart.link);
    if (!data?.length) continue;
    const now = chartOf(book, id);
    if (!now?.link || same(data, now.data)) continue;
    try {
      book.follow([{ type: 'setChartData', shape: id, data: data as never }]);
    } catch {
      // Data a chart cannot take (no series): left as it was.
    }
  }
}

/** Keeps linked charts following their ranges while the editor is open. */
export function useChartLinks(book: SlidesBook): void {
  useEffect(() => {
    let pending = false;
    const check = () => {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        void followLinks(book);
      });
    };
    check();
    // The workbook's changes, here or by others, other than this deck's own.
    const stop = book.workbook.on('change', ({ change }) => {
      if (!onlyDeck(change, book.tab)) check();
    });
    return () => stop();
  }, [book]);
}

/** Whether a change is of this deck alone: no sheet it links to changed. */
export function onlyDeck(change: Change, tab: string): boolean {
  return change.parts.every((p) => p.kind === 'slides' && p.tab === tab);
}

// The open sheet's charts with their data and the number formats of their data, read once per
// change of the workbook: every pane of the grid and the chart editor share the reading.

import type {
  Chart,
  ChartData,
  DataRange,
  InsertChartData,
  NumberFormat,
  SheetInfo,
  Sheets,
} from '@usual-office/core/sheets';

import { useMemo } from 'react';

import {
  chartsEpoch,
  rangesTouchedSince,
  type SheetView,
  useEditor,
  workbookEpoch,
} from '../editor.tsx';
import type { ChartFormats } from './ChartSvg.tsx';

export type ChartView = {
  chart: Chart;
  data: ChartData | { error: string };
  formats: ChartFormats;
  insert?: InsertChartData;
};

type FormatContext = {
  sheets: SheetInfo[];
  openSheet: string;
  view: SheetView;
};

/** The number format of a range's first value (after its header). */
function formatOf(
  workbook: Sheets,
  data: DataRange | undefined,
  header: boolean,
  context?: FormatContext,
): NumberFormat | undefined {
  if (data === undefined) return;
  const { range } = data;
  const vertical = range.startCol === range.endCol && range.startRow !== range.endRow;
  const skip = header ? 1 : 0;
  const row = vertical ? Math.min(range.startRow + skip, range.endRow) : range.startRow;
  const col = vertical ? range.startCol : Math.min(range.startCol + skip, range.endCol);
  // The range's sheet may be gone, or smaller than the range: that data is empty.
  if (context && data.sheet === context.openSheet) {
    const { rowCount, columnCount } = context.view.layout;
    if (row >= rowCount || col >= columnCount) return;
    return context.view.formats.at(row, col)?.numberFormat;
  }
  const sheets = context ? context.sheets : workbook.sheets();
  if (!sheets.some((s) => s.id === data.sheet)) return;
  const { rowCount, columnCount } = workbook.layout(data.sheet);
  if (row >= rowCount || col >= columnCount) return;
  return workbook.format(data.sheet, row, col).numberFormat;
}

const EMPTY_CHARTS: ChartView[] = [];
// Shared by every editor on the page: kept by workbook and versions, read again for another.
let listCache:
  | {
      workbook: Sheets;
      sheet: string;
      chartsVersion: number;
      epoch: number;
      list: Chart[];
      targets: { sheet: string; range: DataRange['range'] }[];
    }
  | undefined;
// Shared by every editor on the page, as `listCache` is.
let viewsCache:
  | {
      workbook: Sheets;
      sheet: string;
      chartsVersion: number;
      cellsVersion: number;
      formatsVersion: number;
      sheetsVersion: number;
      visibilityVersion: number;
      epoch: number;
      views: ChartView[];
    }
  | undefined;

function chartTargets(list: readonly Chart[]): { sheet: string; range: DataRange['range'] }[] {
  const targets: { sheet: string; range: DataRange['range'] }[] = [];
  for (const chart of list) {
    if (chart.spec.labels) {
      targets.push({ sheet: chart.spec.labels.sheet, range: chart.spec.labels.range });
    }
    for (const s of chart.spec.series) {
      targets.push({ sheet: s.range.sheet, range: s.range.range });
    }
  }
  return targets;
}

/** `_version` is only for memoizing: the same workbook reads differently after a change. */
export function readCharts(
  workbook: Sheets,
  sheet: string,
  _version = 0,
  charts?: Chart[],
  context?: FormatContext,
): ChartView[] {
  const list = charts ?? workbook.charts(sheet);
  if (list.length === 0) return EMPTY_CHARTS;
  return list.map((chart) => {
    const expanded = [
      'bubble',
      'histogram',
      'pareto',
      'boxAndWhisker',
      'treemap',
      'sunburst',
      'waterfall',
      'radar',
      'funnel',
    ].includes(chart.spec.kind);
    let insert: InsertChartData | undefined;
    let data: ChartView['data'];
    try {
      data = workbook.chartData(sheet, chart.id);
      if (expanded) insert = workbook.insertChartData(sheet, chart.id);
    } catch (e) {
      data = { error: e instanceof Error ? e.message : String(e) };
    }
    const header = chart.spec.header ?? false;
    return {
      chart,
      data,
      ...(insert ? { insert } : {}),
      formats: {
        series: chart.spec.series.map((s) => formatOf(workbook, s.range, header, context)),
        labels: formatOf(workbook, chart.spec.labels, header, context),
      },
    };
  });
}

function cachedCharts(
  workbook: Sheets,
  sheet: string,
  sheets: SheetInfo[],
  view: SheetView,
  chartsVersion: number,
  cellsVersion: number,
  formatsVersion: number,
  sheetsVersion: number,
  visibilityVersion: number,
): ChartView[] {
  const epoch = workbookEpoch(workbook);
  const cEpoch = chartsEpoch(workbook);
  if (
    !listCache ||
    listCache.workbook !== workbook ||
    listCache.sheet !== sheet ||
    listCache.chartsVersion !== chartsVersion ||
    listCache.epoch !== cEpoch
  ) {
    const list = workbook.charts(sheet);
    listCache = {
      workbook,
      sheet,
      chartsVersion,
      epoch: cEpoch,
      list,
      targets: chartTargets(list),
    };
  }
  if (listCache.list.length === 0) {
    viewsCache = {
      workbook,
      sheet,
      chartsVersion,
      cellsVersion,
      formatsVersion,
      sheetsVersion,
      visibilityVersion,
      epoch,
      views: EMPTY_CHARTS,
    };
    return EMPTY_CHARTS;
  }
  if (
    viewsCache &&
    viewsCache.workbook === workbook &&
    viewsCache.sheet === sheet &&
    viewsCache.chartsVersion === chartsVersion &&
    viewsCache.sheetsVersion === sheetsVersion &&
    viewsCache.visibilityVersion === visibilityVersion
  ) {
    if (
      (viewsCache.cellsVersion === cellsVersion && viewsCache.formatsVersion === formatsVersion) ||
      !rangesTouchedSince(
        workbook,
        sheet,
        viewsCache.epoch,
        epoch,
        viewsCache.cellsVersion,
        cellsVersion,
        listCache.targets,
      )
    ) {
      viewsCache.cellsVersion = cellsVersion;
      viewsCache.formatsVersion = formatsVersion;
      viewsCache.epoch = epoch;
      return viewsCache.views;
    }
  }
  const views = readCharts(workbook, sheet, chartsVersion, listCache.list, {
    sheets,
    openSheet: sheet,
    view,
  });
  viewsCache = {
    workbook,
    sheet,
    chartsVersion,
    cellsVersion,
    formatsVersion,
    sheetsVersion,
    visibilityVersion,
    epoch,
    views,
  };
  return views;
}

export function useCharts(): ChartView[] {
  const { workbook, sheet, sheets, view, parts } = useEditor();
  const chartsVersion = parts.charts;
  const cellsVersion = parts.cells;
  const formatsVersion = parts.formats;
  const sheetsVersion = parts.sheets;
  const visibilityVersion = parts.layout + parts.filter;
  return useMemo(
    () =>
      cachedCharts(
        workbook,
        sheet,
        sheets,
        view,
        chartsVersion,
        cellsVersion,
        formatsVersion,
        sheetsVersion,
        visibilityVersion,
      ),
    [
      workbook,
      sheet,
      sheets,
      view,
      chartsVersion,
      cellsVersion,
      formatsVersion,
      sheetsVersion,
      visibilityVersion,
    ],
  );
}

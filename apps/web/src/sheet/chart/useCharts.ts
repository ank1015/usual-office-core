// The open sheet's charts with their data and the number formats of their data, read once per
// change of the workbook: every pane of the grid and the chart editor share the reading.

import type {
  Chart,
  ChartData,
  DataRange,
  InsertChartData,
  NumberFormat,
  Workbook,
} from '@usual-office/core/sheets';

import { useMemo } from 'react';

import { useEditor } from '../editor.tsx';
import type { ChartFormats } from './ChartSvg.tsx';

export type ChartView = {
  chart: Chart;
  data: ChartData | { error: string };
  formats: ChartFormats;
  insert?: InsertChartData;
};

/** The number format of a range's first value (after its header). */
function formatOf(
  workbook: Workbook,
  data: DataRange | undefined,
  header: boolean,
): NumberFormat | undefined {
  if (data === undefined) return;
  const { range } = data;
  const vertical = range.startCol === range.endCol && range.startRow !== range.endRow;
  const skip = header ? 1 : 0;
  const row = vertical ? Math.min(range.startRow + skip, range.endRow) : range.startRow;
  const col = vertical ? range.startCol : Math.min(range.startCol + skip, range.endCol);
  // The range's sheet may be gone, or smaller than the range: that data is empty.
  if (!workbook.sheets().some((s) => s.id === data.sheet)) return;
  const { rowCount, columnCount } = workbook.layout(data.sheet);
  if (row >= rowCount || col >= columnCount) return;
  return workbook.format(data.sheet, row, col).numberFormat;
}

/** `_version` is only for memoizing: the same workbook reads differently after a change. */
export function readCharts(workbook: Workbook, sheet: string, _version = 0): ChartView[] {
  return workbook.charts(sheet).map((chart) => {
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
        series: chart.spec.series.map((s) => formatOf(workbook, s.range, header)),
        labels: formatOf(workbook, chart.spec.labels, header),
      },
    };
  });
}

export function useCharts(): ChartView[] {
  const { workbook, sheet, version } = useEditor();
  // `version` says when the same workbook has changed.
  return useMemo(() => readCharts(workbook, sheet, version), [workbook, sheet, version]);
}

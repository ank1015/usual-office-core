// Insert chart: a chart of the selected data, as Sheets guesses it, placed beside the data, then
// selected (with the chart editor open, from the grid's menu).

import type { ChartPreset, ChartSpec } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { editChart, revealChart, selectChart } from './chartStore.ts';
import { dataRange, newChartSpec, type SheetCells } from './data.ts';

/** Sheets' size for a new chart. */
export const NEW_CHART = { width: 600, height: 371 };
/** Excel's: 5 in × 3 in. */
export const EXCEL_CHART = { width: 480, height: 288 };

export function sheetCells(editor: Editor): SheetCells {
  const { sheet, view } = editor;
  return {
    sheet,
    cells: view.cells,
    rowCount: view.layout.rowCount,
    columnCount: view.layout.columnCount,
    numberFormat: (row, col) => view.formats.at(row, col)?.numberFormat,
  };
}

/** Apply gallery defaults for the new type while retaining the chart's data and formatting. */
export function withChartPreset(base: ChartSpec, preset: ChartPreset): ChartSpec {
  return {
    ...base,
    kind: preset.kind,
    stacking: preset.stacking,
    insertOptions: {
      ...preset.options,
      ...(base.insertOptions?.dataTable ? { dataTable: true } : {}),
      ...(base.insertOptions?.overlayTitle ? { overlayTitle: true } : {}),
    },
    series: base.series.map((series, i) => {
      const next = { ...series };
      delete next.kind;
      delete next.rightAxis;
      const kind = preset.seriesKinds[i];
      if (kind) next.kind = kind;
      if (preset.secondaryAxis && i > 0) next.rightAxis = true;
      return next;
    }),
  };
}
/**
 * Inserts a chart of the selected data. From the grid's menu it opens the chart editor, as
 * Sheets does; from Insert's chart gallery (`excel`) it is only selected, at Excel's size, as
 * Excel does.
 */
export function insertChart(editor: Editor, preset?: ChartPreset, { excel = false } = {}) {
  const data = sheetCells(editor);
  const range = dataRange(editor.selection.last, data);
  let base: ChartSpec =
    range === undefined
      ? { kind: 'column', series: [] }
      : newChartSpec(range, data, preset?.kind === 'histogram');
  base = { ...base, title: 'Chart Title', legend: preset?.kind === 'waterfall' ? 'top' : 'bottom' };
  const spec = preset ? withChartPreset(base, preset) : base;
  const at = range ?? editor.selection.last;
  const id = crypto.randomUUID();
  const size = excel ? EXCEL_CHART : NEW_CHART;
  const anchor = editor.chartPlacement.current?.(at, size, excel) ?? {
    row: at.startRow,
    col: Math.min(at.endCol + 1, data.columnCount - 1),
    dx: 16,
    dy: 0,
  };
  const applied = editor.apply({
    type: 'addChart',
    sheet: editor.sheet,
    id,
    spec,
    anchor,
    ...size,
  });
  if (!applied) return;
  revealChart(editor, id);
  if (excel) selectChart(editor, id);
  else editChart(editor, id);
}

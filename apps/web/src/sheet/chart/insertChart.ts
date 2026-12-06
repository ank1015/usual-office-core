// Insert chart: a chart of the selected data, as Sheets guesses it, placed beside the data, then
// selected (with the chart editor open, from the grid's menu).

import type { ChartPreset, ChartSpec } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { editChart, revealChart, selectChart } from './chartStore.ts';
import { cutOf, dataRange, newChartSpec, recut, type SheetCells } from './data.ts';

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
    range === undefined ? { kind: 'column', series: [] } : newChartSpec(range, data);
  // Histogram observations are numeric values from the selection, including a numeric line
  // that chart inference might otherwise reserve for the category axis.
  if (range !== undefined && preset?.kind === 'histogram' && base.labels !== undefined) {
    base = recut(base, { sheet: data.sheet, range }, { ...cutOf(base), labels: false });
  }
  base = { ...base, title: 'Chart Title', legend: preset?.kind === 'waterfall' ? 'top' : 'bottom' };
  const spec = preset ? withChartPreset(base, preset) : base;
  const at = range ?? editor.selection.last;
  const id = crypto.randomUUID();
  // Beside the data's top right, but not in frozen rows or columns: a chart there would stay
  // put over the scrolling cells.
  const { frozenRows, frozenColumns } = editor.view.layout;
  const row = Math.min(Math.max(at.startRow, frozenRows), data.rowCount - 1);
  const col = Math.min(Math.max(at.endCol + 1, frozenColumns), data.columnCount - 1);
  const usedOffsets = new Set(
    editor.workbook
      .charts(editor.sheet)
      .filter((chart) => chart.anchor.row === row && chart.anchor.col === col)
      .map((chart) => chart.anchor.dy),
  );
  let offset = 0;
  while (usedOffsets.has(offset)) offset += 18;
  const applied = editor.apply({
    type: 'addChart',
    sheet: editor.sheet,
    id,
    spec,
    anchor: { row, col, dx: 16 + offset, dy: offset },
    ...(excel ? EXCEL_CHART : NEW_CHART),
  });
  if (!applied) return;
  revealChart(id);
  if (excel) selectChart(id);
  else editChart(id);
}

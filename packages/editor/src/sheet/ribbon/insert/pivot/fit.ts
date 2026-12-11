// A report's columns are the sheet's columns: its cells sit in them as any cells do. As Excel
// autofits a PivotTable's columns when it is updated, a change to it widens the sheet's columns
// its report would not fit in, in the same step as the change.

import {
  formatNumber,
  type Op,
  type PivotData,
  type PivotTable,
  type SheetLayout,
  type Value,
  Sheets,
} from '@usual-office/core/sheets';

import { display } from '../../../clipboard.ts';
import { DEFAULT_COLUMN_WIDTH } from '../../../gridGeometry.ts';
import { columnAt } from '../../../sheetData.ts';
import { layoutReport, type ReportLayout } from './layout.ts';

const PERCENT = { kind: 'percent', pattern: '0.00%' } as const;
/** Excel's cell font, for fitting the report's columns to their text. */
const FONT = '14.67px Calibri, Carlito, "Helvetica Neue", Arial, sans-serif';
/** A cell's padding and a ⌄ button, beside its text. */
const PADDING = 8;
const MENU_WIDTH = 18;
const GROUP_BUTTON_WIDTH = 20;
/** Excel's widest column. */
const MOST_WIDTH = 1789;

// Shared by every editor on the page: a canvas to measure text with.
let measurer: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string, bold: boolean) {
  measurer ??= document.createElement('canvas').getContext('2d');
  if (measurer === null) return text.length * 7;
  measurer.font = bold ? `bold ${FONT}` : FONT;
  return measurer.measureText(text).width;
}

/** A measure's numbers as the report shows them. */
export function pivotNumber(pivot: PivotTable) {
  return (n: number | null | undefined, measure: number) => {
    if (n == null) return '';
    const showAs = pivot.measures[measure]?.showAs ?? 'normal';
    return formatNumber(n, showAs.startsWith('percent') ? PERCENT : undefined).text.trim();
  };
}

export function reportLayout(
  pivot: PivotTable,
  data: PivotData,
  label?: (value: Value, field: number) => string,
  collapsed?: (path: Value[]) => boolean,
): ReportLayout {
  return layoutReport(pivot, data, display, pivotNumber(pivot), label, collapsed);
}

/** The width each of the report's columns needs for what it shows. */
export function fittedWidths(layout: Extract<ReportLayout, { placeholder: false }>): number[] {
  return Array.from({ length: layout.columns }, (_, c) =>
    Math.ceil(
      Math.max(
        0,
        ...layout.rows.map((row) => {
          const cell = row[c];
          if (cell === undefined || cell.text === '') return 0;
          return (
            textWidth(cell.text, cell.strong === true) +
            PADDING +
            (cell.depth ?? 0) * 10 +
            (cell.group ? GROUP_BUTTON_WIDTH : 0) +
            (cell.menu === undefined ? 0 : MENU_WIDTH)
          );
        }),
      ),
    ),
  );
}

/** The columns from `col` on narrower than `widths` asks, widened to it. */
export function widenOps(sheet: string, layout: SheetLayout, col: number, widths: number[]): Op[] {
  return widths.flatMap((needed, i): Op[] => {
    const at = col + i;
    if (at >= layout.columnCount) return [];
    const width = Math.min(MOST_WIDTH, needed);
    const column = columnAt(layout, at);
    // A hidden column stays hidden.
    if (column?.hidden === true || width <= (column?.width ?? DEFAULT_COLUMN_WIDTH)) return [];
    return [{ type: 'setColumnWidth', sheet, start: at, end: at, width }];
  });
}

/**
 * The change to a PivotTable, and the widening of the sheet's columns its report then needs:
 * worked out on a copy of the workbook, so that both are one change.
 */
export function pivotOps(workbook: Sheets, sheet: string, pivot: PivotTable): Op[] {
  const change: Op = { type: 'setPivotTable', sheet, pivot };
  let after: ReportLayout;
  let layout: SheetLayout;
  try {
    using copy = Sheets.fromCheckpointPacked(workbook.checkpointPacked(), {
      assets: workbook.assetStore,
    });
    copy.apply(change);
    after = reportLayout(pivot, copy.pivotData(sheet, pivot.id));
    layout = copy.layout(sheet);
  } catch {
    // The change itself is refused, or its report cannot be made: applied, it says why.
    return [change];
  }
  if (after.placeholder) return [change];
  return [change, ...widenOps(sheet, layout, pivot.anchor.col, fittedWidths(after))];
}

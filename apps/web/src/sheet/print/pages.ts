import type {
  CellView,
  PageSetup,
  PrintPage as Plan,
  Range,
  SheetLayout,
  Workbook,
} from '@usual-office/core/sheets';
// What is printed, cut into pages: the cells to print, at what scale, which rows and columns
// fall on each page. Sizes are CSS pixels (96 to the inch), as the grid's.

import { DEFAULT_COLUMN_WIDTH, DEFAULT_ROW_HEIGHT } from '../gridGeometry.ts';
import { contains } from '../gridSelection.ts';
import {
  CellBorders,
  CellFormats,
  columnAt,
  rowAt,
  SHEET_COLUMNS,
  SHEET_ROWS,
} from '../sheetData.ts';

export type PrintSettings = {
  what: 'sheet' | 'workbook' | 'selection';
  paper: keyof typeof PAPERS;
  orientation: 'portrait' | 'landscape';
  scale: 'normal' | 'width' | 'page';
  margins: keyof typeof MARGINS;
  gridlines: boolean;
  repeatFrozenRows: boolean;
};

export const DEFAULT_SETTINGS: PrintSettings = {
  what: 'sheet',
  paper: 'letter',
  orientation: 'portrait',
  scale: 'normal',
  margins: 'normal',
  gridlines: true,
  repeatFrozenRows: true,
};

/** Paper sizes in inches, portrait. */
export const PAPERS = {
  letter: { label: 'Letter (8.5" x 11")', width: 8.5, height: 11 },
  a4: { label: 'A4 (8.3" x 11.7")', width: 8.27, height: 11.69 },
  legal: { label: 'Legal (8.5" x 14")', width: 8.5, height: 14 },
} as const;

/** Margins in inches, as Sheets has them. */
export const MARGINS = {
  normal: { label: 'Normal', top: 0.75, bottom: 0.75, left: 0.7, right: 0.7 },
  narrow: { label: 'Narrow', top: 0.25, bottom: 0.25, left: 0.25, right: 0.25 },
  wide: { label: 'Wide', top: 1, bottom: 1, left: 1, right: 1 },
} as const;

export const DPI = 96;

/** A sheet as it is printed. */
export type SheetData = {
  name: string;
  layout: SheetLayout;
  cells: Map<string, CellView>;
  formats: CellFormats;
  borders: CellBorders;
  merges: Range[];
  /** The rows the sheet's filter hides: not printed, as the rows hidden by hand. */
  filtered: Set<number>;
};

export type Page = {
  sheet: SheetData;
  /** The rows on the page, in order: the repeated frozen rows first, if any. */
  rows: number[];
  cols: number[];
  scale: number;
};

export const placeKey = (row: number, col: number) => `${row}:${col}`;

export function readSheet(workbook: Workbook, id: string, name: string): SheetData {
  return {
    name,
    layout: workbook.layout(id),
    cells: new Map(workbook.cells(id).map((c) => [placeKey(c.row, c.col), c])),
    formats: new CellFormats(workbook.formatRegions(id)),
    borders: new CellBorders(workbook.borderRegions(id)),
    merges: workbook.merges(id),
    filtered: new Set(workbook.filteredRows(id)),
  };
}

export function rowHeight(layout: SheetLayout, row: number) {
  return rowAt(layout, row)?.height ?? DEFAULT_ROW_HEIGHT;
}

export function columnWidth(layout: SheetLayout, col: number) {
  return columnAt(layout, col)?.width ?? DEFAULT_COLUMN_WIDTH;
}

/**
 * From A1 to the last cell with something to print: an input, a fill, a border or a merge. A
 * fill or border on whole columns (rows) is on all of them, so it does not take the used range
 * to the sheet's last row (column), as in Excel.
 */
export function usedRange(sheet: SheetData): Range | undefined {
  let endRow = -1;
  let endCol = -1;
  const take = (row: number, col: number) => {
    endRow = Math.max(endRow, row);
    endCol = Math.max(endCol, col);
  };
  /** A rectangle's last cell; `lines` says its last row (column) is a line under (right of) it. */
  const takeEnd = (range: Range, lines?: 'rows' | 'cols') => {
    const wholeColumns = range.endRow >= SHEET_ROWS - 1;
    const wholeRows = range.endCol >= SHEET_COLUMNS - 1;
    if (wholeColumns && wholeRows) return;
    const lastRow = lines === 'rows' ? Math.max(0, range.endRow - 1) : range.endRow;
    const lastCol = lines === 'cols' ? Math.max(0, range.endCol - 1) : range.endCol;
    take(wholeColumns ? 0 : lastRow, wholeRows ? 0 : lastCol);
  };
  for (const cell of sheet.cells.values()) {
    // A spilled value has no input, but prints.
    if (cell.input !== '' || cell.value.type !== 'empty') take(cell.row, cell.col);
  }
  for (const { range, format } of sheet.formats.regions) {
    if (format.fillColor !== undefined) takeEnd(range);
  }
  // An edge is a cell's top (or left): the line under the last row is that row's.
  for (const { range } of sheet.borders.horizontal) takeEnd(range, 'rows');
  for (const { range } of sheet.borders.vertical) takeEnd(range, 'cols');
  for (const m of sheet.merges) take(m.endRow, m.endCol);
  if (endRow < 0) return;
  const { rowCount, columnCount } = sheet.layout;
  return {
    startRow: 0,
    startCol: 0,
    endRow: Math.min(endRow, rowCount - 1),
    endCol: Math.min(endCol, columnCount - 1),
  };
}

/** Cuts sizes into runs that each fit in `room`; one too large for it is a run of its own. */
function cut(items: number[], sizeOf: (item: number) => number, room: number): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  let used = 0;
  for (const item of items) {
    const size = sizeOf(item);
    if (run.length > 0 && used + size > room) {
      runs.push(run);
      run = [];
      used = 0;
    }
    run.push(item);
    used += size;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** The size of the printable part of the paper, in pixels. */
export function contentSize(settings: PrintSettings) {
  const paper = PAPERS[settings.paper];
  const margins = MARGINS[settings.margins];
  const landscape = settings.orientation === 'landscape';
  const width = landscape ? paper.height : paper.width;
  const height = landscape ? paper.width : paper.height;
  return {
    paperWidth: width * DPI,
    paperHeight: height * DPI,
    width: (width - margins.left - margins.right) * DPI,
    height: (height - margins.top - margins.bottom) * DPI,
  };
}

/**
 * The pages of a sheet's range: down, then over, as Sheets orders them. An area of whole columns
 * (rows) is printed only as far as the used range goes.
 */
export function paginate(sheet: SheetData, printArea: Range, settings: PrintSettings): Page[] {
  const { layout } = sheet;
  const used = usedRange(sheet);
  const area = {
    ...printArea,
    endRow:
      printArea.endRow >= SHEET_ROWS - 1
        ? Math.min(printArea.endRow, used?.endRow ?? -1)
        : printArea.endRow,
    endCol:
      printArea.endCol >= SHEET_COLUMNS - 1
        ? Math.min(printArea.endCol, used?.endCol ?? -1)
        : printArea.endCol,
  };
  const rows: number[] = [];
  for (let r = area.startRow; r <= area.endRow; r++)
    if (rowAt(layout, r)?.hidden !== true && !sheet.filtered.has(r)) rows.push(r);
  const cols: number[] = [];
  for (let c = area.startCol; c <= area.endCol; c++)
    if (columnAt(layout, c)?.hidden !== true) cols.push(c);
  if (rows.length === 0 || cols.length === 0) return [];

  const height = (r: number) => rowHeight(layout, r);
  const width = (c: number) => columnWidth(layout, c);
  const totalHeight = rows.reduce((sum, r) => sum + height(r), 0);
  const totalWidth = cols.reduce((sum, c) => sum + width(c), 0);
  const room = contentSize(settings);
  const fit =
    settings.scale === 'width'
      ? room.width / totalWidth
      : settings.scale === 'page'
        ? Math.min(room.width / totalWidth, room.height / totalHeight)
        : 1;
  const scale = Math.min(1, fit);

  const frozen =
    settings.repeatFrozenRows && layout.frozenRows > 0
      ? rows.filter((r) => r < layout.frozenRows)
      : [];
  const frozenHeight = frozen.reduce((sum, r) => sum + height(r), 0);
  const roomHeight = room.height / scale;
  // The frozen rows repeat on each page after the first, when they leave room for others.
  const repeat = frozen.length > 0 && frozenHeight < roomHeight / 2;
  const rest = repeat ? rows.filter((r) => r >= layout.frozenRows) : rows;
  let rowRuns: number[][];
  if (repeat) {
    const first = cut(rest, height, roomHeight - frozenHeight);
    rowRuns = first.length === 0 ? [frozen] : first.map((run) => [...frozen, ...run]);
  } else {
    rowRuns = cut(rest, height, roomHeight);
  }
  const colRuns = cut(cols, width, room.width / scale);
  return colRuns.flatMap((pageCols) =>
    rowRuns.map((pageRows) => ({ sheet, rows: pageRows, cols: pageCols, scale })),
  );
}

/** The merge a cell is in, if any. */
export function mergeAt(sheet: SheetData, row: number, col: number) {
  return sheet.merges.find((m) => contains(m, row, col));
}

export /** The margins in inches, as the engine has Excel's. */
function marginInches(margins: PageSetup['margins']) {
  if (margins === 'wide') return { top: 1, bottom: 1, left: 1, right: 1 };
  if (margins === 'narrow') return { top: 0.75, bottom: 0.75, left: 0.25, right: 0.25 };
  if (margins === 'normal') return { top: 0.75, bottom: 0.75, left: 0.7, right: 0.7 };
  return margins.custom;
}

export function sideMargins(margins: PageSetup['margins']): [number, number] {
  const { left, right } = marginInches(margins);
  return [left, right];
}

/** A planned page with its cells, its side margins and its CSS page name. */
export type PlannedPage = {
  plan: Plan;
  page: Page;
  sides: [number, number];
  pageName: string;
};

/** The engine's planned pages with the cells each draws, a sheet read once (`names` names it). */
export function plannedPages(
  workbook: Workbook,
  planned: readonly Plan[],
  names: (sheet: string) => string,
): PlannedPage[] {
  const bySheet = new Map<string, Page['sheet']>();
  return planned.map((plan) => {
    let data = bySheet.get(plan.sheet);
    if (!data) {
      data = readSheet(workbook, plan.sheet, names(plan.sheet));
      bySheet.set(plan.sheet, data);
    }
    const page: Page = { sheet: data, rows: plan.rows, cols: plan.columns, scale: plan.scale };
    return {
      plan,
      page,
      sides: sideMargins(plan.setup.margins),
      pageName: `paper${Math.round(plan.paperWidth)}x${Math.round(plan.paperHeight)}`,
    };
  });
}

/** The CSS page rules the pages' names need. */
export function paperRules(pages: readonly PlannedPage[]): string {
  const rules = new Map(
    pages.map(({ pageName, plan }) => [
      pageName,
      `@page ${pageName} { size: ${plan.paperWidth / 96}in ${plan.paperHeight / 96}in; margin: 0; }`,
    ]),
  );
  return [...rules.values()].join('\n');
}

// What a person does to tables from the editor: Convert to table, toggling checkboxes, and
// the table growing as it is typed next to. Every change goes through `editor.apply`.

import {
  type CellRef,
  type CellView,
  type FormatRegion,
  type Op,
  type Range,
  type TableStyle,
  type TableView,
  toA1,
  translateFormula,
  type Sheets,
} from '@usual-office/core/sheets';
import { useMemo } from 'react';

import { cellKey, type Editor, rangesTouchedSince, useEditor, workbookEpoch } from '../editor.tsx';
import { indexCells } from '../gridSelection.ts';
import { clipWholeToUsed } from '../sheetData.ts';
import type { Shortcut } from '../shortcuts.ts';
import {
  contains,
  columnData,
  convertOps,
  dataStart,
  freeTableName,
  overlaps,
  tableAt,
  withGrowth,
} from './tableModel.ts';
import { anchorOf, openTablePopup } from './tableStore.ts';
import { surfaceOf } from '../scope.ts';

const EMPTY_TABLES: TableView[] = [];
// Shared by every editor on the page: kept by workbook and versions, read again for another.
let tablesCache:
  | {
      workbook: Sheets;
      sheet: string;
      tablesVersion: number;
      cellsVersion: number;
      epoch: number;
      value: TableView[];
      watchedRanges: { sheet: string; range: Range }[];
    }
  | undefined;

function tableHeaderTotalRanges(sheet: string, tables: readonly TableView[]) {
  const ranges: { sheet: string; range: Range }[] = [];
  for (const table of tables) {
    if (table.hasHeader) {
      ranges.push({
        sheet,
        range: {
          startRow: table.range.startRow,
          endRow: table.range.startRow,
          startCol: table.range.startCol,
          endCol: table.range.endCol,
        },
      });
    }
    if (table.style.totalRow) {
      ranges.push({
        sheet,
        range: {
          startRow: table.range.endRow,
          endRow: table.range.endRow,
          startCol: table.range.startCol,
          endCol: table.range.endCol,
        },
      });
    }
  }
  return ranges;
}

function cachedTables(
  workbook: Sheets,
  sheet: string,
  tablesVersion: number,
  cellsVersion: number,
): TableView[] {
  const epoch = workbookEpoch(workbook);
  if (
    tablesCache &&
    tablesCache.workbook === workbook &&
    tablesCache.sheet === sheet &&
    tablesCache.tablesVersion === tablesVersion
  ) {
    if (tablesCache.value.length === 0 || tablesCache.cellsVersion === cellsVersion) {
      tablesCache.cellsVersion = cellsVersion;
      tablesCache.epoch = epoch;
      return tablesCache.value;
    }
    if (
      !rangesTouchedSince(
        workbook,
        sheet,
        tablesCache.epoch,
        epoch,
        tablesCache.cellsVersion,
        cellsVersion,
        tablesCache.watchedRanges,
      )
    ) {
      tablesCache.cellsVersion = cellsVersion;
      tablesCache.epoch = epoch;
      return tablesCache.value;
    }
  }
  const read = workbook.tables(sheet);
  const value = read.length === 0 ? EMPTY_TABLES : read;
  tablesCache = {
    workbook,
    sheet,
    tablesVersion,
    cellsVersion,
    epoch,
    value,
    watchedRanges: tableHeaderTotalRanges(sheet, value),
  };
  return value;
}

/** The open sheet's tables, as of the last change. */
export function useSheetTables(): TableView[] {
  const { workbook, sheet, sheets, parts } = useEditor();
  const hasTables = sheets.find((s) => s.id === sheet)?.hasTables ?? true;
  const tablesVersion = parts.tables;
  const cellsVersion = parts.cells;
  return useMemo(
    () => (hasTables ? cachedTables(workbook, sheet, tablesVersion, cellsVersion) : EMPTY_TABLES),
    [hasTables, workbook, sheet, tablesVersion, cellsVersion],
  );
}

export function sheetTables(editor: Editor) {
  const hasTables = editor.sheets.find((s) => s.id === editor.sheet)?.hasTables ?? true;
  return hasTables ? editor.workbook.tables(editor.sheet) : EMPTY_TABLES;
}

export function findTable(editor: Editor, id: string) {
  return sheetTables(editor).find((t) => t.id === id);
}

/** Every table name in the workbook. */
function tableNames(editor: Editor) {
  return editor.sheets.flatMap((s) =>
    s.hasTables === false ? [] : editor.workbook.tables(s.id).map((t) => t.name),
  );
}

/** How big an empty table Convert to table makes where there is no data. */
const EMPTY_COLUMNS = 4;
const EMPTY_ROWS = 5;

/** The range Convert to table makes a table of: the selection, or the data around the cell. */
export function rangeToConvert(editor: Editor): Range {
  const { selection, view } = editor;
  const { rowCount, columnCount } = view.layout;
  const data = indexCells(view.cells);
  const cellAt = data.get;
  const { last, active } = selection;
  const filled = view.cells.filter((c) => c.input !== '' && contains(last, c.row, c.col));
  if (last.startRow !== last.endRow || last.startCol !== last.endCol) {
    // Whole rows or columns are cut to the data in them.
    const whole =
      (last.startRow === 0 && last.endRow === rowCount - 1) ||
      (last.startCol === 0 && last.endCol === columnCount - 1);
    if (!whole || filled.length === 0) return last;
    return {
      startRow: Math.min(...filled.map((c) => c.row)),
      endRow: Math.max(...filled.map((c) => c.row)),
      startCol: Math.min(...filled.map((c) => c.col)),
      endCol: Math.max(...filled.map((c) => c.col)),
    };
  }
  const region = data.currentRegion(active);
  // A one-cell label above the data is separate from a wider region that starts at the selection.
  if (region.startRow < active.row && region.startCol < region.endCol) {
    const top = view.cells.filter(
      (c) =>
        c.row === region.startRow &&
        c.input !== '' &&
        c.col >= region.startCol &&
        c.col <= region.endCol,
    );
    const next = view.cells.filter(
      (c) =>
        c.row === region.startRow + 1 &&
        c.input !== '' &&
        c.col >= region.startCol &&
        c.col <= region.endCol,
    );
    if (top.length === 1 && top[0]?.value.type === 'text' && next.length > 1) region.startRow++;
  }
  const single = region.startRow === region.endRow && region.startCol === region.endCol;
  if (!single || (cellAt(active.row, active.col)?.input ?? '') !== '') return region;
  // Nothing around: an empty table, where it fits.
  const empty: Range = {
    ...region,
    endRow: region.startRow + EMPTY_ROWS - 1,
    endCol: region.startCol + EMPTY_COLUMNS - 1,
  };
  const fits =
    empty.endRow < rowCount &&
    empty.endCol < columnCount &&
    !view.cells.some((c) => c.input !== '' && contains(empty, c.row, c.col)) &&
    !view.merges.some((m) => overlaps(m, empty)) &&
    !sheetTables(editor).some((t) => overlaps(t.range, empty));
  return fits ? empty : region;
}

/** Whether Convert to table can be used: not with the active cell already in a table, as in
 * Sheets. */
export function canConvertToTable(editor: Editor) {
  const { row, col } = editor.selection.active;
  return tableAt(sheetTables(editor), row, col) === undefined;
}

/** Convert to table (Ctrl/⌘+Alt+T), and Home's Format As Table, which gives it a `style`. */
export function convertToTable(editor: Editor, style?: TableStyle) {
  if (!canConvertToTable(editor)) return;
  const { sheet, view } = editor;
  const range = rangeToConvert(editor);
  const byPlace = new Map(view.cells.map((c) => [cellKey(c.row, c.col), c]));
  const id = crypto.randomUUID();
  editor.apply([
    ...convertOps(sheet, range, id, freeTableName(tableNames(editor)), (row, col) =>
      byPlace.get(cellKey(row, col)),
    ),
    ...(style === undefined ? [] : [{ type: 'setTableStyle', table: id, style } as const]),
  ]);
  editor.focusGrid();
}

/** The selected data cells of checkbox columns, each with its table. */
function selectedCheckboxes(editor: Editor) {
  const found: { row: number; col: number }[] = [];
  const tables = sheetTables(editor);
  for (const table of tables) {
    table.columns.forEach((column, i) => {
      if (column.columnType.type !== 'checkbox') return;
      const col = table.range.startCol + i;
      for (const selected of editor.ranges) {
        // Whole columns selected only as far as the used end: a table over whole columns has a
        // million rows.
        const range = clipWholeToUsed(selected, editor.view.used);
        if (range === undefined || col < range.startCol || col > range.endCol) continue;
        const from = Math.max(range.startRow, dataStart(table));
        const to = Math.min(
          range.endRow,
          table.range.endRow - Number(table.style.totalRow === true),
        );
        for (let row = from; row <= to; row++) found.push({ row, col });
      }
    });
  }
  return found;
}

function isActiveCheckbox(editor: Editor) {
  const { row, col } = editor.selection.active;
  const table = tableAt(sheetTables(editor), row, col);
  if (
    table === undefined ||
    row < dataStart(table) ||
    (table.style.totalRow && row === table.range.endRow)
  )
    return false;
  return table.columns[col - table.range.startCol]?.columnType.type === 'checkbox';
}

/** The table of a data cell of a dropdown column, if the cell is one. */
function dropdownTable(editor: Editor, at: CellRef) {
  const table = tableAt(sheetTables(editor), at.row, at.col);
  if (
    table === undefined ||
    at.row < dataStart(table) ||
    (table.style.totalRow && at.row === table.range.endRow)
  )
    return undefined;
  return table.columns[at.col - table.range.startCol]?.columnType.type === 'dropdown'
    ? table
    : undefined;
}

/**
 * Opens the picker of a dropdown cell, as Enter or a double-click on it does in Sheets, under
 * the cell as drawn. Says whether it did: a cell of another kind is edited instead.
 */
export function openPickerAt(editor: Editor, at: CellRef): boolean {
  const table = dropdownTable(editor, at);
  if (table === undefined) return false;
  const shown = surfaceOf(editor).querySelector(
    `.grid [role="gridcell"][aria-label="${toA1(at.row, at.col)}"]`,
  );
  if (shown === null) return false;
  openTablePopup(editor, {
    kind: 'picker',
    table: table.id,
    row: at.row,
    col: at.col,
    at: anchorOf(shown),
  });
  return true;
}

/** Checks the given checkboxes, or unchecks them when all are checked, as Sheets does. */
export function toggleCheckboxes(editor: Editor, cells: { row: number; col: number }[]) {
  if (cells.length === 0) return;
  const byPlace = new Map(editor.view.cells.map((c) => [cellKey(c.row, c.col), c]));
  const checked = (at: { row: number; col: number }) => {
    const value = byPlace.get(cellKey(at.row, at.col))?.value;
    return value?.type === 'bool' && value.value;
  };
  const input = cells.every(checked) ? 'FALSE' : 'TRUE';
  editor.apply(cells.map((at) => ({ type: 'setCell', sheet: editor.sheet, ...at, input })));
}

export const tableShortcuts: Shortcut[] = [
  // On a Mac, Option+T types †.
  {
    command: 'insert.table',
    label: 'Table',
    keys: ['mod+alt+t', 'mod+alt+†'],
    run: convertToTable,
  },
  {
    command: 'data.open-dropdown',
    label: 'Open a dropdown',
    keys: 'enter',
    when: (editor) => dropdownTable(editor, editor.selection.active) !== undefined,
    run: (editor) => openPickerAt(editor, editor.selection.active),
  },
  {
    command: 'insert.toggle-checkboxes',
    label: 'Check or clear checkboxes',
    keys: ' ',
    when: isActiveCheckbox,
    run: (editor) => toggleCheckboxes(editor, selectedCheckboxes(editor)),
  },
];

/**
 * The ops of a change, with the growth of a table typed next to: what `apply` applies. Reads
 * the workbook only when a cell is typed next to a table.
 */
export function growTables(workbook: Sheets, ops: Op[]): Op[] {
  const added = new Set(ops.flatMap((op) => (op.type === 'addSheet' ? [op.id] : [])));
  const tables = new Map<string, TableView[]>();
  const cells = new Map<string, Map<string, CellView>>();
  const formats = new Map<string, FormatRegion[]>();
  return withGrowth(ops, {
    tables: (sheet) => {
      if (added.has(sheet)) return [];
      let found = tables.get(sheet);
      if (found === undefined) {
        found = workbook.tables(sheet);
        tables.set(sheet, found);
      }
      return found;
    },
    merges: (sheet) => workbook.merges(sheet),
    formats: (sheet) => {
      let found = formats.get(sheet);
      if (found === undefined) {
        found = workbook.formatRegions(sheet);
        formats.set(sheet, found);
      }
      return found;
    },
    cellAt: (sheet, row, col) => {
      let byPlace = cells.get(sheet);
      if (byPlace === undefined) {
        byPlace = new Map(workbook.cells(sheet).map((c) => [cellKey(c.row, c.col), c]));
        cells.set(sheet, byPlace);
      }
      return byPlace.get(cellKey(row, col));
    },
  });
}

type CellEntry = Extract<Op, { type: 'setCell' }>;

export type TableExpansion = {
  at: CellRef;
  sheet: string;
  version: number;
  undo: Op[];
};

/** Formulas that share one relative pattern can continue into an expanded data row. */
export function continuingFormulas(
  workbook: Sheets,
  sheet: string,
  row: number,
  except: number,
  table: TableView,
): CellEntry[] {
  const cells = new Map(
    workbook.cells(sheet).map((cell) => [cellKey(cell.row, cell.col), cell.input]),
  );
  return table.columns.flatMap((_, index) => {
    const data = columnData(table, index);
    if (!data || data.startCol === except) return [];
    const input = cells.get(cellKey(data.startRow, data.startCol));
    if (!input?.startsWith('=')) return [];
    for (let source = data.startRow + 1; source <= data.endRow; source++) {
      if (
        translateFormula(input, source - data.startRow, 0) !==
        cells.get(cellKey(source, data.startCol))
      )
        return [];
    }
    return [
      {
        type: 'setCell',
        sheet,
        row,
        col: data.startCol,
        input: translateFormula(input, row - data.startRow, 0),
      },
    ];
  });
}

/** Excel fills an empty data column after a formula is typed. The fill has its own undo step. */
export function calculatedColumn(workbook: Sheets, entry: CellEntry): CellEntry[] {
  const { sheet, row, col, input } = entry;
  if (!input.startsWith('=')) return [];
  const table = tableAt(workbook.tables(sheet), row, col);
  const range = table && columnData(table, col - table.range.startCol);
  if (!range || row < range.startRow || row > range.endRow) return [];
  if (
    workbook
      .cells(sheet)
      .some(
        (cell) =>
          cell.col === col &&
          cell.row !== row &&
          contains(range, cell.row, col) &&
          cell.input !== '',
      )
  )
    return [];
  const formulas: CellEntry[] = [];
  for (let at = range.startRow; at <= range.endRow; at++) {
    if (at !== row)
      formulas.push({ ...entry, row: at, input: translateFormula(input, at - row, 0) });
  }
  return formulas;
}

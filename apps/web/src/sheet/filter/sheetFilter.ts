// The open sheet's filter, as the grid draws it: its range, its criteria, and the rows it hides,
// read from the engine once per change. Also what turns it on and off, and which of its popups
// (a column's filter menu, the advanced sort dialog) is open.

import {
  type CellRef,
  type CellView,
  type Filter,
  type Range,
  toA1,
} from '@usual-office/core/sheets';
import { useSyncExternalStore } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { contains, indexCells, sameRange } from '../gridSelection.ts';
import { openMessage } from '../ribbon/data/message.tsx';
import type { Shortcut } from '../shortcuts.ts';

export type SheetFilter = {
  filter: Filter | null;
  /** The rows the filter and the table slicers hide, in order. */
  filtered: number[];
};

const EMPTY_FILTERED: number[] = [];
const NONE: SheetFilter = { filter: null, filtered: EMPTY_FILTERED };

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// Read once per change, however many parts of the grid ask.
let cache:
  | {
      workbook: Editor['workbook'];
      sheet: string;
      version: number;
      filterVersion: number;
      slicersVersion: number;
      hasSlicers: boolean;
      value: SheetFilter;
    }
  | undefined;

export function sheetFilter({
  workbook,
  sheet,
  version,
  parts,
}: Pick<Editor, 'workbook' | 'sheet' | 'version'> & {
  parts?: Editor['parts'];
}): SheetFilter {
  const filterVersion = parts?.filter ?? version;
  const slicersVersion = parts?.slicers ?? version;
  if (cache?.workbook === workbook && cache.sheet === sheet) {
    if (cache.version === version) return cache.value;
    if (
      cache.value === NONE &&
      !cache.hasSlicers &&
      cache.filterVersion === filterVersion &&
      cache.slicersVersion === slicersVersion
    ) {
      cache.version = version;
      return NONE;
    }
  }
  const sameKey = cache?.workbook === workbook && cache.sheet === sheet;
  const filter =
    sameKey && cache?.filterVersion === filterVersion ? cache.value.filter : workbook.filter(sheet);
  const hasSlicers =
    sameKey && cache?.slicersVersion === slicersVersion
      ? cache.hasSlicers
      : // A slicer on any sheet may filter a table on this one.
        workbook.sheets().some(({ id }) => workbook.slicers(id).length > 0);
  // Table slicers hide rows too, with no filter on the sheet.
  const rawFiltered = filter !== null || hasSlicers ? workbook.filteredRows(sheet) : EMPTY_FILTERED;
  const prevFiltered = sameKey ? cache?.value.filtered : undefined;
  const filtered =
    rawFiltered.length === 0
      ? EMPTY_FILTERED
      : prevFiltered !== undefined && sameNumbers(prevFiltered, rawFiltered)
        ? prevFiltered
        : rawFiltered;
  const value =
    filter === null && filtered.length === 0
      ? NONE
      : sameKey && cache && cache.value.filter === filter && cache.value.filtered === filtered
        ? cache.value
        : { filter, filtered };
  cache = { workbook, sheet, version, filterVersion, slicersVersion, hasSlicers, value };
  return value;
}

export function useSheetFilter(): SheetFilter {
  return sheetFilter(useEditor());
}

type Size = readonly [number, number | undefined, (boolean | undefined)?];

/** The rows' sizes for the grid's axis, with the rows the filter hides marked, in row order. */
export function withFilteredRows(
  sizes: readonly Size[],
  filtered: number[],
): [number, number | undefined, boolean | undefined, boolean | undefined][] {
  if (filtered.length === 0) return sizes.map(([row, size, hidden]) => [row, size, hidden, false]);
  const out: [number, number | undefined, boolean | undefined, boolean | undefined][] = [];
  let i = 0;
  let j = 0;
  while (i < sizes.length || j < filtered.length) {
    const size = sizes[i];
    const row = filtered[j];
    if (row === undefined || (size !== undefined && size[0] < row)) {
      if (size !== undefined) out.push([size[0], size[1], size[2], false]);
      i++;
    } else if (size === undefined || row < size[0]) {
      out.push([row, undefined, false, true]);
      j++;
    } else {
      out.push([row, size[1], size[2], true]);
      i++;
      j++;
    }
  }
  return out;
}

/**
 * The cells around a cell that hold data, as Sheets finds them for a filter: grown while a cell
 * next to it (across a corner too) has an input. Just the cell when none has.
 */
export function dataRegion(cells: CellView[], at: CellRef): Range {
  const region = { startRow: at.row, endRow: at.row, startCol: at.col, endCol: at.col };
  for (let grown = true; grown;) {
    grown = false;
    for (const { row, col, input } of cells) {
      if (input === '') continue;
      const near =
        row >= region.startRow - 1 &&
        row <= region.endRow + 1 &&
        col >= region.startCol - 1 &&
        col <= region.endCol + 1;
      const inside =
        row >= region.startRow &&
        row <= region.endRow &&
        col >= region.startCol &&
        col <= region.endCol;
      if (!near || inside) continue;
      region.startRow = Math.min(region.startRow, row);
      region.endRow = Math.max(region.endRow, row);
      region.startCol = Math.min(region.startCol, col);
      region.endCol = Math.max(region.endCol, col);
      grown = true;
    }
  }
  return region;
}

/** The active table, selection or connected region of data to filter. */
export function newFilterRange(editor: Editor): Range | undefined {
  const { last, active } = editor.selection;
  const { cells, merges } = editor.view;
  const table = editor.workbook
    .tables(editor.sheet)
    .find((candidate) => candidate.hasHeader && contains(candidate.range, active.row, active.col));
  if (table) {
    return { ...table.range, endRow: table.range.endRow - Number(table.style.totalRow === true) };
  }
  const one =
    (last.startRow === last.endRow && last.startCol === last.endCol) ||
    merges.some((m) => sameRange(m, last));
  if (!cells.some((c) => c.input !== '' && contains(last, c.row, c.col))) return;
  return one ? indexCells(cells).currentRegion(active) : last;
}

/** Creates a filter, or removes the one there is: the toolbar's Create a filter. */
export function toggleFilter(editor: Editor) {
  const { filter } = sheetFilter(editor);
  closeFilterPopup();
  const range = filter === null ? newFilterRange(editor) : null;
  if (range === undefined) {
    openMessage('Filter', 'Select a cell in the range you want to filter.');
    return;
  }
  editor.apply({ type: 'setFilter', sheet: editor.sheet, range });
}

export const columnName = (col: number) => toA1(0, col).replace(/\d+$/, '');

// Which popup is open. Kept outside React: a shortcut is given only the editor.
export type FilterPopup =
  | { kind: 'menu'; range?: Range | undefined; column: number; at: { x: number; y: number } }
  | { kind: 'sort'; range: Range };

let popup: FilterPopup | undefined;
const listeners = new Set<() => void>();

function setPopup(next: FilterPopup | undefined) {
  popup = next;
  for (const listener of listeners) listener();
}

export function openFilterMenu(column: number, at: { x: number; y: number }, range?: Range) {
  setPopup({ kind: 'menu', column, at, range });
}

export function openSortDialog(range: Range) {
  setPopup({ kind: 'sort', range });
}

export function closeFilterPopup() {
  if (popup !== undefined) setPopup(undefined);
}

export function useFilterPopup(): FilterPopup | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => popup,
  );
}

/** Opens the filter menu of the active cell's column, under its button, as Ctrl+Alt+R does. */
function openActiveMenu(editor: Editor) {
  const { filter } = sheetFilter(editor);
  const { row, col } = editor.selection.active;
  if (filter === null) return;
  const { range } = filter;
  if (row < range.startRow || row > range.endRow || col < range.startCol || col > range.endCol) {
    return;
  }
  const button = document.querySelector(`[aria-label="Filter column ${columnName(col)}"]`);
  const box = button?.getBoundingClientRect();
  openFilterMenu(col, box === undefined ? { x: 200, y: 200 } : { x: box.left, y: box.bottom });
}

export const filterShortcuts: Shortcut[] = [
  // Excel's Ctrl+Shift+L puts a filter on, or takes it off.
  {
    keys: 'mod+shift+l',
    run: (editor) => {
      toggleFilter(editor);
      editor.focusGrid();
    },
  },
  // Ctrl+Alt+R opens the active column's filter menu.
  { keys: ['mod+alt+r', 'mod+alt+®'], run: openActiveMenu },
];

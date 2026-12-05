// Inserting and deleting rows, columns and cells: the grid menu's items, the header menu's
// actions (HeaderMenu.tsx), and their shortcuts. Each acts on the selection's last range.

import { type Op, type Range, toA1 } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import type { Selection } from '../gridSelection.ts';
import type { Shortcut } from '../shortcuts.ts';
import type { MenuEntry } from './entries.ts';

export type Axis = 'row' | 'col';

/** The rows (or columns) the last range covers, first and last. */
export function span(editor: Editor, axis: Axis): [number, number] {
  const { last } = editor.selection;
  return axis === 'row' ? [last.startRow, last.endRow] : [last.startCol, last.endCol];
}

const columnName = (col: number) => toA1(0, col).replace(/\d+$/, '');

/** How Sheets names the rows or columns in a menu: `row`, or `rows 2 - 4`; `columns B - D`. */
export function linesName(editor: Editor, axis: Axis): string {
  const [start, end] = span(editor, axis);
  const name = axis === 'row' ? (i: number) => String(i + 1) : columnName;
  const noun = axis === 'row' ? 'row' : 'column';
  return start === end ? noun : `${noun}s ${name(start)} - ${name(end)}`;
}

/** `1 row`, `3 columns`: how many the last range covers. */
export function countName(editor: Editor, axis: Axis): string {
  const [start, end] = span(editor, axis);
  const n = end - start + 1;
  const noun = axis === 'row' ? 'row' : 'column';
  return `${n} ${n === 1 ? noun : `${noun}s`}`;
}

function fit(range: Range, rows: number, cols: number, before: { rows: number; cols: number }) {
  // A whole column (or row) stays whole.
  const wholeColumns = range.startRow === 0 && range.endRow === before.rows - 1;
  const wholeRows = range.startCol === 0 && range.endCol === before.cols - 1;
  const endRow = wholeColumns ? rows - 1 : Math.min(range.endRow, rows - 1);
  const endCol = wholeRows ? cols - 1 : Math.min(range.endCol, cols - 1);
  return {
    startRow: Math.min(range.startRow, endRow),
    startCol: Math.min(range.startCol, endCol),
    endRow,
    endCol,
  };
}

/** Applies a structural change, then keeps the selection on the sheet's new size. */
function change(editor: Editor, op: Op) {
  const { layout } = editor.view;
  const before = { rows: layout.rowCount, cols: layout.columnCount };
  if (!editor.apply(op)) return;
  const after = editor.workbook.layout(editor.sheet);
  const rows = after.rowCount;
  const cols = after.columnCount;
  const { active, prior, last } = editor.selection;
  const selection: Selection = {
    active: { row: Math.min(active.row, rows - 1), col: Math.min(active.col, cols - 1) },
    prior: prior.map((r) => fit(r, rows, cols, before)),
    last: fit(last, rows, cols, before),
  };
  editor.setSelection(selection);
}

/** Inserts as many rows (or columns) as the last range covers, before or after it. */
export function insertLines(editor: Editor, axis: Axis, after: boolean) {
  const [start, end] = span(editor, axis);
  change(editor, {
    type: axis === 'row' ? 'insertRows' : 'insertColumns',
    sheet: editor.sheet,
    at: after ? end + 1 : start,
    count: end - start + 1,
  });
}

/** Deletes the rows (or columns) the last range covers. */
export function deleteLines(editor: Editor, axis: Axis) {
  const [start, end] = span(editor, axis);
  change(editor, {
    type: axis === 'row' ? 'deleteRows' : 'deleteColumns',
    sheet: editor.sheet,
    start,
    end,
  });
}

function shiftCells(editor: Editor, op: 'insertCells' | 'deleteCells', axis: Axis) {
  const range = editor.selection.last;
  const sheet = editor.sheet;
  change(
    editor,
    op === 'insertCells'
      ? { type: op, sheet, range, shift: axis === 'row' ? 'down' : 'right' }
      : { type: op, sheet, range, shift: axis === 'row' ? 'up' : 'left' },
  );
}

/** Whether the last range is whole rows or whole columns; `undefined` when it is neither. */
function wholeLines(editor: Editor): Axis | undefined {
  const { last } = editor.selection;
  const { rowCount, columnCount } = editor.view.layout;
  if (last.startCol === 0 && last.endCol === columnCount - 1) return 'row';
  if (last.startRow === 0 && last.endRow === rowCount - 1) return 'col';
}

export const rowColumnShortcuts: Shortcut[] = [
  {
    // Option changes the key a Mac reports: Option+= is ≠, Option+- is –.
    keys: ['mod+alt+=', 'mod+alt+≠', 'mod+alt++'],
    run: (editor) => {
      const axis = wholeLines(editor);
      if (axis !== undefined) insertLines(editor, axis, false);
    },
  },
  {
    keys: ['mod+alt+-', 'mod+alt+–'],
    run: (editor) => {
      const axis = wholeLines(editor);
      if (axis !== undefined) deleteLines(editor, axis);
    },
  },
];

export function rowColumnItems(editor: Editor): MenuEntry[] {
  const { insert, remove } = rowColumnGroups(editor, false);
  return [...insert, 'divider', ...remove];
}

const titleCase = (text: string) => text.replace(/\b[a-z]/g, (first) => first.toUpperCase());

/** The compact keyboard menu groups structural commands without lengthening the main menu. */
export function rowColumnGroups(editor: Editor, compact: boolean) {
  const rows = countName(editor, 'row');
  const cols = countName(editor, 'col');
  const insertLabel = (lines: string, direction: string) =>
    compact ? titleCase(`${lines} ${direction}`) : `Insert ${lines} ${direction}`;
  const deleteLabel = (axis: Axis) =>
    compact ? titleCase(linesName(editor, axis)) : `Delete ${linesName(editor, axis)}`;
  const insert: MenuEntry[] = [
    { label: insertLabel(rows, 'above'), run: () => insertLines(editor, 'row', false) },
    { label: insertLabel(rows, 'below'), run: () => insertLines(editor, 'row', true) },
    { label: insertLabel(cols, 'left'), run: () => insertLines(editor, 'col', false) },
    { label: insertLabel(cols, 'right'), run: () => insertLines(editor, 'col', true) },
  ];
  const remove: MenuEntry[] = [
    { label: deleteLabel('row'), run: () => deleteLines(editor, 'row') },
    { label: deleteLabel('col'), run: () => deleteLines(editor, 'col') },
  ];
  const down = () => shiftCells(editor, 'insertCells', 'row');
  const right = () => shiftCells(editor, 'insertCells', 'col');
  const up = () => shiftCells(editor, 'deleteCells', 'row');
  const left = () => shiftCells(editor, 'deleteCells', 'col');
  if (compact) {
    insert.push(
      'divider',
      { label: 'Shift cells right', run: right },
      { label: 'Shift cells down', run: down },
    );
    remove.push(
      'divider',
      { label: 'Shift cells left', run: left },
      { label: 'Shift cells up', run: up },
    );
  } else {
    insert.push(
      { label: 'Insert cells and shift down', run: down },
      { label: 'Insert cells and shift right', run: right },
    );
    remove.push(
      { label: 'Delete cells and shift up', run: up },
      { label: 'Delete cells and shift left', run: left },
    );
  }
  return { insert, remove };
}

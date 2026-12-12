import { may, mayDeleteLines, protectedSheet } from '../protection/policy.ts';
// Inserting and deleting rows, columns and cells: the grid menu's items, the header menu's
// actions (HeaderMenu.tsx), and their shortcuts. Each acts on the selection's last range.

import { type Op, type Range, toA1 } from '@usual-office/core/sheets';

import { canInsertCopy, insertCopy } from '../clipboard.ts';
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
function change(editor: Editor, op: Op | Op[]) {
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
    command: 'home.insert-rows-or-columns',
    label: 'Insert rows or columns',
    // Option changes the key a Mac reports: Option+= is ≠, Option+- is –.
    keys: ['mod+alt+=', 'mod+alt+≠', 'mod+alt++'],
    run: (editor) => {
      const axis = wholeLines(editor);
      if (axis !== undefined) insertLines(editor, axis, false);
    },
  },
  {
    command: 'home.delete-rows-or-columns',
    label: 'Delete rows or columns',
    keys: ['mod+alt+-', 'mod+alt+–'],
    run: (editor) => {
      const axis = wholeLines(editor);
      if (axis !== undefined) deleteLines(editor, axis);
    },
  },
];

/** Distinct line runs, ordered from the end so earlier coordinates stay valid. */
export function selectedLines(editor: Editor, axis: Axis): [number, number][] {
  const ranges = editor.ranges
    .map((range): [number, number] =>
      axis === 'row' ? [range.startRow, range.endRow] : [range.startCol, range.endCol],
    )
    .toSorted(([a], [b]) => a - b);
  const runs: [number, number][] = [];
  for (const [start, end] of ranges) {
    const previous = runs.at(-1);
    if (previous && previous[1] >= start) previous[1] = Math.max(previous[1], end);
    else runs.push([start, end]);
  }
  return runs.toReversed();
}

export function contextLineName(editor: Editor, axis: Axis) {
  const [start, end] = span(editor, axis);
  const label = axis === 'row' ? 'Row' : 'Column';
  const name = axis === 'row' ? (i: number) => String(i + 1) : columnName;
  return start === end ? `${label} ${name(start)}` : `${label}s ${name(start)} - ${name(end)}`;
}

export function insertLineItems(editor: Editor, axis: Axis, header = false): MenuEntry[] {
  const runs = selectedLines(editor, axis);
  const count = runs.reduce((n, [start, end]) => n + end - start + 1, 0);
  const unit = axis === 'row' ? 'Row' : 'Column';
  const noun = `${count} ${unit}${count === 1 ? '' : 's'}`;
  return [false, true].map((after) => ({
    label: `${header ? 'Insert ' : ''}${noun} ${axis === 'row' ? (after ? 'Below' : 'Above') : after ? 'Right' : 'Left'}`,
    disabled: !may(editor, axis === 'row' ? 'insertRows' : 'insertColumns'),
    icon: axis === 'row' ? 'insert-rows' : 'insert-columns',
    run: () =>
      change(
        editor,
        runs.map(([start, end]) => ({
          type: axis === 'row' ? 'insertRows' : 'insertColumns',
          sheet: editor.sheet,
          at: after ? end + 1 : start,
          count: end - start + 1,
        })),
      ),
  }));
}

export function deleteLineItem(editor: Editor, axis: Axis, header = false): MenuEntry {
  return {
    label: `${header ? 'Delete ' : ''}${contextLineName(editor, axis)}`,
    disabled: !mayDeleteLines(editor, axis),
    icon: axis === 'row' ? 'delete-rows' : 'delete-columns',
    run: () =>
      change(
        editor,
        selectedLines(editor, axis).map(([start, end]) => ({
          type: axis === 'row' ? 'deleteRows' : 'deleteColumns',
          sheet: editor.sheet,
          start,
          end,
        })),
      ),
  };
}

export function rowColumnItems(editor: Editor): MenuEntry[] {
  const single = editor.selection.prior.length === 0;
  const shift = (label: string, icon: string, op: 'insertCells' | 'deleteCells', axis: Axis) => ({
    label,
    icon,
    ...(!protectedSheet(editor) && single ? { run: () => shiftCells(editor, op, axis) } : {}),
  });
  return [
    {
      label: 'Insert',
      icon: 'insert-cells',
      submenu: [
        ...insertLineItems(editor, 'row'),
        ...insertLineItems(editor, 'col'),
        'divider',
        shift('Shift Cells Right', 'insert-shift-right', 'insertCells', 'col'),
        shift('Shift Cells Down', 'insert-shift-down', 'insertCells', 'row'),
        ...(single
          ? [
              'divider' as const,
              {
                label: 'Insert Copied Cells…',
                icon: 'insert-copied',
                submenu: (['right', 'down'] as const).map((direction) => ({
                  label: direction === 'right' ? 'Shift Cells Right' : 'Shift Cells Down',
                  ...(!protectedSheet(editor) && canInsertCopy(editor)
                    ? { run: () => insertCopy(editor, direction) }
                    : {}),
                })),
              },
            ]
          : []),
      ],
    },
    {
      label: 'Delete',
      icon: 'delete-cells',
      submenu: [
        deleteLineItem(editor, 'row'),
        deleteLineItem(editor, 'col'),
        'divider',
        shift('Shift Cells Left', 'delete-shift-left', 'deleteCells', 'col'),
        shift('Shift Cells Up', 'delete-shift-up', 'deleteCells', 'row'),
      ],
    },
  ];
}

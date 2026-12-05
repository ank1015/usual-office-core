// The tables' menus and dialogs, as the store says which is open: the table's menu (from its
// name tab), a column's type menu (from its header), a dropdown cell's options, Table
// settings, and Edit dropdown.

import { type ColumnType, toA1, type TableView } from '@usual-office/core/sheets';
import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { MenuDivider, MenuItem } from '../toolbar/tools.tsx';
import { EditDropdownDialog } from './EditDropdownDialog.tsx';
import { findTable } from './tableActions.ts';
import {
  chipColor,
  CHIP_COLORS,
  COLUMN_TYPES,
  columnLabel,
  contains,
  dataStart,
  type InsertWhere,
  insertOps,
  optionOf,
  setTypeOps,
  valueText,
} from './tableModel.ts';
import { TableSettingsDialog } from './TableSettingsDialog.tsx';
import {
  type Anchor,
  closeTablePopup,
  openTablePopup,
  setRenaming,
  type TablePopup,
  tablePopup,
  useTableStore,
} from './tableStore.ts';

export function TablePopups() {
  const editor = useEditor();
  const { popup } = useTableStore();
  if (popup === undefined) return null;
  const table = findTable(editor, popup.table);
  if (table === undefined) return null;
  switch (popup.kind) {
    case 'tableMenu':
      return <TableMenu key={popup.table} popup={popup} table={table} />;
    case 'columnMenu':
      return <ColumnMenu key={`${popup.table}:${popup.column}`} popup={popup} table={table} />;
    case 'picker':
      return <Picker key={`${popup.row}:${popup.col}`} popup={popup} table={table} />;
    case 'settings':
      return <TableSettingsDialog table={table} />;
    case 'editDropdown':
      return <EditDropdownDialog table={table} column={popup.column} />;
  }
}

/** A menu under its anchor, kept in the window; closing it gives the keyboard back. */
function Popup({
  popup,
  at,
  label,
  className,
  children,
}: {
  popup: TablePopup;
  at: Anchor;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { focusGrid } = useEditor();

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.showPopover();
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(at.left, innerWidth - width - 4))}px`;
    const below = at.bottom + 2;
    el.style.top = `${below + height <= innerHeight - 4 ? below : Math.max(4, at.top - height - 2)}px`;
    (
      el.querySelector<HTMLElement>('[aria-checked="true"]') ??
      el.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')
    )?.focus();
  }, [at]);

  return (
    <div
      ref={ref}
      className={`sheet-popup grid-menu table-menu${className === undefined ? '' : ` ${className}`}`}
      role="menu"
      aria-label={label}
      popover="auto"
      onToggle={(e) => {
        // React passes a nested popover's toggle up to this one's handler.
        if (e.target !== e.currentTarget) return;
        if (e.newState !== 'closed') return;
        // Another of the tables' popups may have replaced this one.
        if (tablePopup() === popup) closeTablePopup();
        if (!document.activeElement || document.activeElement === document.body) focusGrid();
      }}
      onKeyDown={(e) => {
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            '[role^="menuitem"]:not([aria-disabled="true"])',
          ),
        );
        const i = items.findIndex((item) => item === document.activeElement);
        if (e.key === 'Escape') {
          e.preventDefault();
          closeTablePopup();
          focusGrid();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
          items[next]?.focus();
        }
      }}
    >
      {children}
    </div>
  );
}

/** Runs a menu's choice: the menu closes first, and the keyboard goes back to the cells. */
function choose(editor: Editor, run: () => void) {
  closeTablePopup();
  run();
  editor.focusGrid();
}

/** Where the table menu inserts: by the active cell when it is in the table, else at its end. */
function insertAnchor(editor: Editor, table: TableView) {
  const { active } = editor.selection;
  if (contains(table.range, active.row, active.col)) return active;
  return { row: table.range.endRow, col: table.range.endCol };
}

function TableMenu({
  popup,
  table,
}: {
  popup: Extract<TablePopup, { kind: 'tableMenu' }>;
  table: TableView;
}) {
  const editor = useEditor();
  const { sheet } = editor;
  const at = insertAnchor(editor, table);
  const insert = (where: InsertWhere) =>
    choose(editor, () => editor.apply(insertOps(sheet, table, at, where)));
  const onHeader = table.hasHeader && at.row === table.range.startRow;
  return (
    <Popup popup={popup} at={popup.at} label={`${table.name} menu`}>
      <MenuItem
        onSelect={() => {
          closeTablePopup();
          setRenaming(table.id);
        }}
      >
        Rename table
      </MenuItem>
      <MenuItem onSelect={() => openTablePopup({ kind: 'settings', table: table.id })}>
        Table settings
      </MenuItem>
      <MenuDivider />
      <MenuItem disabled={onHeader} onSelect={() => insert('above')}>
        Insert row above
      </MenuItem>
      <MenuItem onSelect={() => insert('below')}>Insert row below</MenuItem>
      <MenuItem onSelect={() => insert('left')}>Insert column left</MenuItem>
      <MenuItem onSelect={() => insert('right')}>Insert column right</MenuItem>
      <MenuDivider />
      <MenuItem
        onSelect={() =>
          choose(editor, () => editor.apply({ type: 'removeTable', table: table.id }))
        }
      >
        Convert to normal range
      </MenuItem>
      <MenuItem
        onSelect={() =>
          choose(editor, () =>
            editor.apply([
              { type: 'removeTable', table: table.id },
              { type: 'clearCells', sheet, ranges: [table.range] },
              { type: 'clearFormat', sheet, range: table.range },
            ]),
          )
        }
      >
        Delete table
      </MenuItem>
    </Popup>
  );
}

/** The distinct values of a column's data, as dropdown options, for a column made a dropdown. */
function optionsFromData(editor: Editor, table: TableView, column: number) {
  const col = table.range.startCol + column;
  const values: string[] = [];
  for (const cell of editor.view.cells) {
    if (cell.col !== col || cell.row < dataStart(table) || cell.row > table.range.endRow) continue;
    const text = valueText(cell.value).trim();
    if (text !== '' && !values.includes(text) && values.length < 1000) values.push(text);
  }
  return values.map((value, i) => ({ value, color: chipColor(i) }));
}

function ColumnMenu({
  popup,
  table,
}: {
  popup: Extract<TablePopup, { kind: 'columnMenu' }>;
  table: TableView;
}) {
  const editor = useEditor();
  const { column } = popup;
  const current = table.columns[column]?.columnType ?? { type: 'auto' };

  function setType(type: ColumnType['type']) {
    closeTablePopup();
    if (type === current.type) return editor.focusGrid();
    const next: ColumnType =
      type === 'dropdown'
        ? { type, options: optionsFromData(editor, table, column) }
        : ({ type } as ColumnType);
    editor.apply(setTypeOps(editor.sheet, table, column, next));
    if (next.type === 'dropdown' && next.options.length === 0)
      // An empty list is made in Edit dropdown.
      openTablePopup({ kind: 'editDropdown', table: table.id, column });
    else editor.focusGrid();
  }

  return (
    <Popup popup={popup} at={popup.at} label={`${columnLabel(table, column)} column`}>
      {COLUMN_TYPES.map(({ type, label }) => (
        <MenuItem key={type} checked={current.type === type} onSelect={() => setType(type)}>
          {label}
        </MenuItem>
      ))}
      {current.type === 'dropdown' ? (
        <>
          <MenuDivider />
          <EditDropdownItem table={table} column={column} />
        </>
      ) : null}
    </Popup>
  );
}

function EditDropdownItem({ table, column }: { table: TableView; column: number }) {
  return (
    <MenuItem onSelect={() => openTablePopup({ kind: 'editDropdown', table: table.id, column })}>
      Edit dropdown
    </MenuItem>
  );
}

function Picker({
  popup,
  table,
}: {
  popup: Extract<TablePopup, { kind: 'picker' }>;
  table: TableView;
}) {
  const editor = useEditor();
  const { row, col } = popup;
  const column = col - table.range.startCol;
  const type = table.columns[column]?.columnType;
  if (type?.type !== 'dropdown') return null;
  const cell = editor.view.cells.find((c) => c.row === row && c.col === col);
  const chosen = optionOf(type, cell?.value);
  const address = toA1(row, col);
  return (
    <Popup popup={popup} at={popup.at} label={`${address} options`} className="table-picker">
      {type.options.map((option) => (
        <MenuItem
          key={option.value}
          checked={chosen?.value === option.value}
          onSelect={() =>
            choose(editor, () =>
              editor.apply({ type: 'setCell', sheet: editor.sheet, row, col, input: option.value }),
            )
          }
        >
          <span className="table-chip" style={{ background: option.color ?? CHIP_COLORS.at(-1) }}>
            {option.value}
          </span>
        </MenuItem>
      ))}
      {type.options.length > 0 ? <MenuDivider /> : null}
      <EditDropdownItem table={table} column={column} />
    </Popup>
  );
}

import { toA1, type TableView } from '@usual-office/core/sheets';
import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { MenuDivider, MenuItem } from '../toolbar/tools.tsx';
import { EditDropdownDialog } from './EditDropdownDialog.tsx';
import { findTable } from './tableActions.ts';
import { CHIP_COLORS, optionOf } from './tableModel.ts';
import {
  type Anchor,
  closeTablePopup,
  openTablePopup,
  type TablePopup,
  tablePopup,
  useTableStore,
} from './tableStore.ts';
import { useSheetScope } from '../scope.ts';
import { deepActiveElement, focusIsNowhere } from '../../shadow.ts';

export function TablePopups() {
  const { popup } = useTableStore();
  if (popup === undefined) return null;
  return <TablePopupOpen popup={popup} />;
}

function TablePopupOpen({ popup }: { popup: TablePopup }) {
  const editor = useEditor();
  const table = findTable(editor, popup.table);
  if (table === undefined) return null;
  switch (popup.kind) {
    case 'picker':
      return <Picker key={`${popup.row}:${popup.col}`} popup={popup} table={table} />;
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
  const scope = useSheetScope();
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
        if (tablePopup(scope) === popup) closeTablePopup(scope);
        if (focusIsNowhere()) focusGrid();
      }}
      onKeyDown={(e) => {
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            '[role^="menuitem"]:not([aria-disabled="true"])',
          ),
        );
        const i = items.findIndex((item) => item === deepActiveElement());
        if (e.key === 'Escape') {
          e.preventDefault();
          closeTablePopup(scope);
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
  closeTablePopup(editor);
  run();
  editor.focusGrid();
}

function EditDropdownItem({ table, column }: { table: TableView; column: number }) {
  const scope = useSheetScope();
  return (
    <MenuItem
      onSelect={() => openTablePopup(scope, { kind: 'editDropdown', table: table.id, column })}
    >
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
  const cell = editor.view.data
    ? editor.view.data.get(row, col)
    : editor.view.cells.find((c) => c.row === row && c.col === col);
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

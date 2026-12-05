// How a table's cells are drawn in the grid: the header band in the table's colour with each
// column's type menu, alternating row colours, and the cells of typed columns as Sheets draws
// them: checkboxes, stars, coloured chips with their dropdown, and a warning on a value that
// does not fit its column's type.

import type { CellView, ColumnType, Value } from '@usual-office/core/sheets';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { single } from '../gridSelection.ts';
import { toggleCheckboxes, useSheetTables } from './tableActions.ts';
import {
  CHIP_COLORS,
  columnLabel,
  dataStart,
  invalidReason,
  MAX_RATING,
  optionOf,
  tableAt,
  tableColor,
  valueText,
} from './tableModel.ts';
import { columnName, openFilterMenu, useSheetFilter } from '../filter/sheetFilter.ts';
import { FilterIcon } from '../filter/FilterMarks.tsx';
import { sameRange } from '../gridSelection.ts';
import { tableDataRange } from './tableTotals.ts';
import { tablePalette } from './tableStyles.ts';
import { TotalCellMenu } from './TotalCellMenu.tsx';
import { anchorOf, openTablePopup } from './tableStore.ts';
import './table.css';

export type TableLook = {
  className: string;
  style: CSSProperties;
  /** Drawn instead of the cell's text (a checkbox, stars, a chip). */
  content?: ReactNode;
  /** Drawn after the cell's text (the header's menu, a warning). */
  extra?: ReactNode;
};

/**
 * A press on a control in a cell selects the cell, keeps the keyboard on the cells, and is not
 * the start of a drag; the control acts on the click that follows. While a cell is edited the
 * grid has the press, as for any cell.
 */
function press(editor: Editor, row: number, col: number) {
  return (e: PointerEvent) => {
    if (e.button !== 0 || editor.edit.get() !== undefined) return;
    e.preventDefault();
    e.stopPropagation();
    editor.setSelection(single({ row, col }));
    editor.focusGrid();
  };
}

const GLYPHS: Partial<Record<ColumnType['type'], string>> = {
  text: 'T',
  number: '123',
  percent: '%',
  currency: '$',
  checkbox: '☑',
  dropdown: '≡',
  rating: '★',
};

/** Clock hands, a calendar: drawn, for the types no character shows well. */
const DRAWN: Partial<Record<ColumnType['type'], ReactNode>> = {
  date: <path d="M1.5 2.5h9v8h-9zM1.5 5h9M4 1v2.5M8 1v2.5" />,
  time: <path d="M6 1.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9M6 3.5V6l2 1.2" />,
  dateTime: <path d="M1.5 2.5h9v8h-9zM1.5 5h9M4 1v2.5M8 1v2.5M6 6.5v2h1.5" />,
  duration: (
    <path d="M3 1.5h6M3 10.5h6M3.5 1.5c0 3 5 3 5 4.5s-5 1.5-5 4.5M8.5 1.5c0 3-5 3-5 4.5s5 1.5 5 4.5" />
  ),
};

function TypeGlyph({ type }: { type: ColumnType['type'] }) {
  const drawn = DRAWN[type];
  if (drawn !== undefined)
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
        aria-hidden="true"
      >
        {drawn}
      </svg>
    );
  const shown = GLYPHS[type];
  // Drawn by CSS, so that it is no part of the header's text.
  return shown === undefined ? null : <span className="table-type-glyph" data-glyph={shown} />;
}

function Checkbox({
  checked,
  onToggle,
  onPress,
  label,
}: {
  checked: boolean;
  onToggle: () => void;
  onPress: (e: PointerEvent) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      tabIndex={-1}
      className="table-checkbox"
      onPointerDown={onPress}
      onClick={onToggle}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        {checked ? (
          <>
            <rect x="0.5" y="0.5" width="13" height="13" rx="2" fill="currentColor" />
            <path d="M3.2 7.2l2.5 2.4 5-5.2" fill="none" stroke="white" strokeWidth="1.8" />
          </>
        ) : (
          <rect
            x="1"
            y="1"
            width="12"
            height="12"
            rx="2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        )}
      </svg>
    </button>
  );
}

function Stars({
  value,
  label,
  onSet,
  onPress,
}: {
  value: number;
  label: string;
  onSet: (n: number) => void;
  onPress: (e: PointerEvent) => void;
}) {
  return (
    <span className="table-stars" role="group" aria-label={label}>
      {Array.from({ length: MAX_RATING }, (_, i) => (
        <button
          key={i}
          type="button"
          tabIndex={-1}
          aria-label={`${i + 1} ${i === 0 ? 'star' : 'stars'}`}
          aria-pressed={i < value}
          className={i < value ? 'on' : undefined}
          onPointerDown={onPress}
          onClick={() => onSet(i + 1 === value ? 0 : i + 1)}
        >
          ★
        </button>
      ))}
    </span>
  );
}

function Warning({ reason, address }: { reason: string; address: string }) {
  return (
    <span
      className="table-invalid"
      role="img"
      aria-label={`${address}: ${reason}`}
      title={reason}
    />
  );
}

/**
 * The look of each cell of the open sheet's tables, for the grid's panes: `undefined` for a
 * cell in none. `address` names the cell (`B3`), for the labels of its controls.
 */
export function useTableLook() {
  const editor = useEditor();
  const tables = useSheetTables();
  const { filter } = useSheetFilter();
  const palettes = new Map(
    tables.map((table) => [
      table.id,
      tablePalette(table.style.preset, tableColor(table), table.style.cleared),
    ]),
  );
  if (tables.length === 0) return () => undefined;

  return function look(
    row: number,
    col: number,
    cell: CellView | undefined,
    value: Value | undefined,
    address: string,
  ): TableLook | undefined {
    const table = tableAt(tables, row, col);
    if (table === undefined) return;
    const column = col - table.range.startCol;
    const color = tableColor(table);
    const palette = palettes.get(table.id);
    if (!palette) return;
    const name = columnLabel(table, column);
    const type = table.columns[column]?.columnType ?? { type: 'auto' };
    if (table.hasHeader && row === table.range.startRow) {
      return {
        className: 'table-cell table-header',
        style: {
          '--table-fill': palette.header,
          color: palette.headerText,
          borderBottom: palette.headerRule || undefined,
          fontWeight: palette.headerBold ? 600 : 'normal',
        } as CSSProperties,
        extra: (
          <>
            {table.style.filterButton !== false &&
            (!filter || !sameRange(filter.range, tableDataRange(table))) ? (
              <button
                type="button"
                className="table-filter-button"
                aria-label={`Filter column ${columnName(col)}`}
                aria-haspopup="dialog"
                onPointerDown={press(editor, row, col)}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  openFilterMenu(col, { x: box.left, y: box.bottom }, tableDataRange(table));
                }}
              >
                <FilterIcon state="none" />
              </button>
            ) : null}
            <button
              type="button"
              className="table-column-button"
              data-with-filter={table.style.filterButton !== false || undefined}
              aria-label={`${name} column`}
              aria-haspopup="menu"
              tabIndex={-1}
              onPointerDown={press(editor, row, col)}
              onClick={(e) =>
                openTablePopup({
                  kind: 'columnMenu',
                  table: table.id,
                  column,
                  at: anchorOf(e.currentTarget.parentElement ?? e.currentTarget),
                })
              }
            >
              <TypeGlyph type={type.type} />
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            </button>
          </>
        ),
      };
    }
    const total = table.style.totalRow && row === table.range.endRow;
    const band =
      !total &&
      ((table.style.showRowStripes !== false &&
        (row - dataStart(table)) % 2 === (table.style.preset ? 0 : 1)) ||
        (table.style.showColumnStripes && column % 2 === 0));
    const first = col === table.range.startCol;
    const last = col === table.range.endCol;
    const emphasized =
      (table.style.showFirstColumn && first) || (table.style.showLastColumn && last);
    const fill = total
      ? palette.total
      : emphasized && palette.column
        ? palette.column
        : band
          ? palette.band
          : palette.body;
    const verticalRule = palette.grid || (table.style.showColumnStripes && palette.stripeRule);
    const horizontalRule =
      palette.horizontal ||
      palette.grid ||
      (table.style.showRowStripes !== false && palette.stripeRule);
    const result: TableLook = {
      className: 'table-cell',
      style: {
        '--table-fill': fill,
        '--table-color': color,
        color: total
          ? palette.totalText
          : emphasized && palette.columnText
            ? palette.columnText
            : palette.text,
        borderRightColor:
          (last && palette.outlineSides ? palette.outline : verticalRule) || undefined,
        borderLeft:
          first && palette.outlineSides
            ? '1px solid ' + palette.outline
            : last && emphasized
              ? palette.edgeRule || undefined
              : undefined,
        borderRight: first && emphasized ? palette.edgeRule || undefined : undefined,
        borderBottomColor:
          (row === table.range.endRow ? palette.outline || horizontalRule : horizontalRule) ||
          undefined,
        fontWeight: total || emphasized ? 'bold' : undefined,
        borderTop: total ? palette.totalRule || undefined : undefined,
      } as CSSProperties,
    };
    if (total) {
      if (row === editor.selection.active.row && col === editor.selection.active.col)
        result.extra = <TotalCellMenu table={table} col={col} input={cell?.input ?? ''} />;
      return result;
    }
    const reason = invalidReason(type, value);
    if (reason !== undefined) {
      result.extra = <Warning reason={reason} address={address} />;
      return result;
    }
    const onPress = press(editor, row, col);
    switch (type.type) {
      case 'checkbox': {
        const checked = value?.type === 'bool' && value.value;
        result.content = (
          <Checkbox
            checked={checked}
            label={address}
            onPress={onPress}
            onToggle={() => toggleCheckboxes(editor, [{ row, col }])}
          />
        );
        break;
      }
      case 'rating': {
        const n = value?.type === 'number' ? value.value : 0;
        result.content = (
          <Stars
            value={n}
            label={address}
            onPress={onPress}
            onSet={(stars) =>
              editor.apply({ type: 'setCell', sheet: editor.sheet, row, col, input: String(stars) })
            }
          />
        );
        break;
      }
      case 'dropdown': {
        const option = optionOf(type, value);
        const text = value === undefined ? '' : valueText(value);
        result.content = (
          <span className="table-dropdown">
            <span className="table-dropdown-value">
              {text === '' ? null : (
                <span
                  className="table-chip"
                  style={{ background: option?.color ?? CHIP_COLORS.at(-1) }}
                >
                  {cell?.display ?? text}
                </span>
              )}
            </span>
            <button
              type="button"
              className="table-dropdown-button"
              aria-label={`${address} options`}
              aria-haspopup="listbox"
              tabIndex={-1}
              onPointerDown={onPress}
              onClick={(e) =>
                openTablePopup({
                  kind: 'picker',
                  table: table.id,
                  row,
                  col,
                  at: anchorOf(e.currentTarget.parentElement ?? e.currentTarget),
                })
              }
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
            </button>
          </span>
        );
        break;
      }
      default:
        break;
    }
    return result;
  };
}

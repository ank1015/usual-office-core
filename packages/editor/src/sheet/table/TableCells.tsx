// Table styling, column filters, totals and the display of existing typed values.

import type { CellView, TableView, Value } from '@usual-office/core/sheets';
import { type CSSProperties, type PointerEvent, type ReactNode, useMemo } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import { single } from '../gridSelection.ts';
import { toggleCheckboxes, useSheetTables } from './tableActions.ts';
import {
  CHIP_COLORS,
  dataStart,
  invalidReason,
  MAX_RATING,
  optionOf,
  tableAt,
  tableColor,
  valueText,
} from './tableModel.ts';
import {
  columnName,
  openFilterMenu,
  type SheetFilter,
  useSheetFilter,
} from '../filter/sheetFilter.ts';
import { FilterIcon } from '../filter/FilterMarks.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import { sameRange } from '../gridSelection.ts';
import { tableDataRange } from './tableTotals.ts';
import { tablePalette, themeAccents } from './tableStyles.ts';
import { TotalCellMenu } from './TotalCellMenu.tsx';
import { anchorOf, openTablePopup } from './tableStore.ts';
import { useLatest } from '../useLatest.ts';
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
function press(latest: () => Editor, row: number, col: number) {
  return (e: PointerEvent) => {
    const editor = latest();
    if (e.button !== 0 || editor.edit.get() !== undefined) return;
    e.preventDefault();
    e.stopPropagation();
    editor.setSelection(single({ row, col }));
    editor.focusGrid();
  };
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
export function useTableLook(rows: GridAxis) {
  // The editor as last drawn, for what the controls do when pressed: the look itself is kept
  // while the tables are the same, so that the grid's rows are not drawn again for nothing.
  const current = useEditor();
  const editor = useLatest(current);
  const tables = useSheetTables();
  const { filter } = useSheetFilter();
  // The workbook's theme colours, as one key: they come with the workbook.
  const { workbook } = current;
  const theme = useMemo(() => workbook.theme()?.join(' ') ?? '', [workbook]);
  return useMemo(
    () => tableLook(editor, tables, filter, rows, themeAccents(theme ? theme.split(' ') : null)),
    [editor, tables, filter, rows, theme],
  );
}

const NO_TABLE_LOOK = () => undefined;

function tableLook(
  editor: () => Editor,
  tables: TableView[],
  filter: SheetFilter['filter'],
  rows: GridAxis,
  accents: readonly string[],
) {
  if (tables.length === 0) return NO_TABLE_LOOK;
  const palettes = new Map(
    tables.map((table) => [
      table.id,
      tablePalette(table.style.preset, tableColor(table, accents), table.style.cleared, accents),
    ]),
  );

  /** `active`: whether the cell is the active cell. */
  return function look(
    row: number,
    col: number,
    cell: CellView | undefined,
    value: Value | undefined,
    address: string,
    active: boolean,
  ): TableLook | undefined {
    const table = tableAt(tables, row, col);
    if (table === undefined) return;
    const column = col - table.range.startCol;
    const color = tableColor(table, accents);
    const palette = palettes.get(table.id);
    if (!palette) return;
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
        extra:
          table.style.filterButton !== false &&
          (!filter || !sameRange(filter.range, tableDataRange(table))) ? (
            <button
              type="button"
              className="table-filter-button"
              aria-label={`Filter column ${columnName(col)}`}
              aria-haspopup="dialog"
              onPointerDown={press(editor, row, col)}
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                openFilterMenu(
                  editor(),
                  col,
                  { x: box.left, y: box.bottom },
                  tableDataRange(table),
                );
              }}
            >
              <FilterIcon state="none" />
            </button>
          ) : null,
      };
    }
    const total = table.style.totalRow && row === table.range.endRow;
    const firstData = dataStart(table);
    const visibleRow = rows.visibleBefore(row) - rows.visibleBefore(firstData);
    const band =
      !total &&
      ((table.style.showRowStripes !== false && visibleRow % 2 === (table.style.preset ? 0 : 1)) ||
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
      if (active)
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
            onToggle={() => toggleCheckboxes(editor(), [{ row, col }])}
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
              editor().apply({
                type: 'setCell',
                sheet: editor().sheet,
                row,
                col,
                input: String(stars),
              })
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
                openTablePopup(editor(), {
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

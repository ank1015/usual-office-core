import { memo } from 'react';
import { useEditor } from '../editor.tsx';
import { may } from '../protection/policy.ts';
// What a filter draws over the cells of a pane: the button in each of its header cells that
// opens that column's filter dropdown, as Excel's: a small square with a ⌄; a funnel beside it
// when the column is filtered, an arrow when the filter is sorted by it.

import { useSheetTables } from '../table/tableActions.ts';
import { tableAt } from '../table/tableModel.ts';
import { type GridPlacement } from '../GridMerges.tsx';
import { columnName, openFilterMenu, useFilterPopup, useSheetFilter } from './sheetFilter.ts';
import './filter.css';

const BUTTON = 17;
export const FILTER_BUTTON_ROOM = BUTTON + 2;

export function FilterIcon({ state }: { state: 'none' | 'filtered' | 'ascending' | 'descending' }) {
  return (
    <svg viewBox="0 0 13 13" width="13" height="13" aria-hidden="true">
      {state === 'filtered' ? (
        <path d="M1 2.5h7L5.5 5.5v4l-2 1v-5z" fill="none" stroke="currentColor" />
      ) : state === 'ascending' ? (
        <path d="M3.5 10.5v-8M1.5 4.5l2-2 2 2" fill="none" stroke="currentColor" />
      ) : state === 'descending' ? (
        <path d="M3.5 2.5v8M1.5 8.5l2 2 2-2" fill="none" stroke="currentColor" />
      ) : null}
      <path
        d={state === 'none' ? 'M3.5 5l3 3 3-3' : 'M8 8l2 2 2-2'}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const FilterMarks = memo(function FilterMarks(placement: GridPlacement) {
  const editor = useEditor();
  const { filter } = useSheetFilter();
  const tables = useSheetTables();
  const popup = useFilterPopup();
  if (filter === null) return null;
  const { range } = filter;
  const { window, rows, cols } = placement;
  const shown = {
    startRow: Math.max(range.startRow, window.startRow),
    endRow: Math.min(range.endRow, window.endRow),
    startCol: Math.max(range.startCol, window.startCol),
    endCol: Math.min(range.endCol, window.endCol),
  };
  if (shown.startRow > shown.endRow || shown.startCol > shown.endCol) return null;
  const header = range.startRow;
  const headerShown = shown.startRow === header && rows.size(header) > 0;
  const columns: number[] = [];
  if (headerShown) {
    for (let col = shown.startCol; col <= shown.endCol; col++) {
      const table = tableAt(tables, header, col);
      if (
        table &&
        table.range.startRow === header &&
        (!table.hasHeader || table.style.filterButton === false)
      )
        continue;
      if (cols.size(col) >= BUTTON) columns.push(col);
    }
  }
  const height = rows.size(header);
  const top = placement.top + rows.offset(header) + Math.max(0, (height - BUTTON) / 2);
  const filtered = new Set(filter.criteria.map((c) => c.column));
  return (
    <>
      {columns.map((col) => {
        const name = columnName(col);
        const on = filtered.has(col);
        const sorted = filter.sort?.column === col ? filter.sort : undefined;
        const state = on
          ? 'filtered'
          : sorted === undefined
            ? 'none'
            : sorted.ascending
              ? 'ascending'
              : 'descending';
        return (
          <button
            key={col}
            type="button"
            className="filter-button"
            disabled={!may(editor, 'useAutoFilter')}
            aria-label={`Filter column ${name}`}
            aria-description={
              on
                ? 'Filtered'
                : sorted === undefined
                  ? undefined
                  : sorted.ascending
                    ? 'Sorted ascending'
                    : 'Sorted descending'
            }
            aria-haspopup="dialog"
            aria-expanded={popup?.kind === 'menu' && popup.column === col}
            data-on={on}
            style={{
              left: placement.left + cols.offset(col + 1) - FILTER_BUTTON_ROOM,
              top,
              width: BUTTON,
              height: Math.min(BUTTON, height),
            }}
            // The grid would select under it, and the keyboard must stay on the cells.
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              const at = e.currentTarget.getBoundingClientRect();
              openFilterMenu(editor, col, { x: at.left, y: at.bottom });
            }}
          >
            <FilterIcon state={state} />
          </button>
        );
      })}
    </>
  );
});

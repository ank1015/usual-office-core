// Each table's name tab, above its top-left corner in the table's colour, as Sheets shows it:
// it opens the table's menu, and is where the table is renamed. Drawn over the grid's stage
// (over the column headers for a table in the first row), and only while the table's
// top-left corner is in view.

import { useRef } from 'react';

import type { FrozenArea, GridAxis } from '../gridGeometry.ts';
import { COLUMN_HEADER, ROW_HEADER } from '../gridGeometry.ts';
import { useEditor } from '../editor.tsx';
import type { useGridViewport } from '../useGridViewport.ts';
import { useSheetTables } from './tableActions.ts';
import { tableColor } from './tableModel.ts';
import { anchorOf, openTablePopup, setRenaming, useTableStore } from './tableStore.ts';

/** The tab's height, in the grid's pixels. */
const TAB_HEIGHT = 20;

export function TableTabs({
  rows,
  cols,
  view,
  frozen,
}: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
  frozen: FrozenArea;
}) {
  const editor = useEditor();
  const tables = useSheetTables();
  const { renaming } = useTableStore();
  const { x, y } = view;
  return tables.map((table) => {
    const { startRow, startCol } = table.range;
    if (startRow >= rows.count || startCol >= cols.count) return null;
    if (rows.isHidden(startRow) || cols.isHidden(startCol)) return null;
    const rowFrozen = startRow < frozen.rows;
    const colFrozen = startCol < frozen.columns;
    const top = COLUMN_HEADER + rows.offset(startRow) + y.native - (rowFrozen ? 0 : y.logical);
    const left = ROW_HEADER + cols.offset(startCol) + x.native - (colFrozen ? 0 : x.logical);
    const minTop = y.native + COLUMN_HEADER + (rowFrozen ? 0 : frozen.height);
    const minLeft = x.native + ROW_HEADER + (colFrozen ? 0 : frozen.width);
    if (top < minTop || left < minLeft || top > y.native + y.size || left > x.native + x.size)
      return null;
    const color = tableColor(table);

    function finish(name: string | undefined) {
      setRenaming(undefined);
      if (name !== undefined && name.trim() !== '' && name.trim() !== table.name)
        editor.apply({ type: 'renameTable', table: table.id, name: name.trim() });
      editor.focusGrid();
    }

    return (
      <div
        key={table.id}
        className="table-tab"
        style={{ left, top: top - TAB_HEIGHT, height: TAB_HEIGHT, background: color }}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
      >
        {renaming === table.id ? (
          <NameField name={table.name} onDone={finish} />
        ) : (
          <button
            type="button"
            aria-description={
              [table.style.altTitle, table.style.altText].filter(Boolean).join('. ') || undefined
            }
            aria-haspopup="menu"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) =>
              openTablePopup({ kind: 'tableMenu', table: table.id, at: anchorOf(e.currentTarget) })
            }
          >
            {table.name}
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </button>
        )}
      </div>
    );
  });
}

/** The tab's name, being edited: Enter or leaving it renames, Escape keeps the name. */
function NameField({ name, onDone }: { name: string; onDone: (name: string | undefined) => void }) {
  const done = useRef(false);
  const end = (value: string | undefined) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      aria-label="Table name"
      defaultValue={name}
      autoFocus
      size={Math.max(4, name.length + 1)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => end(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        end(e.key === 'Enter' ? e.currentTarget.value : undefined);
      }}
    />
  );
}

import type { PointerEvent } from 'react';
import { useRef } from 'react';
import { useDocState } from '../docState.ts';
import { pixels } from '../pages.ts';
import { runTable } from './actions.ts';
import { cellCaret, selectBand, insertBand } from './commands.ts';
import type { TableGrid, CellPosition } from './grid.ts';
import { ColumnBorder } from './ColumnBorder.tsx';

export function Handles({
  grid,
  p,
  focus,
}: {
  grid: TableGrid;
  p: CellPosition;
  focus: () => void;
}) {
  const docState = useDocState();
  const { table } = grid;
  const lastRow = table.rows.length - 1;
  const lastCol = table.columns.length - 1;
  function selector(label: string, cls: string, band: 'Table' | 'Row' | 'Column') {
    return (
      <button
        type="button"
        aria-label={label}
        data-drag-table={cls === 'doc-table-corner' ? table.id : undefined}
        className={'doc-table-selector ' + cls}
        contentEditable={false}
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          docState.view().finder?.select(selectBand(grid, p, band));
          focus();
        }}
      />
    );
  }
  return (
    <>
      {p.row === 0 && p.col === 0 && selector('Select table', 'doc-table-corner', 'Table')}
      {p.col === 0 && selector('Select row ' + (p.row + 1), 'doc-row-selector', 'Row')}
      {p.row === 0 && selector('Select column ' + (p.col + 1), 'doc-column-selector', 'Column')}
      {((p.col === 0 && p.bottom <= lastRow) || (p.row === 0 && p.right <= lastCol)) &&
        (['row', 'column'] as const).map((axis) => {
          if (axis === 'row' ? p.col !== 0 || p.bottom > lastRow : p.row !== 0 || p.right > lastCol)
            return null;
          return (
            <button
              key={axis}
              className={'doc-table-plus ' + axis}
              type="button"
              aria-label={
                axis === 'row' ? 'Insert row after ' + p.bottom : 'Insert column after ' + p.right
              }
              tabIndex={-1}
              contentEditable={false}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                runTable((index, _selection, doc) =>
                  insertBand(axis === 'row' ? 'Below' : 'Right')(index, cellCaret(p.cell), doc),
                );
                focus();
              }}
            />
          );
        })}
      <ColumnBorder table={table} column={p.right - 1} />
      <SizeHandle grid={grid} row={p.bottom - 1} />
      {p.right === lastCol + 1 && p.bottom === lastRow + 1 && <SizeHandle grid={grid} />}
    </>
  );
}

type Drag = { x: number; y: number; scale: number; width: number; heights: Map<string, number> };
function SizeHandle({ grid, row }: { grid: TableGrid; row?: number }) {
  const docState = useDocState();
  const drag = useRef<Drag | undefined>(undefined);
  const { table } = grid;
  function startResize(e: PointerEvent<HTMLSpanElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    const body = el.closest('[role=textbox]');
    const box = el.closest('table')?.getBoundingClientRect();
    if (!body || !box) return;
    const scale = pixels(docState.view().zoom / 100);
    const heights = new Map<string, number>();
    for (const tr of body.querySelectorAll<HTMLElement>('tr[data-doc-row]')) {
      const id = tr.dataset['docRow'];
      if (id) heights.set(id, tr.getBoundingClientRect().height / scale);
    }
    drag.current = { x: e.clientX, y: e.clientY, scale, width: box.width / scale, heights };
    el.setPointerCapture(e.pointerId);
  }
  function finish(e: PointerEvent<HTMLSpanElement>) {
    const from = drag.current;
    drag.current = undefined;
    if (!from) return;
    const dx = (e.clientX - from.x) / from.scale,
      dy = (e.clientY - from.y) / from.scale;
    if (!dy && (row !== undefined || !dx)) return;
    runTable((index, selection) => {
      const live = index.tables.get(table.id)?.table;
      if (!live || !live.rows.every((r) => from.heights.has(r.id))) return;
      const total = live.rows.reduce((sum, r) => sum + (from.heights.get(r.id) ?? 0), 0);
      const sum = live.columns.reduce((a, b) => a + b, 0);
      const columns =
        row === undefined
          ? live.columns.map((w) => Math.max(12, (w * (from.width + dx)) / sum))
          : live.columns;
      const rows = live.rows.map((r) => {
        if (row !== undefined && r.id !== table.rows[row]?.id) return r;
        const height = from.heights.get(r.id) ?? 0;
        return {
          ...r,
          height: Math.max(1, row === undefined ? height * (1 + dy / total) : height + dy),
        };
      });
      return {
        ops: [{ type: 'restoreDocTable', table: { ...live, columns, rows } }],
        selection,
      };
    });
  }
  return (
    <span
      role="separator"
      aria-label={row === undefined ? 'Resize table' : 'Resize row ' + (row + 1)}
      aria-orientation="horizontal"
      contentEditable={false}
      className={row === undefined ? 'doc-table-resize' : 'doc-row-border'}
      onPointerDown={startResize}
      onPointerUp={finish}
      onLostPointerCapture={(e) => {
        drag.current = undefined;
        e.currentTarget.style.translate = '';
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (!start) return;
        const zoom = start.scale / pixels(1);
        const dx = row === undefined ? (e.clientX - start.x) / zoom : 0;
        e.currentTarget.style.translate = `${dx}px ${(e.clientY - start.y) / zoom}px`;
      }}
    />
  );
}

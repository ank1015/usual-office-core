// What the fill handle draws: the handle itself, on the selection's bottom-right cell, and while
// dragging, in each pane of the grid, the dashed outline of what will be filled and the shade
// over what will be cleared. Each pane draws its own part, clipped by it.

import type { Range } from '@usual-office/core/sheets';

import type { PaneColumn, PaneRow } from '../GridWindow.tsx';
import { useEditor } from '../editor.tsx';
import { flashFill } from '../ribbon/data/duplicates.tsx';
import { MenuButton } from '../../editor/ribbon/controls.tsx';
import type { FillHandle, FillOption } from './useFillHandle.ts';
import './fill.css';

/** How far past a pane's drawn cells a side may go: out of sight there. */
const PAST = 3;

/** Where a range is in a pane, from the rows and columns it draws; `undefined` if not in it. */
export function paneRect(range: Range, rows: PaneRow[], cols: PaneColumn[]) {
  const r = rows.filter(({ index }) => index >= range.startRow && index <= range.endRow);
  const c = cols.filter(({ index }) => index >= range.startCol && index <= range.endCol);
  const top = r[0];
  const bottom = r.at(-1);
  const left = c[0];
  const right = c.at(-1);
  if (!top || !bottom || !left || !right) return;
  // A side beyond what the pane draws (in another pane, or scrolled away) is not drawn here.
  const y0 = range.startRow < top.index ? top.top - PAST : top.top;
  const y1 = bottom.top + bottom.size + (range.endRow > bottom.index ? PAST : 0);
  const x0 = range.startCol < left.index ? left.left - PAST : left.left;
  const x1 = right.left + right.size + (range.endCol > right.index ? PAST : 0);
  return { top: y0, left: x0, width: x1 - x0, height: y1 - y0 };
}

export function FillMarks({
  fill,
  rowItems,
  colItems,
}: {
  fill: FillHandle;
  rowItems: PaneRow[];
  colItems: PaneColumn[];
}) {
  const editor = useEditor();
  const { target, cleared } = fill;
  const outline = target && paneRect(target, rowItems, colItems);
  const shade = cleared && paneRect(cleared, rowItems, colItems);
  const row = rowItems.find(({ index }) => index === fill.corner?.row);
  const col = colItems.find(({ index }) => index === fill.corner?.col);
  return (
    <>
      {fill.options && row && col ? (
        <div
          className="fill-options"
          style={{
            top: row === rowItems.at(-1) ? row.top - 30 : row.top + row.size + 4,
            left: col === colItems.at(-1) ? col.left + col.size - 40 : col.left + col.size + 2,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <MenuButton
            label="Auto Fill Options"
            icon="data:arrow-down"
            menu={() => [
              ...(
                [
                  ['Copy Cells', 'copy'],
                  ['Fill Series', 'series'],
                  ['Fill Formatting Only', 'formatting'],
                  ['Fill Without Formatting', 'keep'],
                ] satisfies [string, FillOption][]
              ).map(([label, option]) => ({
                label,
                run: () => fill.options?.(option),
              })),
              { type: 'divider' },
              { label: 'Flash Fill', icon: 'data:flash-fill', run: () => flashFill(editor) },
            ]}
          />
        </div>
      ) : null}
      {shade ? <div className="fill-cleared" style={shade} /> : null}
      {outline ? (
        <div role="img" aria-label="Cells to fill" className="fill-outline" style={outline} />
      ) : null}
    </>
  );
}

/**
 * The handle, drawn inside the selection's bottom-right cell (so in the pane that holds it),
 * over its corner: it is part of that cell, which a click on the corner still reaches.
 */
export function FillHandleMark({ fill, row, col }: { fill: FillHandle; row: number; col: number }) {
  if (fill.corner?.row !== row || fill.corner.col !== col) return null;
  return (
    <div
      role="button"
      aria-label="Fill handle"
      className="fill-handle"
      onPointerDown={fill.start}
      onDoubleClick={fill.fillDown}
    />
  );
}

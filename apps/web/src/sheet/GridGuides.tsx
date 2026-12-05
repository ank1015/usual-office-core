// What is drawn over the whole view, fixed in it: the frozen dividers (dragged from the headers
// to freeze more or fewer rows and columns) and the guide line of a resize.

import { type PointerEvent, type RefObject, useState } from 'react';

import {
  boundaryAt,
  clamp,
  COLUMN_HEADER,
  type FrozenArea,
  type GridAxis,
  ROW_HEADER,
} from './gridGeometry.ts';
import type { Dimension } from './gridSelection.ts';
import type { Resizing } from './useGridResize.ts';

/** The engine freezes at most 100 rows and 100 columns. */
const MAX_FROZEN = 100;
/** The divider's thickness, in pixels. */
const DIVIDER = 2;
const HANDLE = 4;

type View = { x: { logical: number; size: number }; y: { logical: number; size: number } };

type Props = {
  rows: GridAxis;
  cols: GridAxis;
  view: View;
  frozen: FrozenArea;
  grid: RefObject<HTMLDivElement | null>;
  resizing: Resizing | undefined;
  /** The scale the grid is drawn at: the pointer moves in window pixels. */
  zoom: number;
  headings: boolean;
  rtl: boolean;
  onFreeze: (axis: Dimension, count: number) => void;
};

export function GridGuides({
  rows,
  cols,
  view,
  frozen,
  grid,
  resizing,
  zoom,
  headings,
  rtl,
  onFreeze,
}: Props) {
  // Where a divider being dragged is, along its axis, in view pixels.
  const [moving, setMoving] = useState<{ axis: Dimension; at: number }>();
  const { x, y } = view;
  const rowHeader = headings ? ROW_HEADER : 0;
  const columnHeader = headings ? COLUMN_HEADER : 0;

  function startFreeze(e: PointerEvent, axis: Dimension) {
    if (e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    e.preventDefault();
    const element = grid.current;
    if (!element) return;
    const pointer = e.pointerId;
    const header = axis === 'col' ? rowHeader : columnHeader;
    const size = axis === 'col' ? x.size : y.size;
    const place = (ev: { clientX: number; clientY: number }) => {
      const rect = element.getBoundingClientRect();
      const at =
        (axis === 'col'
          ? (rtl ? rect.right - ev.clientX : ev.clientX - rect.left) - element.clientLeft
          : ev.clientY - rect.top - element.clientTop) / zoom;
      // Not past the view: what is frozen must fit in it.
      return clamp(at, header, Math.max(header, size - 1));
    };
    setMoving({ axis, at: place(e) });
    const move = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId === pointer) setMoving({ axis, at: place(ev) });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setMoving(undefined);
    };
    const up = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      stop();
      const along = axis === 'col' ? cols : rows;
      const count = boundaryAt(
        along,
        place(ev) - header,
        axis === 'col' ? x.logical : y.logical,
        axis === 'col' ? frozen.width : frozen.height,
      );
      const was = axis === 'col' ? frozen.columns : frozen.rows;
      const next = Math.min(count, MAX_FROZEN);
      if (next !== was) onFreeze(axis, next);
    };
    const cancel = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId === pointer) stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  const colEdge = rowHeader + frozen.width;
  const rowEdge = columnHeader + frozen.height;
  const colLine = colEdge - DIVIDER / 2;
  const rowLine = rowEdge - DIVIDER / 2;
  // With nothing frozen, the handles stay inside the corner, clear of any unhide arrows.
  const colHandle = colEdge - (frozen.columns > 0 ? HANDLE / 2 : HANDLE);
  const rowHandle = rowEdge - (frozen.rows > 0 ? HANDLE / 2 : HANDLE);

  return (
    <div className="grid-guides">
      {frozen.columns > 0 ? (
        <div
          className="grid-divider grid-divider-col"
          style={{ left: colLine, width: DIVIDER, height: y.size }}
        />
      ) : null}
      {frozen.rows > 0 ? (
        <div
          className="grid-divider grid-divider-row"
          style={{ top: rowLine, height: DIVIDER, width: x.size }}
        />
      ) : null}
      {headings && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Frozen columns"
            className="grid-freeze-handle grid-freeze-col"
            data-dragging={moving?.axis === 'col'}
            style={{ left: colHandle, width: HANDLE, height: columnHeader }}
            onPointerDown={(e) => startFreeze(e, 'col')}
          />
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Frozen rows"
            className="grid-freeze-handle grid-freeze-row"
            data-dragging={moving?.axis === 'row'}
            style={{ top: rowHandle, height: HANDLE, width: rowHeader }}
            onPointerDown={(e) => startFreeze(e, 'row')}
          />
        </>
      )}
      {moving?.axis === 'col' ? (
        <div
          className="grid-divider grid-divider-moving"
          style={{ left: moving.at - DIVIDER / 2, width: DIVIDER, height: y.size }}
        />
      ) : null}
      {moving?.axis === 'row' ? (
        <div
          className="grid-divider grid-divider-moving"
          style={{ top: moving.at - DIVIDER / 2, height: DIVIDER, width: x.size }}
        />
      ) : null}
      {resizing?.axis === 'col' ? (
        <div
          className="grid-resize-guide"
          style={{ left: resizing.edge + resizing.size - 1, width: 2, height: y.size }}
        />
      ) : null}
      {resizing?.axis === 'row' ? (
        <div
          className="grid-resize-guide"
          style={{ top: resizing.edge + resizing.size - 1, height: 2, width: x.size }}
        />
      ) : null}
    </div>
  );
}

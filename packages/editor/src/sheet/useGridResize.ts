import { type PointerEvent as ReactPointerEvent, useState } from 'react';

import { clamp } from './gridGeometry.ts';
import type { Dimension } from './gridSelection.ts';

/** The engine's limits for a row's height and a column's width, in pixels. */
export const MIN_SIZE = 2;
export const MAX_SIZE = 2000;

/** A resize being dragged: `edge` is the row's or column's leading edge, in view pixels. */
export type Resizing = { axis: Dimension; index: number; edge: number; size: number };

/**
 * Dragging a header's edge: the size follows the pointer (shown by a guide line) and is set when
 * the pointer is released, if it changed.
 */
export function useGridResize(
  onResize: (axis: Dimension, index: number, size: number) => void,
  zoom = 1,
  rtl = false,
) {
  const [resizing, setResizing] = useState<Resizing>();

  function start(e: ReactPointerEvent, axis: Dimension, index: number, edge: number, size: number) {
    if (e.button !== 0 || !e.isPrimary) return;
    // Not a selection: the grid's own pointer handling must not see it.
    e.stopPropagation();
    e.preventDefault();
    const pointer = e.pointerId;
    const from = axis === 'col' ? e.clientX : e.clientY;
    let current = size;
    setResizing({ axis, index, edge, size });

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const to = axis === 'col' ? ev.clientX : ev.clientY;
      // The pointer moves in window pixels; the grid is drawn scaled by the zoom.
      current = clamp(
        Math.round(size + ((to - from) * (axis === 'col' && rtl ? -1 : 1)) / zoom),
        MIN_SIZE,
        MAX_SIZE,
      );
      setResizing({ axis, index, edge, size: current });
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setResizing(undefined);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      move(ev);
      stop();
      if (current !== size) onResize(axis, index, current);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointer) stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  return { resizing, start };
}

export type GridResize = ReturnType<typeof useGridResize>;

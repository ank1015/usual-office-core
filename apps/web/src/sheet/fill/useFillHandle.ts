// The fill handle's gestures: dragged, it fills the cells it is dragged over (shown by a dashed
// outline until it is let go); double-clicked, it fills down as far as the data beside goes.

import type { CellRef, Range } from '@usual-office/core/sheets';
import { type MouseEvent, type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';

import { useAutoScroll } from '../autoScroll.ts';
import type { Editor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import type { SelectionKind } from '../gridSelection.ts';
import { clearedBy, fillDownTarget, fillTarget, fillTo } from './fill.ts';

type Hit = (clientX: number, clientY: number) => { at: CellRef; kind: SelectionKind } | undefined;

export type FillHandle = {
  /** The cell at whose bottom-right corner the handle is drawn; `undefined` when it is not. */
  corner: CellRef | undefined;
  /** While dragging: what will be filled, and the cells that will be cleared. */
  target: Range | undefined;
  cleared: Range | undefined;
  start: (e: ReactPointerEvent) => void;
  fillDown: (e: MouseEvent) => void;
};

export function useFillHandle(
  editor: Editor,
  hit: Hit,
  rows: GridAxis,
  cols: GridAxis,
  editing: boolean,
  grid: () => HTMLElement | null,
): FillHandle {
  const [drag, setDrag] = useState<{ source: Range; target: Range }>();
  // The drag's move to a place in the cells; dragged past the grid's edge, the grid scrolls.
  const moveTo = useRef<(clientX: number, clientY: number) => void>(undefined);
  const scroller = useAutoScroll(grid, editor.zoom, (inside) =>
    moveTo.current?.(inside.x, inside.y),
  );
  const { prior, last } = editor.selection;
  // Sheets shows it for one range only, and not while a cell is edited.
  const endRow = rows.shown(last.endRow, -1);
  const endCol = cols.shown(last.endCol, -1);
  const corner =
    prior.length > 0 || editing || endRow === undefined || endCol === undefined
      ? undefined
      : { row: endRow, col: endCol };

  function start(e: ReactPointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return;
    // Not a selection: the grid's own pointer handling must not see it.
    e.stopPropagation();
    e.preventDefault();
    const pointer = e.pointerId;
    const source = last;
    let target = source;
    setDrag({ source, target });

    moveTo.current = (clientX, clientY) => {
      const found = hit(clientX, clientY);
      if (found?.kind !== 'cell') return;
      target = fillTarget(source, found.at);
      setDrag({ source, target });
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === pointer) scroller.move(ev.clientX, ev.clientY);
    };
    const stop = () => {
      scroller.stop();
      moveTo.current = undefined;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      setDrag(undefined);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      move(ev);
      stop();
      // Ctrl (⌘, or Option on a Mac) held when letting go turns counting on or off.
      fillTo(editor, target, { series: true, toggle: ev.ctrlKey || ev.metaKey || ev.altKey });
      editor.focusGrid();
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointer) stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }

  function fillDown(e: MouseEvent) {
    // Not the grid's double-click, which edits the cell.
    e.stopPropagation();
    const target = fillDownTarget(editor.view, last);
    if (target !== undefined) fillTo(editor, target, { series: true });
    editor.focusGrid();
  }

  return {
    corner,
    target: drag?.target,
    cleared: drag === undefined ? undefined : clearedBy(drag.source, drag.target),
    start,
    fillDown,
  };
}

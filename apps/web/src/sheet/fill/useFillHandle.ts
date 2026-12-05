// The fill handle's gestures: dragged, it fills the cells it is dragged over (shown by a dashed
// outline until it is let go); double-clicked, it fills down as far as the data beside goes.

import type { CellRef, Op, Range } from '@usual-office/core/sheets';
import { type MouseEvent, type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';

import { useAutoScroll } from '../autoScroll.ts';
import type { Editor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import { sameRange, type SelectionKind } from '../gridSelection.ts';
import { linksOf } from '../links/links.ts';
import { clearedBy, fillDownTarget, fillOps, fillTarget, fillTo } from './fill.ts';

import type { FillMode } from './series.ts';

export type FillOption = 'copy' | 'series' | 'formatting' | 'keep';

type LastFill = {
  group: string;
  version: number;
  target: Range;
  reverse: Op[];
  make: (mode: FillMode) => Op[];
  mode: FillMode;
};

type Hit = (clientX: number, clientY: number) => { at: CellRef; kind: SelectionKind } | undefined;

export type FillHandle = {
  /** The cell at whose bottom-right corner the handle is drawn; `undefined` when it is not. */
  corner: CellRef | undefined;
  /** While dragging: what will be filled, and the cells that will be cleared. */
  target: Range | undefined;
  cleared: Range | undefined;
  start: (e: ReactPointerEvent) => void;
  fillDown: (e: MouseEvent) => void;
  options: ((option: FillOption) => void) | undefined;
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
  const [lastFill, setLastFill] = useState<LastFill>();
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
    setLastFill(undefined);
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
      const mode = { series: true, toggle: ev.ctrlKey || ev.metaKey || ev.altKey };
      if (clearedBy(source, target) !== undefined) {
        fillTo(editor, target, mode);
      } else if (!sameRange(source, target)) {
        const group = crypto.randomUUID();
        const { sheet, view, version } = editor;
        const links = linksOf(editor);
        const filled = target;
        fillTo(editor, filled, mode, {
          group,
          onApplied: (reverse) =>
            setLastFill({
              group,
              version: version + 1,
              target: filled,
              reverse,
              mode,
              make: (option) => fillOps(sheet, view, source, filled, option, links),
            }),
        });
      }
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

  function applyOption(option: FillOption) {
    if (!lastFill || lastFill.version !== editor.version) return;
    const { group, make, reverse, mode } = lastFill;
    const next: FillMode =
      option === 'copy'
        ? { series: false }
        : option === 'series'
          ? { series: true, countSingle: true }
          : {
              series: mode.series,
              toggle: mode.toggle,
              countSingle: mode.countSingle,
              format: option === 'formatting' ? 'only' : 'keep',
            };
    if (editor.apply([...reverse, ...make(next)], { group })) {
      setLastFill({ ...lastFill, mode: next, version: editor.version + 1 });
    }
    editor.focusGrid();
  }

  return {
    corner,
    options:
      corner && lastFill?.version === editor.version && last === lastFill.target
        ? applyOption
        : undefined,
    target: drag?.target,
    cleared: drag === undefined ? undefined : clearedBy(drag.source, drag.target),
    start,
    fillDown,
  };
}

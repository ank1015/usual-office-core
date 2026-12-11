// The fill handle's gestures: dragged, it fills the cells it is dragged over (shown by a dashed
// outline until it is let go); double-clicked, it fills down as far as the data beside goes.

import type { CellRef, Op, Range } from '@usual-office/core/sheets';
import {
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useAutoScroll } from '../autoScroll.ts';
import type { Editor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import { sameRange, type SelectionKind } from '../gridSelection.ts';
import { linksOf } from '../links/links.ts';
import { useLatest } from '../useLatest.ts';
import { clearedBy, fillDownTarget, fillOps, fillTarget, fillTo } from './fill.ts';

import type { FillMode } from './series.ts';

export type FillOption = 'copy' | 'series' | 'formatting' | 'keep';

type LastFill = {
  group: string;
  version: number;
  target: Range;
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
  rect?: () => DOMRect | undefined,
): FillHandle {
  const [drag, setDrag] = useState<{ source: Range; target: Range }>();
  const [lastFill, setLastFill] = useState<LastFill>();
  // The drag's move to a place in the cells; dragged past the grid's edge, the grid scrolls.
  const moveTo = useRef<(clientX: number, clientY: number) => void>(undefined);
  const scroller = useAutoScroll(
    grid,
    editor.zoom,
    (inside) => moveTo.current?.(inside.x, inside.y),
    rect,
  );
  const { prior, last } = editor.selection;
  // Sheets shows it for one range only, and not while a cell is edited.
  const endRow = rows.shown(last.endRow, -1);
  const endCol = cols.shown(last.endCol, -1);
  const showCorner = prior.length === 0 && !editing && endRow !== undefined && endCol !== undefined;
  const corner = useMemo(
    () => (showCorner ? { row: endRow, col: endCol } : undefined),
    [showCorner, endRow, endCol],
  );
  const latest = useLatest({ editor, hit, last, lastFill, scroller });

  const start = useCallback(
    (e: ReactPointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return;
      // Not a selection: the grid's own pointer handling must not see it.
      e.stopPropagation();
      e.preventDefault();
      setLastFill(undefined);
      const pointer = e.pointerId;
      const source = latest().last;
      let target = source;
      setDrag({ source, target });

      moveTo.current = (clientX, clientY) => {
        const found = latest().hit(clientX, clientY);
        if (found?.kind !== 'cell') return;
        target = fillTarget(source, found.at);
        setDrag({ source, target });
      };
      const move = (ev: PointerEvent) => {
        if (ev.pointerId === pointer) latest().scroller.move(ev.clientX, ev.clientY);
      };
      const stop = () => {
        latest().scroller.stop();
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
        const currentEditor = latest().editor;
        // Ctrl (⌘, or Option on a Mac) held when letting go turns counting on or off.
        const mode = { series: true, toggle: ev.ctrlKey || ev.metaKey || ev.altKey };
        if (clearedBy(source, target) !== undefined) {
          fillTo(currentEditor, target, mode);
        } else if (!sameRange(source, target)) {
          const group = crypto.randomUUID();
          const { sheet, view, version } = currentEditor;
          const links = linksOf(currentEditor);
          const filled = target;
          if (fillTo(currentEditor, filled, mode, { group })) {
            setLastFill({
              group,
              version: version + 1,
              target: filled,
              mode,
              make: (option) => fillOps(sheet, view, source, filled, option, links),
            });
          }
        }
        currentEditor.focusGrid();
      };
      const cancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointer) stop();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
    },
    [latest],
  );

  const fillDown = useCallback(
    (e: MouseEvent) => {
      // Not the grid's double-click, which edits the cell.
      e.stopPropagation();
      const { editor: currentEditor, last: currentLast } = latest();
      const target = fillDownTarget(currentEditor.view, currentLast);
      if (target !== undefined) fillTo(currentEditor, target, { series: true });
      currentEditor.focusGrid();
    },
    [latest],
  );

  const applyOption = useCallback(
    (option: FillOption) => {
      const { editor: currentEditor, lastFill: currentLastFill } = latest();
      if (!currentLastFill || currentLastFill.version !== currentEditor.version) return;
      const { group, make, mode } = currentLastFill;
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
      if (currentEditor.apply(make(next), { group, replaceGroup: true })) {
        setLastFill({ ...currentLastFill, mode: next, version: currentEditor.version + 1 });
      }
      currentEditor.focusGrid();
    },
    [latest],
  );

  const hasOptions = Boolean(
    corner && lastFill?.version === editor.version && last === lastFill.target,
  );
  const target = drag?.target;
  const cleared = useMemo(
    () => (drag === undefined ? undefined : clearedBy(drag.source, drag.target)),
    [drag],
  );

  return useMemo<FillHandle>(
    () => ({
      corner,
      options: hasOptions ? applyOption : undefined,
      target,
      cleared,
      start,
      fillDown,
    }),
    [corner, hasOptions, applyOption, target, cleared, start, fillDown],
  );
}

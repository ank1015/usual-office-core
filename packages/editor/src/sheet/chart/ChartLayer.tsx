// The charts over the grid, drawn whole above the cells whatever pane their anchor is in. A
// chart anchored in the scrolling cells scrolls with them, under the frozen rows and columns; a
// chart anchored in frozen rows (or columns) stays put that way while the rest scrolls, over
// the scrolling cells. Each layer is placed so that the browser scrolls it natively, and is
// scaled with the stage.
// A chart is selected by clicking it: a frame with handles to resize it, dragging it moves it,
// Delete removes it, and its "⋮" menu edits, deletes or downloads it.

import type { ChartAnchor } from '@usual-office/core/sheets';
import { type PointerEvent, type KeyboardEvent, memo, useEffect, useRef, useState } from 'react';

import { useAutoScroll } from '../autoScroll.ts';
import { useEditor } from '../editor.tsx';
import { COLUMN_HEADER, type GridAxis, ROW_HEADER } from '../gridGeometry.ts';
import { useObjectMenu } from '../ribbon/insert/ObjectMenu.tsx';
import { copyChart, pasteChart } from './chartClipboard.ts';
import { usePanel } from '../panels.ts';
import { ChartMenu } from './ChartMenu.tsx';
import {
  CHART_UI,
  editChart,
  chartRangePicking,
  leaveChart,
  revealed,
  selectChart,
  useSelectedChart,
} from './chartStore.ts';
import { hasDataTable } from './look.ts';
import { ChartSvg, type Hover } from './ChartSvg.tsx';
import { InsertChartSvg } from './InsertChartSvg.tsx';
import { type ChartView, useCharts } from './useCharts.ts';
import './chart.css';
import { inEditor } from '../scope.ts';
import { eventElement } from '../../shadow.ts';

/** The smallest a chart is made by resizing, in pixels. */
const MIN_SIZE = 40;
/** How far the pointer moves before a press on a chart becomes a drag. */
const DRAG_START = 3;
const NUDGE: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowUp: [0, -1],
  ArrowRight: [1, 0],
  ArrowDown: [0, 1],
};

type Layer = 'scrolling' | 'top' | 'left' | 'corner';

/** The layer a chart is drawn in: by whether its anchor is in the frozen rows and columns. */
function layerOf(anchor: ChartAnchor, frozenRows: number, frozenColumns: number): Layer {
  const top = anchor.row < frozenRows;
  const left = anchor.col < frozenColumns;
  if (top) return left ? 'corner' : 'top';
  return left ? 'left' : 'scrolling';
}

/**
 * The grid's charts, in layers: `scrolling` goes in the sheet's object stack with the drawings
 * (over the main pane's cells, under the frozen panes); `frozen` goes first in the stage, over every pane but under the
 * headers.
 */
/** Kept while the view and the axes are the same: typing in a cell draws no chart again. */
export const ChartLayers = memo(function ChartLayers({
  part,
  rows,
  cols,
  scrolledX,
  scrolledY,
  frozenRows,
  frozenColumns,
}: {
  part: 'scrolling' | 'frozen';
  rows: GridAxis;
  cols: GridAxis;
  scrolledX: number;
  scrolledY: number;
  frozenRows: number;
  frozenColumns: number;
}) {
  const views = useCharts();
  if (views.length === 0) return null;
  // Where the sheet's top-left corner is in each layer: the scrolling ones are placed in the
  // stage, the frozen ones in a box stuck at the top (or left) of the cells.
  const origins: Record<Layer, [number, number]> = {
    scrolling: [scrolledX, scrolledY],
    top: [scrolledX, 0],
    left: [0, scrolledY],
    corner: [0, 0],
  };
  const layers: Layer[] = part === 'scrolling' ? ['scrolling'] : ['top', 'left', 'corner'];
  return layers.map((layer) => {
    const shown = views.filter((v) => layerOf(v.chart.anchor, frozenRows, frozenColumns) === layer);
    if (shown.length === 0) return null;
    const [ox, oy] = origins[layer];
    return (
      <div key={layer} className={`chart-layer chart-layer-${layer}`}>
        {shown.map((v) => (
          <ChartFrame key={v.chart.id} view={v} rows={rows} cols={cols} x={ox} y={oy} />
        ))}
      </div>
    );
  });
});

type Box = { x: number; y: number; width: number; height: number };
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Gesture = {
  pointer: number;
  edge: Edge | 'move';
  startX: number;
  startY: number;
  /** The grid's scroll at the start, in screen pixels: dragged past its edge, it scrolls. */
  scrollX: number;
  scrollY: number;
  moved: boolean;
};

const EDGE_NAMES: Record<Edge, string> = {
  nw: 'from the top left',
  n: 'from the top',
  ne: 'from the top right',
  e: 'from the right',
  se: 'from the bottom right',
  s: 'from the bottom',
  sw: 'from the bottom left',
  w: 'from the left',
};
const EDGES = Object.keys(EDGE_NAMES) as Edge[];

/** A box moved, or resized from an edge, by a pointer's travel. */
function moved(box: Box, edge: Edge | 'move', dx: number, dy: number): Box {
  if (edge === 'move') return { ...box, x: Math.max(0, box.x + dx), y: Math.max(0, box.y + dy) };
  let { x, y, width, height } = box;
  if (edge.includes('e')) width = Math.max(MIN_SIZE, width + dx);
  if (edge.includes('s')) height = Math.max(MIN_SIZE, height + dy);
  if (edge.includes('w')) {
    const right = x + width;
    x = Math.max(0, Math.min(x + dx, right - MIN_SIZE));
    width = right - x;
  }
  if (edge.includes('n')) {
    const bottom = y + height;
    y = Math.max(0, Math.min(y + dy, bottom - MIN_SIZE));
    height = bottom - y;
  }
  return { x, y, width, height };
}

/** The anchor of a point of the sheet: the cell it is in, and how far into it. */
function anchorAt(rows: GridAxis, cols: GridAxis, x: number, y: number): ChartAnchor {
  const row = Math.min(rows.at(y), rows.count - 1);
  const col = Math.min(cols.at(x), cols.count - 1);
  return {
    row,
    col,
    dx: Math.round(Math.max(0, x - cols.offset(col))),
    dy: Math.round(Math.max(0, y - rows.offset(row))),
  };
}

function ChartFrame({
  view,
  rows,
  cols,
  x: originX,
  y: originY,
}: {
  view: ChartView;
  rows: GridAxis;
  cols: GridAxis;
  x: number;
  y: number;
}) {
  const editor = useEditor();
  const { panel } = usePanel();
  const { chart } = view;
  const selected = useSelectedChart() === chart.id;
  const frame = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>(undefined);
  const [preview, setPreview] = useState<Box>();
  const [hover, setHover] = useState<Hover>();
  const menu = useObjectMenu();
  const placed: Box = {
    x: cols.offset(chart.anchor.col) + chart.anchor.dx,
    y: rows.offset(chart.anchor.row) + chart.anchor.dy,
    width: chart.width,
    height: chart.height,
  };
  const box = preview ?? placed;
  const grid = () => frame.current?.closest<HTMLElement>('.grid');
  const scroller = useAutoScroll(grid, editor.zoom, (_, pointer) => {
    const next = travel(pointer.x, pointer.y);
    if (next !== undefined) setPreview(next);
  });

  // Pressing anywhere but on a chart, its menu or its editor deselects it.
  useEffect(() => {
    if (!selected) return;
    const onPress = (e: globalThis.PointerEvent) => {
      // A press in another editor leaves this one's chart selected.
      if (!inEditor(editor.scope, e)) return;
      const target = eventElement(e);
      if (
        target &&
        (target.closest(`[${CHART_UI}], .x-ribbon-area, [popover], dialog`) ||
          (chartRangePicking(editor.scope) && target.closest('.grid')))
      )
        return;
      leaveChart(editor.scope, panel);
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [selected, panel, editor.scope]);

  // A chart just inserted is scrolled into view, only as far as it is out of the cells' view:
  // the browser's scrollIntoView also nudges the grid under its sticky headers and frozen panes
  // when the chart is already in view.
  useEffect(() => {
    const el = frame.current;
    const sheetView = el?.closest<HTMLElement>('[role="grid"]');
    if (!revealed(editor.scope, chart.id) || !el || !sheetView) return;
    const seen = sheetView.getBoundingClientRect();
    const at = el.getBoundingClientRect();
    const band = sheetView.querySelector('.grid-band')?.getBoundingClientRect().height ?? 0;
    const side = sheetView.querySelector('.grid-pane-left')?.getBoundingClientRect().width ?? 0;
    const zoom = at.width / Math.max(1, el.offsetWidth);
    const headings = !sheetView.hasAttribute('data-no-headings');
    const left = seen.left + ((headings ? ROW_HEADER : 0) * zoom + side);
    const top = seen.top + ((headings ? COLUMN_HEADER : 0) * zoom + band);
    const right = seen.left + sheetView.clientWidth;
    const bottom = seen.top + sheetView.clientHeight;
    const dx =
      at.left < left
        ? at.left - left
        : at.right > right
          ? Math.min(at.right - right, at.left - left)
          : 0;
    const dy =
      at.top < top
        ? at.top - top
        : at.bottom > bottom
          ? Math.min(at.bottom - bottom, at.top - top)
          : 0;
    if (dx !== 0 || dy !== 0) sheetView.scrollBy({ left: dx, top: dy });
  }, [chart.id, editor.scope]);

  // A chart selected (by a click, or by Insert chart) takes the keyboard, for Delete.
  useEffect(() => {
    if (selected && panel !== 'chart') frame.current?.focus({ preventScroll: true });
  }, [selected, panel]);

  function select() {
    selectChart(editor, chart.id);
    frame.current?.focus({ preventScroll: true });
  }

  function start(e: PointerEvent<HTMLElement>, edge: Edge | 'move') {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    select();
    frame.current?.setPointerCapture(e.pointerId);
    gesture.current = {
      pointer: e.pointerId,
      edge,
      startX: e.clientX,
      startY: e.clientY,
      scrollX: grid()?.scrollLeft ?? 0,
      scrollY: grid()?.scrollTop ?? 0,
      moved: false,
    };
  }

  /** Where the gesture has taken the chart, with the pointer there. */
  function travel(clientX: number, clientY: number) {
    const g = gesture.current;
    if (g === undefined) return undefined;
    const scrolled = grid();
    const direction = scrolled?.dataset['direction'] === 'rtl' ? -1 : 1;
    const dx =
      (direction * (clientX - g.startX) + (scrolled?.scrollLeft ?? 0) - g.scrollX) / editor.zoom;
    const dy = (clientY - g.startY + (scrolled?.scrollTop ?? 0) - g.scrollY) / editor.zoom;
    if (!g.moved && Math.hypot(dx, dy) < DRAG_START) return undefined;
    g.moved = true;
    const edge =
      direction < 0 && g.edge !== 'move'
        ? (g.edge.replace(/[ew]/, (side) => (side === 'e' ? 'w' : 'e')) as Edge)
        : g.edge;
    return moved(placed, edge, dx, dy);
  }

  function onMove(e: PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (gesture.current?.pointer === e.pointerId) scroller.move(e.clientX, e.clientY);
  }

  function onUp(e: PointerEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (gesture.current?.pointer !== e.pointerId) return;
    scroller.stop();
    const next = travel(e.clientX, e.clientY);
    gesture.current = undefined;
    setPreview(undefined);
    if (next === undefined) return;
    editor.apply({
      type: 'moveChart',
      chart: chart.id,
      anchor: anchorAt(rows, cols, next.x, next.y),
      width: Math.round(next.width),
      height: Math.round(next.height),
    });
  }

  function remove() {
    leaveChart(editor, panel);
    editor.apply({ type: 'removeChart', chart: chart.id });
    editor.focusGrid();
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    if (Object.hasOwn(NUDGE, e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const [dx, dy] = NUDGE[e.key] ?? [0, 0];
      const direction = grid()?.dataset['direction'] === 'rtl' ? -1 : 1;
      const step = e.shiftKey ? 10 : 1;
      const next = moved(placed, 'move', direction * dx * step, dy * step);
      editor.apply({
        type: 'moveChart',
        chart: chart.id,
        anchor: anchorAt(rows, cols, next.x, next.y),
        width: chart.width,
        height: chart.height,
      });
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      leaveChart(editor, panel);
      editor.focusGrid();
    } else if (mod && (key === 'z' || key === 'y')) {
      e.preventDefault();
      leaveChart(editor, panel);
      if (key === 'y' || e.shiftKey) editor.redo();
      else editor.undo();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      editChart(editor, chart.id);
    }
  }

  const table =
    view.insert && hasDataTable(chart.spec) && !('error' in view.data) ? view.data : undefined;
  const plotHeight = table ? Math.round(box.height * 0.72) : box.height;
  return (
    <div
      ref={frame}
      className={selected ? 'chart-frame selected' : 'chart-frame'}
      role="figure"
      aria-label={chart.spec.title || 'Chart'}
      aria-description={chart.spec.appearance?.altText}
      tabIndex={-1}
      {...{ [CHART_UI]: '' }}
      style={{
        left: originX + box.x,
        top: originY + box.y,
        width: box.width,
        height: box.height,
        // Its place among the sheet's charts and drawings (see `objectOrder.ts`).
        zIndex: chart.z ?? 0,
      }}
      onPointerDown={(e) => start(e, 'move')}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onLostPointerCapture={() => {
        scroller.stop();
        gesture.current = undefined;
        setPreview(undefined);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        editChart(editor, chart.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        select();
        menu.open(e.clientX, e.clientY);
      }}
      onKeyDown={onKey}
      onCopy={(event) => {
        event.preventDefault();
        copyChart(editor, chart, event.clipboardData);
      }}
      onCut={(event) => {
        event.preventDefault();
        copyChart(editor, chart, event.clipboardData);
        remove();
      }}
      onPaste={(event) => {
        if (pasteChart(editor, event.clipboardData)) event.preventDefault();
      }}
    >
      {view.insert ? (
        <InsertChartSvg
          chart={{ ...chart, width: box.width, height: plotHeight }}
          data={view.insert}
        />
      ) : (
        <ChartSvg
          chart={{ ...chart, width: box.width, height: plotHeight }}
          data={view.data}
          formats={view.formats}
          hover={preview === undefined ? hover : undefined}
          onHover={setHover}
        />
      )}
      {table && (
        <div className="chart-data-table" style={{ height: box.height - plotHeight }}>
          <table aria-label="Chart data table">
            <thead>
              <tr>
                <th />
                {table.labels.map((v, i) => (
                  <th key={i}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.series.map((s, i) => (
                <tr key={i}>
                  <th>{s.name ?? 'Series ' + (i + 1)}</th>
                  {s.values.map((v, j) => (
                    <td key={j}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected ? (
        <>
          {EDGES.map((edge) => (
            <span
              key={edge}
              className={`chart-handle chart-handle-${edge}`}
              role="button"
              aria-label={`Resize chart ${EDGE_NAMES[edge]}`}
              onPointerDown={(e) => start(e, edge)}
            />
          ))}
          <button
            type="button"
            className="chart-more"
            aria-label="Chart menu"
            aria-haspopup="menu"
            onPointerDown={(e) => e.stopPropagation()}
            aria-expanded={menu.state.open}
            onClick={(event) => menu.state.toggle(event.currentTarget)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="3.5" r="1.4" />
              <circle cx="8" cy="8" r="1.4" />
              <circle cx="8" cy="12.5" r="1.4" />
            </svg>
          </button>
        </>
      ) : null}
      <ChartMenu chart={chart} frame={frame} menu={menu} onDelete={remove} />
    </div>
  );
}

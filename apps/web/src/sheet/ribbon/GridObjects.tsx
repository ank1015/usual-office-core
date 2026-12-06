// The sheet's objects of the Insert tab over its cells: PivotTable reports, then the pictures,
// shapes and text boxes in their stacking order, then slicers; and, while a shape is being
// drawn, the layer that draws it. Each is placed by its anchor: in the scrolling cells it
// scrolls with them, in frozen rows or columns it stays put that way. Pressing on the cells
// leaves the selected object.

import { type Drawing, type Workbook } from '@usual-office/core/sheets';
import { useEffect, useMemo, useRef } from 'react';

import { useEditor } from '../editor.tsx';
import { COLUMN_HEADER, ROW_HEADER, type GridAxis } from '../gridGeometry.ts';
import type { useGridViewport } from '../useGridViewport.ts';
import { useRibbonTab } from './commands.ts';
import { useInkTools } from './draw/tools.ts';
import { InkLayer } from './draw/InkLayer.tsx';
import { closePane, usePaneId } from './hosts.tsx';
import { DrawingFrame, type Floating, OBJECT_UI } from './insert/DrawingFrame.tsx';
import { PIVOT_PANE } from './insert/pivot/PivotFieldsPane.tsx';
import { addDrawing, drawingPlacement } from './insert/drawingActions.ts';
import { isLine } from './insert/shapes.ts';
import { DrawLayer } from './insert/DrawLayer.tsx';
import type { Point } from './insert/geometry.ts';
import { clearInsert, leaveObjects, useObjects } from './insert/objectStore.ts';
import { PivotReport } from './insert/PivotReport.tsx';
import { SlicerPanel } from './insert/SlicerPanel.tsx';
import './insert/insert.css';

export { Picture } from './insert/Picture.tsx';

// Workbook reads depend on its edit version because apply mutates it in place.
function readObjects(workbook: Workbook, sheet: string, _version: number) {
  return {
    drawings: workbook.drawings(sheet),
    pivots: workbook.pivotTables(sheet),
    slicers: workbook.slicers(sheet),
  };
}

const floating = (drawing: Drawing): drawing is Floating => drawing.placement.type === 'overCells';

export function GridObjects({
  rows,
  cols,
  viewport,
  frozenRows,
  frozenColumns,
}: {
  rows: GridAxis;
  cols: GridAxis;
  viewport: ReturnType<typeof useGridViewport>;
  frozenRows: number;
  frozenColumns: number;
}) {
  const editor = useEditor();
  const { sheet, workbook, version, zoom } = editor;
  const { drawings, pivots, slicers } = useMemo(
    () => readObjects(workbook, sheet, version),
    [workbook, sheet, version],
  );
  const { draw, insert, drawing: selected, pivot } = useObjects();
  const paneId = usePaneId();
  const tab = useRibbonTab();
  const ink = useInkTools();
  const layer = useRef<HTMLDivElement>(null);
  const { x, y } = viewport.view;

  useEffect(() => {
    if (insert === undefined) return;
    const grid = viewport.ref.current;
    const box = layer.current?.getBoundingClientRect();
    if (!grid || !box) return;
    const rect = grid.getBoundingClientRect();
    const rtl = grid.dataset.direction === 'rtl';
    const center = {
      x:
        (rtl ? box.right - (rect.right - rect.width / 2) : rect.left + rect.width / 2 - box.left) /
          zoom -
        ROW_HEADER -
        x.native +
        x.logical,
      y: (rect.top + rect.height / 2 - box.top) / zoom - COLUMN_HEADER - y.native + y.logical,
    };
    const width = 96;
    const height = insert.kind === 'shape' && isLine(insert.shape) ? 1 : 96;
    clearInsert();
    addDrawing(
      editor,
      insert.kind === 'shape'
        ? { type: 'shape', shape: insert.shape }
        : { type: 'textBox', text: '' },
      drawingPlacement(rows, cols, {
        x: Math.max(0, center.x - width / 2),
        y: Math.max(0, center.y - height / 2),
        width,
        height,
      }),
    );
  }, [insert, editor, viewport.ref, rows, cols, zoom, x, y]);

  // Pressing the cells, their headers or anything but an object, a menu, a pane or a dialog
  // leaves the selected object.
  useEffect(() => {
    if (selected === undefined && pivot === undefined) return;
    const onPress = (e: PointerEvent) => {
      if (!(e.target instanceof Element)) return;
      if (
        e.target.closest(`[${OBJECT_UI}], [popover], .x-pane, dialog, .x-ribbon-area, .x-name-box`)
      )
        return;
      if (pivot !== undefined && paneId === PIVOT_PANE) closePane();
      leaveObjects();
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [selected, pivot, paneId]);

  /** Where the sheet's top-left is, for an object anchored at this cell. */
  function origin(at: { row: number; col: number }): Point {
    return {
      x: ROW_HEADER + x.native - (at.col < frozenColumns ? 0 : x.logical),
      y: COLUMN_HEADER + y.native - (at.row < frozenRows ? 0 : y.logical),
    };
  }
  const scrolled: Point = {
    x: ROW_HEADER + x.native - x.logical,
    y: COLUMN_HEADER + y.native - y.logical,
  };

  const toSheet = (clientX: number, clientY: number): Point => {
    const box = layer.current?.getBoundingClientRect();
    if (box === undefined) return { x: 0, y: 0 };
    const rtl = layer.current?.closest('.grid[data-direction=rtl]') !== null;
    const lx = (rtl ? box.right - clientX : clientX - box.left) / zoom;
    const ly = (clientY - box.top) / zoom;
    return { x: Math.max(0, lx - scrolled.x), y: Math.max(0, ly - scrolled.y) };
  };

  const toInkSheet: typeof toSheet = (cx, cy) => {
    const point = toSheet(cx, cy);
    const fixedX = point.x - x.logical,
      fixedY = point.y - y.logical;
    return {
      x: fixedX < cols.offset(frozenColumns) ? Math.max(0, fixedX) : point.x,
      y: fixedY < rows.offset(frozenRows) ? Math.max(0, fixedY) : point.y,
    };
  };
  const shown = drawings.filter(floating);
  return (
    <div ref={layer} className="sheet-object-layer">
      {pivots.map((entry) => (
        <PivotReport
          key={entry.id}
          pivot={entry}
          rows={rows}
          cols={cols}
          origin={origin(entry.anchor)}
        />
      ))}
      {shown.map((drawing) => (
        <DrawingFrame
          key={drawing.id}
          drawing={drawing}
          drawings={drawings}
          index={drawings.indexOf(drawing)}
          count={drawings.length}
          rows={rows}
          cols={cols}
          origin={origin(drawing.placement.anchor)}
        />
      ))}
      {slicers.map((entry) => (
        <SlicerPanel
          key={entry.id}
          slicer={entry}
          rows={rows}
          cols={cols}
          origin={origin(entry.anchor)}
        />
      ))}
      {tab.tab === 'Draw' && ink.tool !== 'select' && !draw && (
        <InkLayer key={sheet + ink.tool} rows={rows} cols={cols} toSheet={toInkSheet} />
      )}
      {draw === undefined ? null : (
        <DrawLayer request={draw} rows={rows} cols={cols} origin={scrolled} toSheet={toSheet} />
      )}
    </div>
  );
}

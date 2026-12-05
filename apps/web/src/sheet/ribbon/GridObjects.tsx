// The sheet's objects of the Insert tab over its cells: PivotTable reports, then the pictures,
// shapes and text boxes in their stacking order, then slicers; and, while a shape is being
// drawn, the layer that draws it. Each is placed by its anchor: in the scrolling cells it
// scrolls with them, in frozen rows or columns it stays put that way. Pressing on the cells
// leaves the selected object.

import { type Drawing, type Workbook } from '@usual-office/core';
import { useEffect, useMemo, useRef } from 'react';

import { ComponentFrame } from '../component/ComponentFrame.tsx';
import { useEditor } from '../editor.tsx';
import { COLUMN_HEADER, ROW_HEADER, type GridAxis } from '../gridGeometry.ts';
import type { useGridViewport } from '../useGridViewport.ts';
import { closePane, usePaneId } from './hosts.tsx';
import { DrawingFrame, type Floating, OBJECT_UI } from './insert/DrawingFrame.tsx';
import { PIVOT_PANE } from './insert/pivot/PivotFieldsPane.tsx';
import { DrawLayer } from './insert/DrawLayer.tsx';
import type { Point } from './insert/geometry.ts';
import { leaveObjects, useObjects } from './insert/objectStore.ts';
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
    components: workbook.components(sheet),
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
  const { drawings, pivots, slicers, components } = useMemo(
    () => readObjects(workbook, sheet, version),
    [workbook, sheet, version],
  );
  const { draw, drawing: selected, pivot, component: selectedComponent } = useObjects();
  const paneId = usePaneId();
  const layer = useRef<HTMLDivElement>(null);
  const { x, y } = viewport.view;

  // Pressing the cells, their headers or anything but an object, a menu, a pane or a dialog
  // leaves the selected object.
  useEffect(() => {
    if (selected === undefined && pivot === undefined && selectedComponent === undefined) return;
    const onPress = (e: PointerEvent) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest(`[${OBJECT_UI}], [popover], .x-pane, dialog, .x-ribbon-area`)) return;
      if (pivot !== undefined && paneId === PIVOT_PANE) closePane();
      leaveObjects();
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [selected, pivot, selectedComponent, paneId]);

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

  const shown = drawings.filter(floating);
  const viewportRect = {
    left: x.native,
    top: y.native,
    width: x.size + ROW_HEADER,
    height: y.size + COLUMN_HEADER,
  };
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
      {components.map((entry) => (
        <ComponentFrame
          key={entry.id}
          component={entry}
          rows={rows}
          cols={cols}
          origin={origin({
            row: entry.placement.range.startRow,
            col: entry.placement.range.startCol,
          })}
          viewportRect={viewportRect}
        />
      ))}
      {shown.map((drawing) => (
        <DrawingFrame
          key={drawing.id}
          drawing={drawing}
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
      {draw === undefined ? null : (
        <DrawLayer request={draw} rows={rows} cols={cols} origin={scrolled} toSheet={toSheet} />
      )}
    </div>
  );
}

// The sheet's objects of the Insert tab over its cells: PivotTable reports, then the charts,
// pictures, shapes and text boxes in their one stacking order, then slicers; and, while a shape is being
// drawn, the layer that draws it. Each is placed by its anchor: in the scrolling cells it
// scrolls with them, in frozen rows or columns it stays put that way. Pressing on the cells
// leaves the selected object.

import { type Drawing } from '@usual-office/core/sheets';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';

import { useEditor } from '../editor.tsx';
import { useViewOptions } from '../viewOptions.ts';
import { COLUMN_HEADER, ROW_HEADER, type GridAxis } from '../gridGeometry.ts';
import type { useGridViewport } from '../useGridViewport.ts';
import { useRibbonTab } from '../../editor/ribbon/commands.ts';
import { useInkTools } from './draw/tools.ts';
import { InkLayer } from './draw/InkLayer.tsx';
import { DrawingFrame, type Floating, OBJECT_UI } from './insert/DrawingFrame.tsx';
import { PIVOT_PANE } from './insert/pivot/pivotFields.ts';
import { addDrawing, drawingGroupName, drawingPlacement } from './insert/drawingActions.ts';
import { isLine } from './insert/shapes.ts';
import { DrawLayer } from './insert/DrawLayer.tsx';
import { boxAt, cascade, turn, type Box, type Point } from './insert/geometry.ts';
import { clearInsert, leaveObjects, useObjects } from './insert/objectStore.ts';
import { PivotReport } from './insert/PivotReport.tsx';
import { SlicerPanel } from './insert/SlicerPanel.tsx';
import './insert/insert.css';
import { closePane, usePaneId } from './hosts.tsx';
import { inEditor } from '../scope.ts';
import { eventElement } from '../../shadow.ts';

export { Picture } from './insert/Picture.tsx';

const floating = (drawing: Drawing): drawing is Floating => drawing.placement.type === 'overCells';

function readDrawings(
  workbook: ReturnType<typeof useEditor>['workbook'],
  sheet: string,
  _v: number,
) {
  return workbook.drawings(sheet);
}
function readPivots(workbook: ReturnType<typeof useEditor>['workbook'], sheet: string, _v: number) {
  return workbook.pivotTables(sheet);
}
function readSlicers(
  workbook: ReturnType<typeof useEditor>['workbook'],
  sheet: string,
  _v: number,
) {
  return workbook.slicers(sheet);
}

export function GridObjects({
  rows,
  cols,
  viewport,
  frozenRows,
  frozenColumns,
  charts,
}: {
  rows: GridAxis;
  cols: GridAxis;
  viewport: ReturnType<typeof useGridViewport>;
  frozenRows: number;
  frozenColumns: number;
  /** The charts in the scrolling cells: stacked with the drawings, in one order. */
  charts: ReactNode;
}) {
  const editor = useEditor();
  const { sheet, workbook, parts, zoom } = editor;
  const drawings = useMemo(
    () => readDrawings(workbook, sheet, parts.drawings),
    [workbook, sheet, parts.drawings],
  );
  const pivots = useMemo(
    () => readPivots(workbook, sheet, parts.pivots),
    [workbook, sheet, parts.pivots],
  );
  const slicers = useMemo(
    () => readSlicers(workbook, sheet, parts.slicers),
    [workbook, sheet, parts.slicers],
  );
  const { draw, insert, drawing: selected, drawings: selectedIds, pivot, editing } = useObjects();
  const { headings } = useViewOptions();
  const rowHeader = headings ? ROW_HEADER : 0;
  const columnHeader = headings ? COLUMN_HEADER : 0;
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
        rowHeader -
        x.native +
        x.logical,
      y: (rect.top + rect.height / 2 - box.top) / zoom - columnHeader - y.native + y.logical,
    };
    const width = 96;
    const height = insert.kind === 'shape' && isLine(insert.shape) ? 1 : 96;
    const existing = drawings
      .filter(floating)
      .map(({ placement }) =>
        boxAt(rows, cols, placement.anchor, placement.width, placement.height),
      );
    const boxToPlace = cascade(
      {
        x: Math.max(0, center.x - width / 2),
        y: Math.max(0, center.y - height / 2),
        width,
        height,
      },
      existing,
    );
    clearInsert(editor);
    addDrawing(
      editor,
      insert.kind === 'shape'
        ? { type: 'shape', shape: insert.shape }
        : { type: 'textBox', text: '' },
      drawingPlacement(rows, cols, boxToPlace),
    );
  }, [insert, editor, viewport.ref, rows, cols, zoom, x, y, rowHeader, columnHeader, drawings]);

  // Pressing the cells, their headers or anything but an object, a menu, a pane or a dialog
  // leaves the selected object.
  useEffect(() => {
    if (selected === undefined && pivot === undefined) return;
    const onPress = (e: PointerEvent) => {
      // A press in another editor leaves this one's objects selected.
      const target = eventElement(e);
      if (!target || !inEditor(editor.scope, e)) return;
      if (target.closest(`[${OBJECT_UI}], [popover], .x-pane, dialog, .x-ribbon-area, .x-name-box`))
        return;
      if (pivot !== undefined && paneId === PIVOT_PANE) closePane(editor.scope);
      leaveObjects(editor.scope);
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [selected, pivot, paneId, editor.scope]);

  /** Where the sheet's top-left is, for an object anchored at this cell. */
  function origin(at: { row: number; col: number }): Point {
    return {
      x: rowHeader + x.native - (at.col < frozenColumns ? 0 : x.logical),
      y: columnHeader + y.native - (at.row < frozenRows ? 0 : y.logical),
    };
  }
  const scrolled: Point = {
    x: rowHeader + x.native - x.logical,
    y: columnHeader + y.native - y.logical,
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
  const groupMembers = new Map<string, Floating[]>();
  for (const drawing of shown) {
    const group = drawing.details?.group;
    if (group === undefined || editing || !selectedIds.includes(drawing.id)) continue;
    const members = groupMembers.get(group);
    if (members) members.push(drawing);
    else groupMembers.set(group, [drawing]);
  }
  const groups = [...groupMembers].filter(([, members]) => members.length > 1);
  const grouped = new Set(groups.flatMap(([, members]) => members.map((drawing) => drawing.id)));

  function groupBounds(members: Floating[]): Box {
    const bounds = members.map(({ placement, rotation }) => {
      const { anchor, width, height } = placement;
      const offset = origin(anchor);
      const position = boxAt(rows, cols, anchor, width, height);
      const unit = turn({ x: 1, y: 0 }, rotation ?? 0);
      const w = Math.abs(unit.x) * width + Math.abs(unit.y) * height;
      const h = Math.abs(unit.y) * width + Math.abs(unit.x) * height;
      return {
        x: position.x + offset.x + (width - w) / 2,
        y: position.y + offset.y + (height - h) / 2,
        width: w,
        height: h,
      };
    });
    const left = Math.min(...bounds.map((b) => b.x));
    const top = Math.min(...bounds.map((b) => b.y));
    return {
      x: left,
      y: top,
      width: Math.max(...bounds.map((b) => b.x + b.width)) - left,
      height: Math.max(...bounds.map((b) => b.y + b.height)) - top,
    };
  }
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
      <div className="sheet-object-stack">
        {charts}
        {shown.map((drawing) => (
          <DrawingFrame
            key={drawing.id}
            drawing={drawing}
            grouped={grouped.has(drawing.id)}
            drawings={drawings}
            rows={rows}
            cols={cols}
            origin={origin(drawing.placement.anchor)}
          />
        ))}
      </div>
      {groups.map(([group, members]) => {
        const box = groupBounds(members);
        return (
          <div
            key={group}
            className="insert-group-selection"
            role="group"
            aria-label={drawingGroupName(group, drawings)}
            style={{ insetInlineStart: box.x, top: box.y, width: box.width, height: box.height }}
          >
            <span className="insert-selection" />
          </div>
        );
      })}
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

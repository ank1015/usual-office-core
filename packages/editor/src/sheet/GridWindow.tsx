import { useChartRangePicking, useSelectedChart } from './chart/chartStore.ts';
import { useObjects } from './ribbon/insert/objectStore.ts';
import { PageBreakGuides } from './print/PageBreakGuides.tsx';
import {
  type CellFormat,
  type CellRef,
  type CellView,
  type ConditionalFormat,
  type DrawingContent,
  type Sheets,
  type Range,
  type SpillRange,
  toA1,
  type Value,
} from '@usual-office/core/sheets';
import { type CSSProperties, memo, useCallback, useMemo, useState } from 'react';

import { CellEditor } from './CellEditor.tsx';
import { FormulaErrorMark } from './FormulaErrorMark.tsx';
import { LinkErrorMark, mayLink } from './links/LinkErrorMark.tsx';
import { fitNumber } from './numberDisplay.ts';
import { CellFill } from './CellFill.tsx';
import { cellLook } from './cellStyle.ts';
import { CommentMarks } from './comments/CommentMarks.tsx';
import { ChartLayers } from './chart/ChartLayer.tsx';
import { CopyMark } from './CopyMark.tsx';
import { PasteOptions } from './PasteOptions.tsx';
import { CellDiagonals, GridBorders } from './GridBorders.tsx';
import { FillHandleMark, FillMarks, paneRect } from './fill/FillMarks.tsx';
import { FILTER_BUTTON_ROOM, FilterMarks } from './filter/FilterMarks.tsx';
import { useSheetFilter } from './filter/sheetFilter.ts';
import type { FillHandle } from './fill/useFillHandle.ts';
import { cellKey, useEditor } from './editor.tsx';
import { FormulaRanges } from './formula/FormulaRanges.tsx';
import { PeerRanges } from './presence.tsx';
import { isFormula } from './formula/tokens.ts';
import { NoteMarks } from './notes/NoteMarks.tsx';
import { ColumnHeaders, RowHeaders } from './GridHeaders.tsx';
import { GridGuides } from './GridGuides.tsx';
import {
  COLUMN_HEADER,
  frozenArea,
  type GridAxis,
  type HiddenRun,
  ROW_HEADER,
} from './gridGeometry.ts';
import { GridMerges, type GridPlacement, rangeBox } from './GridMerges.tsx';
import {
  type CellIndex,
  contains,
  type Dimension,
  mergeAt,
  mergesIn,
  sameRange,
  type Selection,
  sheetEdges,
} from './gridSelection.ts';
import { useTableLook } from './table/TableCells.tsx';
import { useSheetTables } from './table/tableActions.ts';
import { tableAt } from './table/tableModel.ts';
import { AutoCorrectOptions } from './table/AutoCorrectOptions.tsx';
import { useGridResize } from './useGridResize.ts';
import { useLatest } from './useLatest.ts';
import { ValidationMarks } from './validation/ValidationMarks.tsx';
import { useLinks } from './links/links.ts';
import {
  ConditionMarks,
  effectiveCellFormat,
  useConditionalWindow,
  withConditionalNumber,
} from './ribbon/CellDecorations.tsx';
import { GridObjects, Picture } from './ribbon/GridObjects.tsx';
import type { CellBorders } from './sheetData.ts';
import type { useGridViewport } from './useGridViewport.ts';

function hasChartId(workbook: Sheets, sheet: string, _chartsVersion: number, chartId: string) {
  return workbook.charts(sheet).some((chart) => chart.id === chartId);
}

const EMPTY_MERGES: Range[] = [];

/** Preserves the previous range array reference when contents match by `sameRange`. */
export function stabilizeRanges(prev: Range[], next: Range[]): Range[] {
  if (next.length === 0) return EMPTY_MERGES;
  if (
    prev.length === next.length &&
    prev.every((r, i) => {
      const other = next[i];
      return other !== undefined && sameRange(r, other);
    })
  ) {
    return prev;
  }
  return next;
}

type RowConditions = ReadonlyMap<number, ConditionalFormat>;
const EMPTY_ROW_CONDITIONS = new Map<number, Map<number, ConditionalFormat>>();

function sameShallowValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!sameShallowValue(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const aRec = a as Record<string, unknown>;
  const bRec = b as Record<string, unknown>;
  let aCount = 0;
  for (const key in aRec) {
    if (aRec[key] === undefined) continue;
    aCount++;
    if (!sameShallowValue(aRec[key], bRec[key])) return false;
  }
  let bCount = 0;
  for (const key in bRec) {
    if (bRec[key] !== undefined) bCount++;
  }
  return aCount === bCount;
}

function sameConditionalFormat(a: ConditionalFormat, b: ConditionalFormat): boolean {
  if (a === b) return true;
  if (a.hideValue !== b.hideValue || a.shown !== b.shown) return false;
  if (a.icon !== b.icon) {
    if (!a.icon || !b.icon || a.icon.set !== b.icon.set || a.icon.index !== b.icon.index) {
      return false;
    }
  }
  if (a.dataBar !== b.dataBar) {
    if (
      !a.dataBar ||
      !b.dataBar ||
      a.dataBar.color !== b.dataBar.color ||
      a.dataBar.gradient !== b.dataBar.gradient ||
      a.dataBar.fraction !== b.dataBar.fraction ||
      a.dataBar.axis !== b.dataBar.axis ||
      a.dataBar.legacy !== b.dataBar.legacy
    ) {
      return false;
    }
  }
  if (a.border !== b.border) {
    if (
      !a.border ||
      !b.border ||
      a.border.style !== b.border.style ||
      a.border.color !== b.border.color
    ) {
      return false;
    }
  }
  return sameShallowValue(a.format, b.format);
}

function sameRowConditions(a: RowConditions | undefined, b: RowConditions | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.size !== b.size) return false;
  for (const [col, cond] of a) {
    const other = b.get(col);
    if (other === undefined || !sameConditionalFormat(cond, other)) return false;
  }
  return true;
}

const EMPTY_PICTURES = new Map<string, Extract<DrawingContent, { type: 'picture' }>>();

function readPictures(workbook: Sheets, sheet: string, _version: number) {
  let result: Map<string, Extract<DrawingContent, { type: 'picture' }>> | undefined;
  for (const drawing of workbook.drawings(sheet)) {
    if (drawing.placement.type === 'inCell' && drawing.content.type === 'picture') {
      (result ??= new Map()).set(
        cellKey(drawing.placement.cell.row, drawing.placement.cell.col),
        drawing.content,
      );
    }
  }
  return result ?? EMPTY_PICTURES;
}

/** A row drawn in a pane: `top` is where it is in that pane. */
export type PaneRow = { index: number; offset: number; size: number; top: number };
/** A column drawn in a pane: `left` is where it is in that pane. */
export type PaneColumn = {
  index: number;
  offset: number;
  size: number;
  left: number;
  label: string;
};

type Props = {
  headings?: boolean;
  rows: GridAxis;
  cols: GridAxis;
  rtl: boolean;
  viewport: ReturnType<typeof useGridViewport>;
  selection: Selection;
  data: CellIndex;
  formatAt: (row: number, col: number) => CellFormat | undefined;
  editing: string | undefined;
  referenceHit: (x: number, y: number) => CellRef | undefined;
  spill: SpillRange | undefined;
  merges: Range[];
  borders: CellBorders;
  frozenRows: number;
  frozenColumns: number;
  onSelectAll: () => void;
  /** Sets a row's height or a column's width, from dragging its header's edge. */
  onResize: (axis: Dimension, index: number, size: number) => void;
  /** Fits a row or column to its contents, from double-clicking its header's edge. */
  onFit: (axis: Dimension, index: number) => void;
  /** Shows hidden rows or columns again. */
  onShow: (axis: Dimension, run: HiddenRun) => void;
  /** Freezes that many rows or columns, from dragging the frozen divider. */
  onFreeze: (axis: Dimension, count: number) => void;
  fill: FillHandle;
  drop: Range | undefined;
};

const columnLabel = (index: number) => toA1(0, index).slice(0, -1);

/** A cell's value as its number format shows it, worked out by the engine. */
export function display(cell: CellView): string {
  return cell.display;
}

/**
 * The selection on one row: for each range over it, its columns and which of its edges are
 * drawn on this row and at which columns. A range's edge is drawn on its outermost shown row or
 * column. The same for every row inside a range, so that those rows are not drawn again when the
 * range grows or the active cell moves elsewhere.
 */
type RowSelection = {
  startCol: number;
  endCol: number;
  top: boolean;
  bottom: boolean;
  left: number | undefined;
  right: number | undefined;
}[];

const NO_SELECTION: RowSelection = [];

function rowSelection(ranges: Range[], row: number, rows: GridAxis, cols: GridAxis): RowSelection {
  let segments: RowSelection | undefined;
  for (const range of ranges) {
    if (row < range.startRow || row > range.endRow) continue;
    (segments ??= []).push({
      startCol: range.startCol,
      endCol: range.endCol,
      top: row === rows.shown(range.startRow, 1),
      bottom: row === rows.shown(range.endRow, -1),
      left: cols.shown(range.startCol, 1),
      right: cols.shown(range.endCol, -1),
    });
  }
  return segments ?? NO_SELECTION;
}

function sameSelection(a: RowSelection, b: RowSelection) {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((s, i) => {
        const t = b[i];
        return (
          t !== undefined &&
          s.startCol === t.startCol &&
          s.endCol === t.endCol &&
          s.top === t.top &&
          s.bottom === t.bottom &&
          s.left === t.left &&
          s.right === t.right
        );
      }))
  );
}

function selectionStyle(segments: RowSelection, col: number) {
  let selected = false;
  let top = false;
  let bottom = false;
  let left = false;
  let right = false;
  for (const s of segments) {
    if (col < s.startCol || col > s.endCol) continue;
    selected = true;
    top ||= s.top;
    bottom ||= s.bottom;
    left ||= col === s.left;
    right ||= col === s.right;
  }
  return {
    selected,
    edges: `${top ? ' edge-top' : ''}${bottom ? ' edge-bottom' : ''}${left ? ' edge-left' : ''}${right ? ' edge-right' : ''}`,
  };
}

function hasDrawingId(
  workbook: Sheets,
  sheet: string,
  _drawingsVersion: number,
  selectedIds: readonly string[],
) {
  return selectedIds.length > 0 && workbook.drawings(sheet).some((d) => selectedIds.includes(d.id));
}

/**
 * The grid's scroll extent, its headers and its panes. Each part of the cells is drawn by a
 * `GridPane`, the same way: the main pane scrolls both ways; with frozen rows or columns, the
 * top pane (frozen rows) scrolls only across, the left pane (frozen columns) only down, and the
 * corner pane not at all. Each cell is in exactly one pane.
 */
export function GridWindow({
  rows,
  cols,
  rtl,
  viewport,
  headings = true,
  selection,
  data,
  formatAt,
  editing,
  referenceHit,
  spill,
  merges,
  borders,
  frozenRows,
  frozenColumns,
  onSelectAll,
  onResize,
  onFit,
  onShow,
  onFreeze,
  fill,
  drop,
}: Props) {
  const { workbook, sheet, parts } = useEditor();
  const drawingsVersion = parts.drawings;
  const chartsVersion = parts.charts;
  const pictures = useMemo(
    () => readPictures(workbook, sheet, drawingsVersion),
    [workbook, sheet, drawingsVersion],
  );
  const selectedChart = useSelectedChart();
  const { drawings: selectedDrawings } = useObjects();
  const pickingChartRange = useChartRangePicking();
  const hasSelectedChart = useMemo(
    () =>
      !pickingChartRange &&
      selectedChart !== undefined &&
      hasChartId(workbook, sheet, chartsVersion, selectedChart),
    [pickingChartRange, selectedChart, workbook, sheet, chartsVersion],
  );
  const hasSelectedDrawing = useMemo(
    () => hasDrawingId(workbook, sheet, drawingsVersion, selectedDrawings),
    [workbook, sheet, drawingsVersion, selectedDrawings],
  );
  const { active, prior, last } = selection;
  const ranges = useMemo(() => [...prior, last], [prior, last]);
  const { x, y } = viewport.view;
  const rowHeader = headings ? ROW_HEADER : 0;
  const columnHeader = headings ? COLUMN_HEADER : 0;
  const resize = useGridResize(onResize, viewport.zoom, rtl);
  const frozen = useMemo(
    () =>
      frozenArea(
        rows,
        cols,
        frozenRows,
        frozenColumns,
        {
          width: x.size,
          height: y.size,
        },
        headings,
      ),
    [rows, cols, frozenRows, frozenColumns, x.size, y.size, headings],
  );
  const bodyHeight = Math.max(0, y.size - columnHeader);
  const bodyWidth = Math.max(0, x.size - rowHeader);

  // Pane positions. The main pane and the top pane are placed in the scroll extent, so that
  // they scroll natively between renders; the others are pinned with `position: sticky`.
  const frozenRowsShown = useMemo<PaneRow[]>(
    () =>
      frozen.rows === 0
        ? []
        : rows
            .window(0, frozen.height)
            .filter(({ index, size }) => index < frozen.rows && size > 0)
            .map((item) => ({ ...item, top: item.offset })),
    [frozen.rows, frozen.height, rows],
  );
  const scrollingRows = useMemo<PaneRow[]>(
    () =>
      rows
        .window(y.logical + frozen.fullHeight, Math.max(0, bodyHeight - frozen.fullHeight))
        .filter(({ index, size }) => index >= frozen.rows && size > 0)
        .map((item) => ({ ...item, top: columnHeader + item.offset + y.native - y.logical })),
    [rows, y.logical, y.native, frozen.fullHeight, frozen.rows, bodyHeight, columnHeader],
  );
  // In the strip under the frozen rows, which starts below them.
  const sideTop = columnHeader + frozen.height;
  const sideRows = useMemo(
    () => scrollingRows.map((item) => ({ ...item, top: item.top - sideTop })),
    [scrollingRows, sideTop],
  );
  const frozenColumnsShown = useMemo<PaneColumn[]>(
    () =>
      frozen.columns === 0
        ? []
        : cols
            .window(0, frozen.width)
            .filter(({ index, size }) => index < frozen.columns && size > 0)
            .map((item) => ({ ...item, left: item.offset, label: columnLabel(item.index) })),
    [frozen.columns, frozen.width, cols],
  );
  const scrollingColumns = useMemo<PaneColumn[]>(
    () =>
      cols
        .window(x.logical + frozen.fullWidth, Math.max(0, bodyWidth - frozen.fullWidth))
        .filter(({ index, size }) => index >= frozen.columns && size > 0)
        .map((item) => ({
          ...item,
          left: rowHeader + item.offset + x.native - x.logical,
          label: columnLabel(item.index),
        })),
    [cols, x.logical, x.native, frozen.fullWidth, frozen.columns, bodyWidth, rowHeader],
  );

  const pane = {
    rows,
    cols,
    pictures,
    ranges,
    active,
    data,
    formatAt,
    editing,
    spill,
    merges,
    borders,
    fill,
    drop,
  };
  const table = tableAt(useSheetTables(), active.row, active.col);
  const top = y.logical + frozen.fullHeight;
  const headerTable =
    table?.hasHeader &&
    table.range.startRow >= frozen.rows &&
    rows.offset(table.range.startRow + 1) <= top &&
    rows.offset(table.range.endRow + 1) > top
      ? table
      : undefined;
  const headers = { ranges, resize, onFit, onShow, headerTable };
  const scrolledX = rowHeader + x.native - x.logical;
  const scrolledY = columnHeader + y.native - y.logical;
  const charts = {
    rows,
    cols,
    scrolledX,
    scrolledY,
    frozenRows: frozen.rows,
    frozenColumns: frozen.columns,
  };
  // Where the view ends on the right, in each pane: the cell editor grows up to it.
  const viewRight = x.native + x.size;
  // The cells each pane has: the frozen rows and columns, or the rest.
  const topOwn = useMemo(
    () => ({
      startRow: 0,
      endRow: frozen.rows - 1,
      startCol: frozen.columns,
      endCol: cols.count - 1,
    }),
    [frozen.rows, frozen.columns, cols.count],
  );
  const cornerOwn = useMemo(
    () => ({
      startRow: 0,
      endRow: frozen.rows - 1,
      startCol: 0,
      endCol: frozen.columns - 1,
    }),
    [frozen.rows, frozen.columns],
  );
  const leftOwn = useMemo(
    () => ({
      startRow: frozen.rows,
      endRow: rows.count - 1,
      startCol: 0,
      endCol: frozen.columns - 1,
    }),
    [frozen.rows, rows.count, frozen.columns],
  );
  const mainOwn = useMemo(
    () => ({
      startRow: frozen.rows,
      endRow: rows.count - 1,
      startCol: frozen.columns,
      endCol: cols.count - 1,
    }),
    [frozen.rows, rows.count, frozen.columns, cols.count],
  );
  // The first row in view below the frozen ones, in the sheet's pixels.

  return (
    <div
      className="grid-stage"
      data-chart-picking={pickingChartRange || undefined}
      data-chart-selected={hasSelectedChart ? '' : undefined}
      data-drawing-selected={hasSelectedDrawing ? '' : undefined}
      style={{ width: viewport.stageWidth, height: viewport.stageHeight, zoom: viewport.zoom }}
    >
      <GridGuides
        rows={rows}
        cols={cols}
        view={viewport.view}
        frozen={frozen}
        grid={viewport.ref}
        resizing={resize.resizing}
        zoom={viewport.zoom}
        headings={headings}
        rtl={rtl}
        onFreeze={onFreeze}
      />
      <PageBreakGuides
        rows={rows}
        cols={cols}
        view={viewport.view}
        frozen={frozen}
        rowHeader={rowHeader}
        columnHeader={columnHeader}
      />
      <ChartLayers part="frozen" {...charts} />
      {headings && (
        <div
          className="grid-column-headers"
          role="row"
          aria-rowindex={1}
          style={{ height: columnHeader }}
        >
          <button
            type="button"
            className="grid-corner"
            aria-label="Select all"
            style={{ width: rowHeader }}
            onPointerDown={(e) => e.preventDefault()}
            onClick={onSelectAll}
          />
          {frozen.columns > 0 ? (
            <div className="grid-frozen-headers" style={{ width: frozen.width }}>
              <ColumnHeaders
                {...headers}
                axis={cols}
                items={frozenColumnsShown}
                origin={rowHeader}
                end={frozen.width}
              />
            </div>
          ) : null}
          <ColumnHeaders {...headers} axis={cols} items={scrollingColumns} origin={-x.native} />
        </div>
      )}
      {frozen.rows > 0 ? (
        <div className="grid-band" style={{ height: frozen.height }}>
          <GridPane
            {...pane}
            className="grid-pane-top"
            own={topOwn}
            viewRight={viewRight}
            rowItems={frozenRowsShown}
            colItems={scrollingColumns}
          />
          {headings && (
            <RowHeaders
              {...headers}
              axis={rows}
              items={frozenRowsShown}
              origin={columnHeader}
              end={frozen.height}
            />
          )}
          {frozen.columns > 0 ? (
            <GridPane
              {...pane}
              className="grid-pane-corner"
              own={cornerOwn}
              style={{ width: frozen.width }}
              viewRight={frozen.width}
              rowItems={frozenRowsShown}
              colItems={frozenColumnsShown}
            />
          ) : null}
        </div>
      ) : null}
      <div className="grid-side" style={{ height: Math.max(0, viewport.stageHeight - sideTop) }}>
        {headings && (
          <RowHeaders {...headers} axis={rows} items={sideRows} origin={sideTop - y.native} />
        )}
        {frozen.columns > 0 ? (
          <GridPane
            {...pane}
            className="grid-pane-left"
            own={leftOwn}
            style={{ width: frozen.width }}
            viewRight={frozen.width}
            rowItems={sideRows}
            colItems={frozenColumnsShown}
          />
        ) : null}
      </div>
      <GridPane
        {...pane}
        className="grid-pane-main"
        own={mainOwn}
        viewRight={viewRight}
        rowItems={scrollingRows}
        colItems={scrollingColumns}
      />
      <GridObjects
        rows={rows}
        cols={cols}
        viewport={viewport}
        frozenRows={frozen.rows}
        frozenColumns={frozen.columns}
        charts={<ChartLayers part="scrolling" {...charts} />}
      />
      <CopyMark rows={rows} cols={cols} view={viewport.view} />
      <PasteOptions rows={rows} cols={cols} view={viewport.view} />
      <AutoCorrectOptions rows={rows} cols={cols} view={viewport.view} />
      <FormulaRanges
        rows={rows}
        cols={cols}
        view={viewport.view}
        hit={referenceHit}
        headingWidth={rowHeader}
        headingHeight={columnHeader}
      />
      <PeerRanges
        rows={rows}
        cols={cols}
        view={viewport.view}
        headingWidth={rowHeader}
        headingHeight={columnHeader}
      />
    </div>
  );
}

type PaneProps = {
  className: string;
  style?: CSSProperties;
  /** Where the view ends on the right, in this pane's place. */
  viewRight: number;
  /** The cells this pane has (the frozen ones, or the rest): a merged cell across panes is the
   * one whose top-left it has, and only drawn in the others. */
  own: Range;
  /** The offset of the first row in view in this pane, in the sheet's pixels. */
  /** The rows and columns to draw, placed in this pane. */
  rowItems: PaneRow[];
  colItems: PaneColumn[];
  rows: GridAxis;
  cols: GridAxis;
  pictures: Map<string, Extract<DrawingContent, { type: 'picture' }>>;
  ranges: Range[];
  active: { row: number; col: number };
  data: CellIndex;
  formatAt: (row: number, col: number) => CellFormat | undefined;
  editing: string | undefined;
  spill: SpillRange | undefined;
  merges: Range[];
  borders: CellBorders;
  fill: FillHandle;
  drop: Range | undefined;
};

/** Where the pane's rows and columns are, for what is drawn over them. */
function placementOf(rows: GridAxis, cols: GridAxis, rowItems: PaneRow[], colItems: PaneColumn[]) {
  const [firstRow, lastRow] = [rowItems[0], rowItems.at(-1)];
  const [firstCol, lastCol] = [colItems[0], colItems.at(-1)];
  if (!firstRow || !lastRow || !firstCol || !lastCol) return;
  return {
    rows,
    cols,
    window: {
      startRow: firstRow.index,
      endRow: lastRow.index,
      startCol: firstCol.index,
      endCol: lastCol.index,
    },
    left: firstCol.left - firstCol.offset,
    top: firstRow.top - firstRow.offset,
  } satisfies GridPlacement;
}

/**
 * One pane of cells. Anything drawn over the cells (borders, merges, markers) belongs in here
 * too, placed by the same `top` and `left`, so that it is drawn in every pane alike and clipped
 * by its pane.
 */
function createRangeStabilizer() {
  let prev: Range[] = EMPTY_MERGES;
  return (merges: Range[], window: Range | undefined): Range[] => {
    const next = window ? mergesIn(merges, window) : EMPTY_MERGES;
    prev = stabilizeRanges(prev, next);
    return prev;
  };
}

function GridPane({
  className,
  style: paneStyle,
  viewRight,
  own,
  rowItems: renderedRows,
  colItems: renderedCols,
  rows,
  cols,
  pictures,
  ranges,
  active,
  data,
  formatAt,
  editing,
  spill,
  merges,
  borders,
  fill,
  drop,
}: PaneProps) {
  const placement = useMemo(
    () => placementOf(rows, cols, renderedRows, renderedCols),
    [rows, cols, renderedRows, renderedCols],
  );
  const dropRect = drop && paneRect(drop, renderedRows, renderedCols);
  const window = placement?.window;
  const startRow = window?.startRow;
  const endRow = window?.endRow;
  const startCol = window?.startCol;
  const endCol = window?.endCol;
  const [stabilizeMerges] = useState(createRangeStabilizer);
  const shownMerges = useMemo(
    () =>
      stabilizeMerges(
        merges,
        startRow === undefined ||
          endRow === undefined ||
          startCol === undefined ||
          endCol === undefined
          ? undefined
          : { startRow, endRow, startCol, endCol },
      ),
    [stabilizeMerges, merges, startRow, endRow, startCol, endCol],
  );
  const editor = useEditor();
  const { showFormulas } = editor;
  const conditions = useConditionalWindow(window);
  const conditionsByRow = useMemo(() => {
    if (conditions.size === 0) return EMPTY_ROW_CONDITIONS;
    const byRow = new Map<number, Map<number, ConditionalFormat>>();
    for (const cond of conditions.values()) {
      let rowMap = byRow.get(cond.row);
      if (rowMap === undefined) {
        rowMap = new Map();
        byRow.set(cond.row, rowMap);
      }
      rowMap.set(cond.col, cond);
    }
    return byRow;
  }, [conditions]);
  const conditionAt = useCallback(
    (row: number, col: number) => conditions.get(cellKey(row, col)),
    [conditions],
  );
  const links = useLinks();
  const tableLook = useTableLook(rows);
  const filterRange = useSheetFilter().filter?.range;
  const latest = useLatest(editor);
  // What every row draws with: a new one draws them all again.
  // `data` and `rowConditions` are passed per-row so edits/scrolls redraw only affected rows.
  const shared = useMemo<RowShared>(
    () => ({
      rows,
      cols,
      pictures,
      formatAt,
      merges: shownMerges,
      links,
      tableLook,
      filterRange,
      showFormulas,
      toggleCheckbox: (row, col) => {
        const current = latest();
        current.apply({
          type: 'toggleCheckboxes',
          sheet: current.sheet,
          ranges: [{ startRow: row, startCol: col, endRow: row, endCol: col }],
        });
        current.focusGrid();
      },
    }),
    [
      rows,
      cols,
      pictures,
      formatAt,
      shownMerges,
      links,
      tableLook,
      filterRange,
      showFormulas,
      latest,
    ],
  );

  return (
    <div className={`grid-pane ${className}`} style={paneStyle}>
      {renderedRows.map(({ index: row, top, size: height }) => {
        // Only the active cell's row is given the edit, and only the fill handle's its handle:
        // the other rows are the same as before, and are not drawn again.
        const here = row === active.row;
        return (
          <GridRow
            key={row}
            row={row}
            top={top}
            height={height}
            colItems={renderedCols}
            data={data}
            rowConditions={conditionsByRow.get(row)}
            shared={shared}
            selection={rowSelection(ranges, row, rows, cols)}
            activeCol={here ? active.col : -1}
            editing={here ? editing : undefined}
            viewRight={here ? viewRight : 0}
            fill={fill.corner?.row === row ? fill : undefined}
          />
        );
      })}
      {placement ? (
        <>
          <GridMerges
            {...placement}
            merges={shownMerges}
            ranges={ranges}
            active={active}
            editing={editing}
            viewRight={viewRight}
            own={own}
            fill={fill}
            cellAt={data.get}
            formatAt={formatAt}
            conditionAt={conditionAt}
          />
          {spill ? <SpillOutline spill={spill} at={placement} active={active} /> : null}
          <GridBorders {...placement} borders={borders} merges={shownMerges} />
          <FilterMarks {...placement} />
          <ValidationMarks {...placement} active={active} own={own} />
        </>
      ) : null}
      {dropRect ? <div className="grid-drop-outline" style={dropRect} aria-hidden="true" /> : null}
      <FillMarks fill={fill} rowItems={renderedRows} colItems={renderedCols} />
      <CommentMarks cols={cols} rowItems={renderedRows} colItems={renderedCols} />
      <NoteMarks cols={cols} rowItems={renderedRows} colItems={renderedCols} />
    </div>
  );
}

/** What all the rows of a pane draw with. */
type RowShared = {
  rows: GridAxis;
  cols: GridAxis;
  pictures: Map<string, Extract<DrawingContent, { type: 'picture' }>>;
  formatAt: (row: number, col: number) => CellFormat | undefined;
  /** The merged cells in the pane's view. */
  merges: Range[];
  links: ReturnType<typeof useLinks>;
  tableLook: ReturnType<typeof useTableLook>;
  filterRange: Range | undefined;
  showFormulas: boolean;
  toggleCheckbox: (row: number, col: number) => void;
};

type RowProps = {
  row: number;
  top: number;
  height: number;
  colItems: PaneColumn[];
  data: CellIndex;
  rowConditions: RowConditions | undefined;
  shared: RowShared;
  selection: RowSelection;
  /** The active cell's column, when it is on this row; -1 when not. */
  activeCol: number;
  /** The edit under way, when its cell is on this row. */
  editing: string | undefined;
  viewRight: number;
  /** The fill handle, when it is on this row. */
  fill: FillHandle | undefined;
};

function sameColumns(a: PaneColumn[], b: PaneColumn[]) {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((c, i) => {
        const d = b[i];
        return (
          d !== undefined &&
          c.index === d.index &&
          c.offset === d.offset &&
          c.size === d.size &&
          c.left === d.left
        );
      }))
  );
}

/** A row is drawn again only when what it shows changes: typing in a cell draws its row only. */
const GridRow = memo(
  function GridRow({
    row,
    top,
    height,
    colItems: renderedCols,
    data,
    rowConditions,
    shared,
    selection,
    activeCol,
    editing,
    viewRight,
    fill,
  }: RowProps) {
    const {
      rows,
      cols,
      pictures,
      formatAt,
      merges: shownMerges,
      links,
      tableLook,
      filterRange,
      showFormulas,
      toggleCheckbox,
    } = shared;
    const cellAt = data.get;
    const nextInputColumn = data.nextInputColumn;
    const edges = sheetEdges(rows, cols, row, -1);

    function labelWidth(col: number, offset: number) {
      let stop = nextInputColumn(row, col) ?? cols.count;
      for (const m of shownMerges) {
        if (m.startRow <= row && row <= m.endRow && m.startCol > col)
          stop = Math.min(stop, m.startCol);
      }
      if (col < activeCol && editing !== undefined) {
        stop = Math.min(stop, activeCol);
      }
      return cols.offset(stop) - offset - 1;
    }

    return (
      <div role="row" aria-rowindex={row + 2} className="grid-row" style={{ top, height }}>
        {renderedCols.map(({ index: col, offset: colOffset, left, size: width, label }) => {
          // A merged cell is drawn whole by GridMerges.
          if (mergeAt(shownMerges, row, col)) return null;
          const cell = cellAt(row, col);
          const input = cell?.input;
          // With formulas shown (Ctrl+`), a formula is shown as text, as typed.
          const asFormula = showFormulas && isFormula(input);
          const value: Value | undefined =
            asFormula && input !== undefined ? { type: 'text', value: input } : cell?.value;
          const style = value?.type === 'error' ? 'formula-error' : (value?.type ?? '');
          const isActive = col === activeCol;
          const shown = isActive && editing !== undefined;
          const { selected, edges: selectionEdges } = selectionStyle(selection, col);
          const key = cellKey(row, col);
          const condition = rowConditions?.get(col);
          const format = effectiveCellFormat(formatAt(row, col), condition);
          const renderedCell = withConditionalNumber(cell, condition);
          const text = shown
            ? editing
            : cell === undefined
              ? undefined
              : asFormula
                ? input
                : condition?.hideValue
                  ? undefined
                  : format?.wrap === 'shrink'
                    ? renderedCell?.display
                    : fitNumber(renderedCell, format, width);
          const look = cellLook(format, value, text, shown ? undefined : width);
          const picture = pictures.get(key);
          const table = tableLook(row, col, cell, value, `${label}${row + 1}`, isActive);
          const filterHeader =
            filterRange !== undefined &&
            row === filterRange.startRow &&
            col >= filterRange.startCol &&
            col <= filterRange.endCol &&
            width >= FILTER_BUTTON_ROOM - 2;
          // Text overflows into the empty cells to its right, unless it wraps or is clipped.
          const maxWidth = filterHeader
            ? Math.max(0, width - FILTER_BUTTON_ROOM)
            : !shown &&
                value?.type === 'text' &&
                text &&
                look.wrap === 'overflow' &&
                look.align === 'left'
              ? labelWidth(col, colOffset)
              : undefined;
          return (
            <div
              key={col}
              role="gridcell"
              aria-colindex={col + 2}
              aria-label={`${label}${row + 1}`}
              aria-selected={selected}
              className={`grid-cell ${shown ? 'editing' : style}${isActive ? ' active-cell' : ''}${selectionEdges}${edges}${col === cols.shown(0, 1) ? ' sheet-left' : ''}${links.has(key) ? ' linked' : ''} ${table?.className ?? ''}`}
              style={{ ...table?.style, ...look.box, left, width }}
            >
              {condition ? <ConditionMarks condition={condition} /> : null}
              {format?.diagonalDown || format?.diagonalUp ? (
                <CellDiagonals format={format} />
              ) : null}
              {shown ? (
                <CellEditor
                  text={editing}
                  look={look}
                  width={width}
                  height={height}
                  room={viewRight - left}
                />
              ) : picture ? (
                <Picture content={picture} />
              ) : format?.checkbox && !asFormula && value?.type === 'bool' ? (
                <button
                  type="button"
                  className="grid-standalone-checkbox"
                  role="checkbox"
                  aria-label={`Checkbox ${label}${row + 1}`}
                  aria-checked={value.value}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={() => toggleCheckbox(row, col)}
                >
                  {value.value ? '✓' : ''}
                </button>
              ) : table?.content !== undefined ? (
                table.content
              ) : text ? (
                <span
                  className={
                    filterHeader
                      ? 'grid-filter-label'
                      : maxWidth === undefined
                        ? undefined
                        : 'grid-label'
                  }
                  style={{
                    paddingInline: Math.min(4, (width - 1) / 2),
                    ...look.text,
                    ...(maxWidth === undefined || filterHeader ? {} : look.label),
                    // A number format's colour ([Red]) wins over the text colour, as in Sheets.
                    ...(asFormula || renderedCell?.color === undefined || shown
                      ? {}
                      : { color: renderedCell.color }),
                    maxWidth,
                    ...(filterHeader
                      ? {
                          paddingInline: Math.max(0, Math.min(4, (width - FILTER_BUTTON_ROOM) / 2)),
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'clip',
                        }
                      : {}),
                  }}
                >
                  {!asFormula &&
                  renderedCell?.fill !== undefined &&
                  text === renderedCell.display ? (
                    <CellFill fill={renderedCell.fill} />
                  ) : (
                    (look.shown ?? text)
                  )}
                </span>
              ) : null}
              {isActive && !shown && !asFormula && mayLink(input) ? (
                <LinkErrorMark
                  row={row}
                  col={col}
                  fallback={value?.type === 'error' ? text : undefined}
                />
              ) : isActive && !shown && value?.type === 'error' && text ? (
                <FormulaErrorMark message={text} />
              ) : null}
              {table?.extra}
              {fill && fill.corner?.col === col ? (
                <FillHandleMark fill={fill} row={row} col={col} />
              ) : null}
            </div>
          );
        })}
      </div>
    );
  },
  (a, b) =>
    a.row === b.row &&
    a.top === b.top &&
    a.height === b.height &&
    a.shared === b.shared &&
    a.activeCol === b.activeCol &&
    a.editing === b.editing &&
    a.viewRight === b.viewRight &&
    a.fill === b.fill &&
    a.data.rowEquals(a.row, b.data) &&
    sameRowConditions(a.rowConditions, b.rowConditions) &&
    sameColumns(a.colItems, b.colItems) &&
    sameSelection(a.selection, b.selection),
);

function SpillOutline({
  spill,
  at,
  active,
}: {
  spill: SpillRange;
  at: GridPlacement;
  active: { row: number; col: number };
}) {
  const { range, blocked } = spill;
  const drawn = {
    startRow: Math.max(range.startRow, at.window.startRow),
    startCol: Math.max(range.startCol, at.window.startCol),
    endRow: Math.min(range.endRow, at.window.endRow),
    endCol: Math.min(range.endCol, at.window.endCol),
  };
  if (drawn.startRow > drawn.endRow || drawn.startCol > drawn.endCol) return null;
  const primary = contains(drawn, active.row, active.col);
  const address = `${toA1(range.startRow, range.startCol)}:${toA1(range.endRow, range.endCol)}`;
  return (
    <div
      className="spill-outline"
      data-blocked={blocked || undefined}
      role={primary ? 'img' : undefined}
      aria-label={
        primary ? `${blocked ? 'Blocked spill range' : 'Spill range'} ${address}` : undefined
      }
      aria-hidden={primary ? undefined : true}
      style={{
        ...rangeBox(at, drawn),
        borderTopColor: drawn.startRow === range.startRow ? undefined : 'transparent',
        borderBottomColor: drawn.endRow === range.endRow ? undefined : 'transparent',
        borderLeftColor: drawn.startCol === range.startCol ? undefined : 'transparent',
        borderRightColor: drawn.endCol === range.endCol ? undefined : 'transparent',
      }}
    />
  );
}

import { protectedSheet, sheetPolicy, selectableLine } from './protection/policy.ts';
import { useSheetMode } from './sheetMode.ts';
import {
  type CellRef,
  type CellView,
  type InsertShift,
  type Op,
  type Range,
  toA1,
} from '@usual-office/core/sheets';
import {
  type KeyboardEvent,
  type PointerEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useEffect,
  useState,
} from 'react';

import { useAutoScroll } from './autoScroll.ts';
import {
  applyBorderGesture,
  type BorderDrawing,
  type BorderSide,
  stopBorderDrawing,
  useBorderDrawing,
} from './borders/drawing.ts';
import { pasteChart } from './chart/chartClipboard.ts';
import { useSelectedChart } from './chart/chartStore.ts';
import { clipboardEvents } from './clipboard.ts';
import { useEditor } from './editor.tsx';
import { dateInput, DateEntryPicker } from './formula/DateEntryPicker.tsx';
import { FormulaBarField } from './formula/FormulaBarField.tsx';
import { openPanel } from './panels.ts';
import { drawingGroupName, drawingName } from './ribbon/insert/drawingActions.ts';
import { anchorAt, boxAt, cascade, chartBox } from './ribbon/insert/geometry.ts';
import { pivotName } from './ribbon/insert/pivot/model.ts';
import { useObjects } from './ribbon/insert/objectStore.ts';
import { BAR_LINES, BarResize, barHeight, NameBoxList } from './ribbon/FormulaBarParts.tsx';
import { Icon } from '../editor/ribbon/Icon.tsx';
import { useCellEditing } from './formula/useCellEditing.tsx';
import {
  type AxisRun,
  clamp,
  COLUMN_HEADER,
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  frozenArea,
  GridAxis,
  type HiddenRun,
  ROW_HEADER,
  SCROLL_BAR,
} from './gridGeometry.ts';
import { fitOps, resizeOps, resizeTargets } from './gridFit.ts';
import {
  across,
  between,
  cellArea,
  contains,
  cycleSelection,
  selectionAddress,
  type Dimension,
  extend,
  growToMerges,
  indexCells,
  mergesIn,
  sameRange,
  type Selection,
  type SelectionKind,
  selectCell,
  topLeft,
} from './gridSelection.ts';
import { GridWindow } from './GridWindow.tsx';
import { HeaderMenu } from './menu/HeaderMenu.tsx';
import { OutlineFrame } from './outline/OutlineFrame.tsx';
import { openPickerAt } from './table/tableActions.ts';
import { openMessage } from './ribbon/data/message.tsx';
import { ValidationAlert } from './validation/ValidationAlert.tsx';
import { ValidationListPopup } from './validation/ValidationListPopup.tsx';
import { needsCellFit, rowRuns, sameAxisRuns } from './rowFit.ts';
import { GridScrollbars } from './GridScrollbars.tsx';
import { absoluteRef } from './ribbon/formulas/definedNames.ts';
import { resolveNameBox } from './ribbon/NameBoxReference.ts';
import { runShortcut } from './shortcuts.ts';
import { useViewOptions } from './viewOptions.ts';
import { useGridViewport } from './useGridViewport.ts';
import { useFillHandle } from './fill/useFillHandle.ts';
import { FilterPopups } from './filter/FilterPopups.tsx';
import { useSheetFilter } from './filter/sheetFilter.ts';
import { visibleBands } from './filter/visibleRows.ts';
import { TaskPaneHost } from './ribbon/hosts.tsx';
import { inEditor, surfaceOf } from './scope.ts';
import { deepActiveElement, treeOf } from '../shadow.ts';

const ORIGIN = { row: 0, col: 0 };
const EMPTY_CELLS: CellView[] = [];

// Shared by every editor on the page: kept by what it is made of (the row count and runs).
let cachedRowAxis: { rowCount: number; runs: AxisRun[]; axis: GridAxis } | undefined;

function buildRowAxis(rowCount: number, runs: AxisRun[]): GridAxis {
  if (
    cachedRowAxis &&
    cachedRowAxis.rowCount === rowCount &&
    sameAxisRuns(cachedRowAxis.runs, runs)
  ) {
    return cachedRowAxis.axis;
  }
  const axis = new GridAxis(rowCount, DEFAULT_ROW_HEIGHT, runs);
  cachedRowAxis = { rowCount, runs, axis };
  return axis;
}

function readSpill(
  workbook: ReturnType<typeof useEditor>['workbook'],
  sheet: string,
  _cellsVersion: number,
  row: number,
  col: number,
) {
  return workbook.spillRange(sheet, { row, col });
}
/** The title of the message box for an insertion refused for the cells it would push off. */
const OFF_SHEET_TITLE = "Can't insert cells";
const MOVES: Record<string, [Dimension, number]> = {
  ArrowUp: ['row', -1],
  ArrowDown: ['row', 1],
  ArrowLeft: ['col', -1],
  ArrowRight: ['col', 1],
};

type Drag = { pointer: number; kind: SelectionKind; clickToReveal: CellRef | undefined };
type RangeDrag = {
  source: Range;
  active: CellRef;
  anchor: CellRef;
  startX: number;
  startY: number;
  shift: InsertShift;
  target: Range;
};
/** Where a pointer is: an event's, or one moved into the cells while the grid scrolls. */
type PointerAt = { pointerId: number; clientX: number; clientY: number };

/** The formula bar keeps the keyboard even when typing edits a cell. Mounting another cell input
 * at the start of editing would lose the keys typed before it could take focus. */
export function Grid({ readOnly: history = false }: { readOnly?: boolean }) {
  const viewing = useSheetMode() === 'Viewing';
  const readOnly = history || viewing;
  const editor = useEditor();
  const { drawing: objectId, drawings: selectedDrawings, pivot: pivotId } = useObjects();
  const chartId = useSelectedChart();
  const { sheet, selection, setSelection, workbook } = editor;
  const sheetDrawings = objectId === undefined ? [] : workbook.drawings(sheet);
  const namedObject = sheetDrawings.find((item) => item.id === objectId);
  const groupId = namedObject?.details?.group;
  const groupName =
    groupId !== undefined && selectedDrawings.length > 1
      ? drawingGroupName(groupId, sheetDrawings)
      : undefined;
  const chartIndex = chartId
    ? workbook.charts(sheet).findIndex((chart) => chart.id === chartId)
    : -1;
  const chartName = chartIndex >= 0 ? `Chart ${chartIndex + 1}` : undefined;
  const pivots = pivotId ? workbook.pivotTables(sheet) : [];
  const pivotLabel =
    pivotId && pivots.some((pivot) => pivot.id === pivotId)
      ? pivotName(pivots, pivotId)
      : undefined;
  const objectName =
    chartName ??
    groupName ??
    (namedObject === undefined ? pivotLabel : drawingName(namedObject, sheetDrawings));
  const { headings, formulaBar } = useViewOptions();
  const rowHeader = headings ? ROW_HEADER : 0;
  const columnHeader = headings ? COLUMN_HEADER : 0;
  const rtl = editor.view.pageLayout.rightToLeft;
  const input = editor.cellInput;
  const { layout, formats, merges } = editor.view;
  const { rowCount, columnCount } = layout;
  const data = useMemo(() => editor.view.data ?? indexCells(editor.view.cells), [editor.view]);
  const formatAt = useMemo(() => formats.at.bind(formats), [formats]);
  const { filtered } = useSheetFilter();
  const onClear = (ranges: Range[]) => {
    const visible = ranges.flatMap((range) => visibleBands(range, filtered));
    if (visible.length) editor.apply({ type: 'clearCells', sheet, ranges: visible });
  };
  const hasCellFitFormats = useMemo(
    () => formats.regions.some(({ format }) => needsCellFit(format)),
    [formats],
  );
  // Bounded viewport window + height cache for wrapped/rotated row fitting (avoids 100k-row scans).
  const [fitBand, setFitBand] = useState<{ startRow: number; endRow: number }>(() => ({
    startRow: 0,
    endRow: 255,
  }));
  const fitCache = useMemo(
    () =>
      hasCellFitFormats && formats && layout.columns && merges
        ? new Map<number, number>()
        : undefined,
    [hasCellFitFormats, formats, layout.columns, merges],
  );
  const rowFitCells = hasCellFitFormats ? data : EMPTY_CELLS;
  const rows = useMemo(
    () =>
      buildRowAxis(
        rowCount,
        rowRuns(
          layout,
          formats,
          rowFitCells,
          merges,
          filtered,
          hasCellFitFormats
            ? {
                startRow: fitBand.startRow,
                endRow: fitBand.endRow,
                frozenRows: layout.frozenRows,
                cache: fitCache,
              }
            : undefined,
        ),
      ),
    [
      rowCount,
      layout,
      formats,
      rowFitCells,
      merges,
      filtered,
      hasCellFitFormats,
      fitBand,
      fitCache,
    ],
  );
  const cols = useMemo(
    () =>
      new GridAxis(
        columnCount,
        DEFAULT_COLUMN_WIDTH,
        layout.columns.map(({ col, end, width, hidden }) => ({
          start: col,
          end: end ?? col,
          size: width,
          hidden,
        })),
      ),
    [columnCount, layout.columns],
  );
  const { zoom, setZoom } = editor;
  const { active: activeCell } = selection;
  const used = editor.view.used;
  // The grid scrolls over what the sheet uses, the active cell and the frozen panes, and a view
  // more (see useGridViewport), as Excel's does: not over its million rows at once.
  const usedRows = Math.max(used?.row ?? 0, activeCell.row, layout.frozenRows) + 1;
  const usedCols = Math.max(used?.col ?? 0, activeCell.col, layout.frozenColumns) + 1;
  const viewport = useGridViewport(
    {
      usedWidth: cols.offset(Math.min(columnCount, usedCols)),
      usedHeight: rows.offset(Math.min(rowCount, usedRows)),
      width: cols.total,
      height: rows.total,
    },
    zoom,
  );
  const scrollRaf = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      if (scrollRaf.current !== undefined) cancelAnimationFrame(scrollRaf.current);
    },
    [],
  );
  // Lazily advance the wrapped/rotated row-fit scan band when scrolling outside the measured band.
  const viewTopLogical = viewport.view.y.logical;
  const viewHeight = viewport.view.y.size;
  useEffect(() => {
    if (!hasCellFitFormats) return;
    const firstRow = rows.at(viewTopLogical);
    const lastRow = rows.at(viewTopLogical + Math.max(viewHeight, 600));
    if (firstRow >= fitBand.startRow && lastRow <= fitBand.endRow) return;
    const id = requestAnimationFrame(() => {
      setFitBand({
        startRow: Math.max(0, firstRow - 128),
        endRow: Math.min(rowCount - 1, lastRow + 128),
      });
    });
    return () => cancelAnimationFrame(id);
  }, [
    hasCellFitFormats,
    viewTopLogical,
    viewHeight,
    rows,
    rowCount,
    fitBand.startRow,
    fitBand.endRow,
  ]);
  // Where a run of Tabs began: Enter then goes to the next row in that column, as in Sheets.
  const tabStart = useRef<number>(undefined);
  // A cell to bring into view once the grid has rendered with it in its scroll extent.
  const pendingAddress = useRef<{ sheet: string; cell: CellRef; top?: number; left?: number }>(
    undefined,
  );
  const zoomOrigin = useRef<CellRef>(undefined);
  const [sizing, setSizing] = useState(false);
  const [datePicker, setDatePicker] = useState<{ today: Date; anchor: DOMRect }>();
  const [nameDraft, setNameDraft] = useState<string>();
  // Renders the grid again for a cell to bring into view (`pendingAddress`).
  const [, setReach] = useState(0);
  // The formula bar shows more lines while expanded, as Excel's ⌄ at its end does; how many,
  // its bottom edge dragged sets.
  const [barExpanded, setBarExpanded] = useState(false);
  const [barLines, setBarLines] = useState(BAR_LINES);
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number; axis: 'row' | 'col' }>();
  const drag = useRef<Drag>(undefined);
  const rangeDrag = useRef<RangeDrag>(undefined);
  const [drop, setDrop] = useState<Range>();
  // The pointer of a drag over the cells (a selection, or a reference pointed at).
  const dragPointer = useRef<number>(undefined);
  const { active, last, prior } = selection;
  const activeArea = cellArea(merges, active);
  const ranges = [...prior, last];
  const current = data.get(active.row, active.col);
  // The edit under way, kept by the editor: a formula's goes on while another sheet is shown.
  const formula = useCellEditing(editor, active, current?.input ?? '', {
    hit,
    go,
    reveal,
    step: (from, axis, delta, jump) =>
      jump
        ? shownCell(
            data.jump(from, axis, delta, axis === 'row' ? rowCount : columnCount),
            delta < 0 ? -1 : 1,
          )
        : step(from, axis, delta),
  });
  const { editing, setEditing } = formula;
  const isEditing = editing !== undefined;
  const cellsVersion = editor.parts.cells;
  const activeRow = active.row;
  const activeCol = active.col;
  const hasSpills = editor.sheets.find((s) => s.id === sheet)?.hasSpills ?? true;
  const isBlockedSpill = current?.value.type === 'error' && current.value.value === '#SPILL!';
  const spill = useMemo(
    () =>
      isEditing || (!hasSpills && !isBlockedSpill)
        ? undefined
        : readSpill(workbook, sheet, cellsVersion, activeRow, activeCol),
    [isEditing, hasSpills, isBlockedSpill, workbook, sheet, cellsVersion, activeRow, activeCol],
  );
  const ghost =
    spill !== undefined &&
    (spill.range.startRow !== active.row || spill.range.startCol !== active.col);

  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (mounted.current) return;
    mounted.current = true;
    if (!deepActiveElement()?.closest('.doc-tabs input, [role=combobox][type=search]')) {
      input.current?.focus({ preventScroll: true });
    }
    reveal(active);
  });

  const gridRef = viewport.ref;
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const wheel = (e: WheelEvent) => {
      if (!e.deltaX && !e.deltaY) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const direction = Math.sign(e.deltaY || e.deltaX);
        setZoom(clamp(Math.round(zoom * 100) - direction * 10, 10, 400) / 100);
        return;
      }
      const vertical =
        e.deltaMode === 2
          ? grid.clientHeight
          : e.deltaMode === 1
            ? DEFAULT_ROW_HEIGHT * zoom
            : 1.2 * zoom;
      const horizontal =
        e.deltaMode === 2 ? grid.clientWidth : e.deltaMode === 1 ? DEFAULT_COLUMN_WIDTH * zoom : 1;
      if (e.shiftKey && e.deltaX === 0) grid.scrollBy(e.deltaY * horizontal, 0);
      else grid.scrollBy(e.deltaX * horizontal, e.deltaY * vertical);
    };
    grid.addEventListener('wheel', wheel, { passive: false });
    return () => grid.removeEventListener('wheel', wheel);
  }, [gridRef, setZoom, zoom]);
  // Inserting that would push cells off the sheet is refused with Excel's message box.
  const refusal = editor.error;
  useEffect(() => {
    if (refusal?.code !== 'cells_off_sheet') return;
    editor.setError(undefined);
    openMessage(editor, OFF_SHEET_TITLE, refusal.message);
  }, [refusal, editor]);
  useImperativeHandle(editor.goToCell, () => go);
  useImperativeHandle(editor.chartPlacement, () => (range, size, centered) => {
    const left = cols.offset(range.startCol);
    const top = rows.offset(range.startRow);
    const width = cols.offset(range.endCol + 1) - left;
    const height = rows.offset(range.endRow + 1) - top;
    const source = { x: left, y: top, width, height };
    const grid = viewport.ref.current;
    const frozenX = cols.offset(layout.frozenColumns);
    const frozenY = rows.offset(layout.frozenRows);
    const view = {
      x: viewport.view.x.logical + frozenX,
      y: viewport.view.y.logical + frozenY,
      width: (grid?.clientWidth ?? 0) / zoom - rowHeader - frozenX - SCROLL_BAR,
      height: (grid?.clientHeight ?? 0) / zoom - columnHeader - frozenY - SCROLL_BAR,
    };
    const box =
      centered && grid
        ? chartBox(view, source, size)
        : { ...size, x: Math.max(frozenX, left + width) + 16, y: Math.max(frozenY, top) };
    const existing = workbook
      .charts(sheet)
      .map((chart) => boxAt(rows, cols, chart.anchor, chart.width, chart.height));
    const point = cascade(box, existing, source);
    return anchorAt(rows, cols, point.x, point.y);
  });
  useImperativeHandle(editor.zoomToSelection, () => () => {
    const box = viewport.ref.current;
    if (!box) return;
    const { startRow, endRow, startCol, endCol } = selection.last;
    const left = Math.max(0, cols.offset(startCol) - cols.offset(layout.frozenColumns));
    const top = Math.max(0, rows.offset(startRow) - rows.offset(layout.frozenRows));
    const width = cols.offset(endCol + 1) - left + rowHeader + SCROLL_BAR;
    const height = rows.offset(endRow + 1) - top + columnHeader + SCROLL_BAR;
    zoomOrigin.current = { row: startRow, col: startCol };
    editor.setZoom(
      Math.floor(Math.min(box.clientWidth / width, box.clientHeight / height) * 100) / 100,
    );
    editor.focusGrid();
  });
  useLayoutEffect(() => {
    const origin = zoomOrigin.current;
    if (origin !== undefined) {
      zoomOrigin.current = undefined;
      viewport.scrollTo(
        Math.max(0, cols.offset(origin.col) - cols.offset(layout.frozenColumns)),
        Math.max(0, rows.offset(origin.row) - rows.offset(layout.frozenRows)),
      );
    }
    const target = pendingAddress.current;
    if (!target) return;
    pendingAddress.current = undefined;
    if (target.sheet === sheet) reveal(target.cell, target.top, target.left);
  });

  function focusCells() {
    input.current?.focus({ preventScroll: true });
  }

  function commit() {
    formula.commit();
  }

  /** The frozen rows and columns, as the view is now. */
  function frozenNow(view = viewport.read()) {
    return frozenArea(
      rows,
      cols,
      layout.frozenRows,
      layout.frozenColumns,
      {
        width: view.x.size,
        height: view.y.size,
      },
      headings,
    );
  }

  /** Scrolls a cell into the view. A frozen row or column is always in view; any other is
   * brought into the part that scrolls, not behind the frozen ones. */
  function reveal(at: CellRef, top?: number, leftStart?: number) {
    const view = viewport.read();
    const { x, y } = view;
    // Past the scroll extent (it grows with the active cell): once the grid has rendered again.
    if (
      rows.offset(at.row + 1) > y.logicalMax + y.size ||
      cols.offset(at.col + 1) > x.logicalMax + x.size
    ) {
      if (pendingAddress.current === undefined) {
        pendingAddress.current = {
          sheet,
          cell: at,
          ...(top === undefined ? {} : { top }),
          ...(leftStart === undefined ? {} : { left: leftStart }),
        };
        setReach((n) => n + 1);
      }
      return;
    }
    const frozen = frozenNow(view);
    const startX = leftStart ?? x.logical;
    const left =
      at.col < frozen.columns
        ? startX
        : cols.reveal(
            at.col,
            startX + frozen.fullWidth,
            // Not under the scroll bar over the cells' edge.
            Math.max(0, x.size - rowHeader - frozen.fullWidth - SCROLL_BAR),
          ) - frozen.fullWidth;
    const start = top ?? y.logical;
    const down =
      at.row < frozen.rows
        ? start
        : rows.reveal(
            at.row,
            start + frozen.fullHeight,
            Math.max(0, y.size - columnHeader - frozen.fullHeight - SCROLL_BAR),
          ) - frozen.fullHeight;
    viewport.scrollTo(left, down);
  }

  function go(at: CellRef, top?: number) {
    const next = selectCell(merges, at);
    setSelection(next);
    reveal(next.active, top);
  }

  /** The next cell along an axis from the active cell, past the merged cell it may be. */
  function leave(from: CellRef, axis: Dimension, delta: number): CellRef {
    const area = cellArea(merges, from);
    const edge =
      axis === 'row'
        ? delta > 0
          ? area.endRow
          : area.startRow
        : delta > 0
          ? area.endCol
          : area.startCol;
    return step({ ...from, [axis]: edge }, axis, delta);
  }

  /** Extends the selection, grown over merged cells; shrinking skips a merged cell whole. */
  function extendOver(axis: Dimension, advance: (from: CellRef) => CellRef): Selection {
    let from = selection;
    for (;;) {
      const stepped = extend(from, axis, advance, activeArea);
      const widened = { ...stepped, last: growToMerges(stepped.last, merges) };
      if (!sameRange(widened.last, last) || sameRange(stepped.last, from.last)) return widened;
      from = stepped;
    }
  }

  /** Moves along an axis, past hidden rows and columns; stays when all that way are hidden. */
  function step(from: CellRef, axis: Dimension, delta: number): CellRef {
    const along = axis === 'row' ? rows : cols;
    const direction = delta < 0 ? -1 : 1;
    let next = along.nearestShown(from[axis] + delta, direction);
    if (protectedSheet(editor)) {
      const allowed = sheetPolicy(editor).allowed;
      const locked = allowed.includes('selectLockedCells'),
        unlocked = allowed.includes('selectUnlockedCells');
      if (!locked && !unlocked) return from;
      if (locked && unlocked) return { ...from, [axis]: next };
      for (;;) {
        const candidate = { ...from, [axis]: next };
        const pos = selectableLine(
          editor.unlockedAreas,
          candidate.row,
          candidate.col,
          axis,
          direction,
          unlocked,
        );
        if (pos === undefined || pos < 0 || pos >= (axis === 'row' ? rowCount : columnCount))
          return from;
        if (pos === next) break;
        const visible = along.nearestShown(pos, direction);
        if ((visible - next) * direction <= 0) return from;
        next = visible;
      }
    }
    return { ...from, [axis]: next };
  }

  /** A cell reached by a jump, moved off hidden rows and columns the way it went. */
  function shownCell(at: CellRef, direction: 1 | -1 = 1): CellRef {
    return { row: rows.nearestShown(at.row, direction), col: cols.nearestShown(at.col, direction) };
  }

  function page(delta: number, axis: Dimension) {
    const view = viewport.read();
    const horizontal = axis === 'col';
    const scroll = horizontal ? view.x : view.y;
    const along = horizontal ? cols : rows;
    const frozen = frozenNow(view);
    const extent = horizontal ? frozen.fullWidth : frozen.fullHeight;
    const header = horizontal ? rowHeader : columnHeader;
    const { first, count } = along.wholeRows(
      scroll.logical + extent,
      Math.max(0, scroll.size - header - extent),
    );
    if (count === 0) return;
    const next = selectCell(merges, step(active, axis, delta * count));
    const start = along.offset(clamp(first + delta * count, 0, along.count - 1)) - extent;
    setSelection(next);
    if (horizontal) reveal(next.active, undefined, Math.max(0, start));
    else reveal(next.active, clamp(start, 0, scroll.logicalMax));
  }

  function activeRect() {
    const grid = viewport.ref.current;
    return (
      grid
        ?.querySelector(`[role="gridcell"][aria-label="${toA1(active.row, active.col)}"]`)
        ?.getBoundingClientRect() ?? grid?.getBoundingClientRect()
    );
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (rangeDrag.current !== undefined) {
      if (e.key === 'Escape') cancelDrag();
      e.preventDefault();
      return;
    }
    if (datePicker !== undefined && e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      const picker = treeOf(e.currentTarget).querySelector('.grid-date-picker');
      (
        picker?.querySelector<HTMLButtonElement>('[aria-current="date"]') ??
        picker?.querySelector<HTMLButtonElement>('[data-date-day]')
      )?.focus();
      return;
    }
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Tab') setDatePicker(undefined);
    if (formula.onKey(e)) return;
    if (e.ctrlKey && !e.altKey && !e.metaKey && !readOnly) {
      if (!ghost && (e.code === 'Semicolon' || e.key === ';' || e.key === ':')) {
        e.preventDefault();
        const now = new Date();
        const hour = now.getHours();
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const text = e.shiftKey
          ? `${hour % 12 || 12}:${minutes} ${hour < 12 ? 'AM' : 'PM'}`
          : dateInput(now);
        if (editing === undefined) {
          setEditing(text);
          const anchor = activeRect();
          if (!e.shiftKey && anchor) setDatePicker({ today: now, anchor });
        } else {
          const field = e.currentTarget;
          const prefix = field.value.slice(0, field.selectionStart);
          const separate = e.shiftKey && /\d{1,2}\/\d{1,2}\/\d{4}$/.test(prefix);
          field.setRangeText(
            separate ? ' ' + text : text,
            field.selectionStart,
            field.selectionEnd,
            'end',
          );
          editor.edit.update({ text: field.value, caret: field.selectionEnd, pointing: undefined });
        }
        return;
      }
      const digit =
        e.code === 'Digit9' || ['9', '('].includes(e.key)
          ? 9
          : e.code === 'Digit0' || ['0', ')'].includes(e.key)
            ? 0
            : undefined;
      if (digit !== undefined && editing === undefined) {
        e.preventDefault();
        editor.apply(
          ranges.map((range) => ({
            type:
              digit === 9
                ? e.shiftKey
                  ? 'showRows'
                  : 'hideRows'
                : e.shiftKey
                  ? 'showColumns'
                  : 'hideColumns',
            sheet,
            start: digit === 9 ? range.startRow : range.startCol,
            end: digit === 9 ? range.endRow : range.endCol,
          })),
        );
        return;
      }
    }
    if (runShortcut(e, editor, editing !== undefined)) return;
    // Let the shared tab bar handle workbook navigation after validation-list shortcuts.
    if (e.altKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    if (e.ctrlKey && ['PageUp', 'PageDown'].includes(e.key)) return;
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      commit();
      const axis = e.key === 'Enter' ? 'row' : 'col';
      const direction = e.shiftKey ? -1 : 1;
      if (prior.length > 0 || !sameRange(last, activeArea)) {
        const at = cycleSelection(selection, axis, direction, rows, cols, merges);
        setSelection({ ...selection, active: at });
        reveal(at);
        return;
      }
      if (axis === 'col') {
        tabStart.current ??= active.col;
        return go(leave(active, axis, direction));
      }
      const back = e.shiftKey ? undefined : tabStart.current;
      tabStart.current = undefined;
      return go(leave(back === undefined ? active : { ...active, col: back }, axis, direction));
    }
    // Moving any other way ends the run of Tabs; typing does not.
    if (e.key.length > 1) tabStart.current = undefined;
    if (e.key === 'Escape') {
      e.preventDefault();
      return setEditing(undefined);
    }
    if (editing !== undefined) return;

    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      reveal(active);
      requestAnimationFrame(() => {
        const rect = activeRect();
        if (rect)
          editor.setContextMenu({ x: rtl ? rect.left : rect.right, y: rect.top, keyboard: true });
      });
      return;
    }

    const ctrl = e.ctrlKey || e.metaKey;
    const move = MOVES[e.key];
    if (move !== undefined) {
      e.preventDefault();
      const [axis, physical] = move;
      const delta = axis === 'col' && rtl ? -physical : physical;
      const jump = (from: CellRef) =>
        shownCell(
          data.jump(from, axis, delta, axis === 'row' ? rowCount : columnCount),
          delta < 0 ? -1 : 1,
        );
      if (e.shiftKey) {
        setSizing(true);
        setSelection(extendOver(axis, ctrl ? jump : (from) => step(from, axis, delta)));
        reveal(active);
      } else go(ctrl ? jump(active) : leave(active, axis, delta));
    } else if (e.key === 'Home') {
      e.preventDefault();
      go(shownCell(ctrl ? ORIGIN : { row: active.row, col: 0 }));
    } else if (ctrl && e.key === 'End') {
      e.preventDefault();
      go(shownCell(data.end, -1));
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      page((e.key === 'PageDown' ? 1 : -1) * (e.altKey && rtl ? -1 : 1), e.altKey ? 'col' : 'row');
    } else if (ctrl && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      const region = growToMerges(data.currentRegion(active), merges);
      setSelection({
        active,
        prior: [],
        last:
          prior.length === 0 && (sameRange(last, region) || sameRange(last, all)) ? all : region,
      });
    } else if (e.key === ' ' && (ctrl || e.shiftKey)) {
      e.preventDefault();
      setSelection({
        ...selection,
        last: across(last, ctrl ? 'col' : 'row', rowCount, columnCount),
      });
    } else if (
      e.key === ' ' &&
      formats.at(active.row, active.col)?.checkbox &&
      current?.value.type === 'bool'
    ) {
      e.preventDefault();
      editor.apply({ type: 'toggleCheckboxes', sheet, ranges });
    } else if (e.key === 'F2') {
      e.preventDefault();
      if (!ghost) setEditing(current?.input ?? '', 'cell', 'edit');
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      const hasAnyCell = ranges.some((range) => {
        if (!used) return false;
        const startRow = Math.max(range.startRow, 0);
        const endRow = Math.min(range.endRow, used.row);
        const startCol = Math.max(range.startCol, 0);
        const endCol = Math.min(range.endCol, used.col);
        if (startRow > endRow || startCol > endCol) return false;
        if (startRow === endRow && startCol === endCol) {
          return data.get(startRow, startCol) !== undefined;
        }
        for (let r = startRow; r <= endRow; r += 128) {
          if (
            editor.workbook.cellsIn(sheet, {
              startRow: r,
              startCol,
              endRow: Math.min(endRow, r + 127),
              endCol,
            }).length > 0
          ) {
            return true;
          }
        }
        return false;
      });
      if (hasAnyCell) {
        onClear(ranges);
      }
    } else if (e.key.length === 1 && !ctrl && !e.altKey && !ghost) {
      // Let the key go into an empty formula input, replacing the old contents.
      setEditing('', 'cell', undefined, e.key);
      if (editor.edit.get()) e.currentTarget.value = '';
      else e.preventDefault();
    }
  }

  function selectName(typed: string, define = false) {
    const resolved = resolveNameBox(editor, typed);
    if (resolved.range !== undefined) {
      commit();
      const local = resolved.sheet === sheet;
      const range = growToMerges(
        resolved.range,
        local ? merges : editor.workbook.merges(resolved.sheet),
      );
      const at = { row: range.startRow, col: range.startCol };
      const next = { active: at, prior: [], last: range };
      if (local) {
        setSelection(next);
        reveal(at);
      } else {
        editor.openSheet(resolved.sheet, next);
      }
    } else if (
      define &&
      !resolved.known &&
      /^[\p{L}_\\][\p{L}\p{N}_.]*$/u.test(typed) &&
      !/^(?:[a-z]{1,3}\d+|r\d*c\d*|[rc])$/i.test(typed)
    ) {
      const title = editor.sheets.find(({ id }) => id === sheet)?.name;
      if (title !== undefined) {
        commit();
        editor.apply({
          type: 'setDefinedName',
          definition: {
            id: crypto.randomUUID(),
            name: typed,
            sheet,
            refersTo: absoluteRef(title, last),
            anchor: active,
          },
        });
      }
    }
    focusCells();
  }

  function onNameKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.preventDefault();
    if (chartName !== undefined || pivotLabel !== undefined || groupName !== undefined) {
      setNameDraft(undefined);
      e.currentTarget.blur();
      const object = surfaceOf(editor).querySelector<HTMLElement>(
        chartName !== undefined ? '.chart-frame.selected' : '.insert-drawing[data-selected]',
      );
      if (object) object.focus();
      else focusCells();
      return;
    }
    if (namedObject !== undefined) {
      const name = e.currentTarget.value.trim();
      if (
        e.key === 'Enter' &&
        name &&
        name !== objectName &&
        !sheetDrawings.some(
          (item) =>
            item.id !== namedObject.id &&
            drawingName(item, sheetDrawings).toLowerCase() === name.toLowerCase(),
        )
      ) {
        editor.apply({
          type: 'setDrawing',
          sheet: editor.sheet,
          drawing: { ...namedObject, details: { ...namedObject.details, name } },
        });
      }
      setNameDraft(undefined);
      e.currentTarget.blur();
      document
        .querySelector<HTMLElement>(`[data-drawing-id="${CSS.escape(namedObject.id)}"]`)
        ?.focus();
      return;
    }
    setNameDraft(undefined);
    if (e.key === 'Enter') selectName(e.currentTarget.value.trim(), true);
    else focusCells();
  }

  const borderDrawing = useBorderDrawing(editor);
  const borderDrag = useRef<
    | {
        pointer: number;
        at: CellRef;
        side: BorderSide;
        tool: BorderDrawing;
      }
    | undefined
  >(undefined);
  useEffect(() => {
    if (!borderDrawing) return;
    function escape(e: globalThis.KeyboardEvent) {
      if (e.key !== 'Escape' || !inEditor(editor.scope, e)) return;
      e.preventDefault();
      e.stopPropagation();
      borderDrag.current = undefined;
      stopBorderDrawing(editor.scope);
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [borderDrawing, editor.scope]);

  function hit(clientX: number, clientY: number) {
    const grid = viewport.ref.current;
    const rect = viewport.rect();
    if (!grid || !rect) return;
    const view = viewport.read();
    const { x, y } = view;
    // In the grid's own pixels: the view is drawn scaled by the zoom.
    const left = ((rtl ? rect.right - clientX : clientX - rect.left) - grid.clientLeft) / zoom;
    const top = (clientY - rect.top - grid.clientTop) / zoom;
    if (left < 0 || top < 0 || left >= x.size || top >= y.size) return;
    const inRowHeader = left < rowHeader;
    const inColHeader = top < columnHeader;
    if (inRowHeader && inColHeader) return;
    // The frozen rows and columns do not scroll.
    const frozen = frozenNow(view);
    const inBodyX = left - rowHeader;
    const inBodyY = top - columnHeader;
    const gridX = inBodyX < frozen.width ? inBodyX : x.logical + inBodyX;
    const gridY = inBodyY < frozen.height ? inBodyY : y.logical + inBodyY;
    const col = inRowHeader ? cols.nearestShown(0) : cols.at(gridX);
    const row = inColHeader ? rows.nearestShown(0) : rows.at(gridY);
    if (row >= rowCount || col >= columnCount) return;
    const kind: SelectionKind = inRowHeader ? 'row' : inColHeader ? 'col' : 'cell';
    return { at: { row, col }, kind, gridX, gridY };
  }

  /** Distance to the visible edge of the border, including either side of the ink. */
  function borderAt(clientX: number, clientY: number): InsertShift | undefined {
    if (prior.length || editing !== undefined || readOnly) return;
    const grid = viewport.ref.current;
    const target = hit(clientX, clientY);
    const rect = viewport.rect();
    if (!grid || !rect || target?.kind !== 'cell') return;
    if (!contains(last, activeArea.endRow, activeArea.endCol)) return;
    const view = viewport.read();
    const frozen = frozenNow(view);
    const x = ((rtl ? rect.right - clientX : clientX - rect.left) - grid.clientLeft) / zoom;
    const y = (clientY - rect.top - grid.clientTop) / zoom;
    const near = (distance: number, index: number, trailing: boolean, axis: Dimension) => {
      const vertical = axis === 'row';
      const along = vertical ? rows : cols;
      const header = vertical ? columnHeader : rowHeader;
      const count = vertical ? frozen.rows : frozen.columns;
      const extent = vertical ? frozen.fullHeight : frozen.fullWidth;
      const scroll = vertical ? view.y.logical : view.x.logical;
      const boundary =
        header + along.offset(index + Number(trailing)) - (index < count ? 0 : scroll);
      return (index < count || boundary >= header + extent) && Math.abs(distance - boundary) <= 2;
    };
    if (
      target.at.col >= last.startCol &&
      target.at.col <= last.endCol &&
      (near(y, last.startRow, false, 'row') || near(y, last.endRow, true, 'row'))
    )
      return 'down';
    if (
      target.at.row >= last.startRow &&
      target.at.row <= last.endRow &&
      (near(x, last.startCol, false, 'col') || near(x, last.endCol, true, 'col'))
    )
      return 'right';
  }

  function updateDrop(at: CellRef) {
    const moving = rangeDrag.current;
    if (!moving) return;
    const { source, anchor } = moving;
    const height = source.endRow - source.startRow;
    const width = source.endCol - source.startCol;
    const row = clamp(source.startRow + at.row - anchor.row, 0, rowCount - 1 - height);
    const col = clamp(source.startCol + at.col - anchor.col, 0, columnCount - 1 - width);
    const next = between({ row, col }, { row: row + height, col: col + width });
    if (sameRange(next, moving.target)) return;
    moving.target = next;
    setDrop(sameRange(source, next) ? undefined : next);
  }

  function finishDrop(moving: RangeDrag, e: PointerEvent<HTMLDivElement>) {
    const { source, active: origin, target: destination } = moving;
    rangeDrag.current = undefined;
    setDrop(undefined);
    if (sameRange(source, destination)) return;
    const at = { row: destination.startRow, col: destination.startCol };
    let applied: boolean;
    if (e.altKey) {
      const snapshot = editor.workbook.copyRange(sheet, source);
      const paste: Op = e.shiftKey
        ? { type: 'insertCopiedCells', sheet, at, source: snapshot, shift: moving.shift }
        : { type: 'pasteRange', sheet, at, source: snapshot, mode: 'all' };
      const rowOffset = at.row - source.startRow;
      const colOffset = at.col - source.startCol;
      const copiedMerges = mergesIn(merges, source).map((merge): Op => ({
        type: 'merge',
        sheet,
        how: 'all',
        range: {
          startRow: merge.startRow + rowOffset,
          endRow: merge.endRow + rowOffset,
          startCol: merge.startCol + colOffset,
          endCol: merge.endCol + colOffset,
        },
      }));
      applied = editor.apply([paste, ...copiedMerges]);
    } else {
      applied = editor.apply({
        type: 'moveRange',
        sourceSheet: sheet,
        sources: [source],
        sheet,
        at,
        ...(e.shiftKey ? { insert: moving.shift } : {}),
      });
    }
    if (applied) {
      const next = {
        row: at.row + origin.row - source.startRow,
        col: at.col + origin.col - source.startCol,
      };
      setSelection({ active: next, prior: [], last: destination });
      reveal(next);
    }
    focusCells();
  }

  /** A dragged range of cells takes in the merged cells it touches; rows and columns do not. */
  function grown(range: Range, kind: SelectionKind) {
    return kind === 'cell' ? growToMerges(range, merges) : range;
  }

  function startDrag(e: PointerEvent<HTMLDivElement>) {
    viewport.invalidateRect();
    if (formula.pointerDown(e)) {
      dragPointer.current = e.pointerId;
      return;
    }
    if (e.button !== 0 || !e.isPrimary) return;
    tabStart.current = undefined;
    const target = hit(e.clientX, e.clientY);
    if (!target) return;
    if (borderDrawing && target.kind === 'cell') {
      const { at, gridX, gridY } = target;
      const sides = [
        ['left', gridX - cols.offset(at.col)],
        ['right', cols.offset(at.col + 1) - gridX],
        ['top', gridY - rows.offset(at.row)],
        ['bottom', rows.offset(at.row + 1) - gridY],
      ] satisfies [BorderSide, number][];
      const side = sides.reduce((best, edge) => (edge[1] < best[1] ? edge : best))[0];
      e.preventDefault();
      commit();
      focusCells();
      e.currentTarget.setPointerCapture(e.pointerId);
      borderDrag.current = { pointer: e.pointerId, at, side, tool: borderDrawing };
      return;
    }
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragPointer.current = e.pointerId;
    const border = borderAt(e.clientX, e.clientY);
    if (border !== undefined) {
      rangeDrag.current = {
        source: last,
        active,
        startX: e.clientX,
        startY: e.clientY,
        shift: border,
        anchor: {
          row: clamp(target.at.row, last.startRow, last.endRow),
          col: clamp(target.at.col, last.startCol, last.endCol),
        },
        target: last,
      };
      return;
    }
    drag.current = {
      pointer: e.pointerId,
      kind: target.kind,
      clickToReveal: target.kind === 'cell' && !e.shiftKey ? target.at : undefined,
    };
    const at = e.shiftKey ? active : topLeft(merges, target.at);
    const add = target.kind === 'cell' && (e.ctrlKey || e.metaKey);
    if (
      target.kind !== 'cell' ||
      at.row !== active.row ||
      at.col !== active.col ||
      e.shiftKey ||
      add
    )
      commit();
    setSelection({
      active: at,
      prior: add ? ranges : [],
      last: grown(across(between(at, target.at), target.kind, rowCount, columnCount), target.kind),
    });
    focusCells();
  }

  // Dragged past the grid's edge, it scrolls, and the drag goes on to the cells it brings in.
  const scroller = useAutoScroll(
    () => viewport.ref.current,
    zoom,
    (inside) => {
      const pointerId = dragPointer.current;
      if (pointerId !== undefined) updateDrag({ pointerId, clientX: inside.x, clientY: inside.y });
    },
    viewport.rect,
  );

  function onDragMove(e: PointerEvent<HTMLDivElement>) {
    if (dragPointer.current === e.pointerId) scroller.move(e.clientX, e.clientY);
    if (drag.current || rangeDrag.current) {
      const cursor = rangeDrag.current ? (e.altKey ? 'copy' : 'move') : '';
      if (e.currentTarget.dataset['borderCursor'] !== cursor) {
        e.currentTarget.dataset['borderCursor'] = cursor;
      }
      return;
    }
    const border = borderAt(e.clientX, e.clientY);
    const cursor = border ? (e.altKey ? 'copy' : 'move') : '';
    if (e.currentTarget.dataset['borderCursor'] !== cursor) {
      e.currentTarget.dataset['borderCursor'] = cursor;
    }
  }

  function updateDrag(e: PointerAt) {
    if (formula.pointerMove(e)) return;
    const target = hit(e.clientX, e.clientY);
    const moving = rangeDrag.current;
    if (moving) {
      if (target?.kind === 'cell') {
        const nearStart = Math.hypot(e.clientX - moving.startX, e.clientY - moving.startY) < 4;
        updateDrop(nearStart ? moving.anchor : target.at);
      }
      return;
    }
    const gesture = drag.current;
    if (gesture?.pointer !== e.pointerId) return;
    const click = gesture.clickToReveal;
    if (
      click &&
      (target?.kind !== 'cell' || click.row !== target.at.row || click.col !== target.at.col)
    ) {
      gesture.clickToReveal = undefined;
    }
    if (target?.kind !== gesture.kind) return;
    const next = grown(
      across(between(active, target.at), target.kind, rowCount, columnCount),
      target.kind,
    );
    if (
      next.startRow === last.startRow &&
      next.startCol === last.startCol &&
      next.endRow === last.endRow &&
      next.endCol === last.endCol
    )
      return;
    commit();
    setSizing(true);
    setSelection({ ...selection, last: next });
  }

  function endDrag(e: PointerEvent<HTMLDivElement>) {
    const border = borderDrag.current;
    if (border?.pointer === e.pointerId) {
      borderDrag.current = undefined;
      const target = hit(e.clientX, e.clientY);
      if (target?.kind === 'cell')
        applyBorderGesture(editor, border.tool, border.at, target.at, border.side);
      return;
    }
    if (dragPointer.current === e.pointerId) {
      dragPointer.current = undefined;
      scroller.stop();
    }
    if (formula.pointerUp(e)) return;
    if (rangeDrag.current) {
      updateDrag(e);
      finishDrop(rangeDrag.current, e);
      return;
    }
    const gesture = drag.current;
    if (gesture?.pointer !== e.pointerId) return;
    updateDrag(e);
    setSizing(false);
    // Scrolling at pointerdown would shift the cells the pointer is about to drag across.
    if (gesture.clickToReveal) reveal(gesture.clickToReveal);
    drag.current = undefined;
  }

  function cancelDrag() {
    setSizing(false);
    const pointerId = dragPointer.current;
    drag.current = undefined;
    rangeDrag.current = undefined;
    setDrop(undefined);
    dragPointer.current = undefined;
    scroller.stop();
    if (pointerId !== undefined) {
      formula.pointerUp({ pointerId });
      const grid = viewport.ref.current;
      if (grid?.hasPointerCapture(pointerId)) grid.releasePointerCapture(pointerId);
    }
  }

  const fill = useFillHandle(
    editor,
    hit,
    rows,
    cols,
    editing !== undefined || borderDrawing !== undefined,
    () => viewport.ref.current,
    viewport.rect,
  );

  const frozenTop = rows.offset(Math.min(layout.frozenRows, rowCount));
  const frozenLeft = cols.offset(Math.min(layout.frozenColumns, columnCount));
  const all = between(ORIGIN, { row: rowCount - 1, col: columnCount - 1 });

  function onResize(axis: Dimension, index: number, size: number) {
    commit();
    editor.apply(
      resizeOps(sheet, axis, resizeTargets(axis, index, ranges, rowCount, columnCount), size),
    );
    focusCells();
  }

  function onFit(axis: Dimension, index: number) {
    commit();
    const content = {
      cells: editor.view.cells,
      formatAt: (row: number, col: number) => formats.at(row, col),
      merges: editor.view.merges,
      columnWidth: (col: number) => cols.size(col),
    };
    // Each row or column is fitted to its own contents.
    editor.apply(
      fitOps(sheet, axis, resizeTargets(axis, index, ranges, rowCount, columnCount), content),
    );
    focusCells();
  }

  function onShow(axis: Dimension, run: HiddenRun) {
    const grouped = editor.workbook
      .outlineGroups(sheet)
      .filter(
        (entry) =>
          entry.collapsed &&
          entry.axis === (axis === 'col' ? 'columns' : 'rows') &&
          entry.start <= run.end &&
          entry.end >= run.start,
      );
    if (grouped.length) {
      editor.apply(
        grouped.map((entry) => ({
          type: 'setOutlineCollapsed',
          sheet,
          id: entry.id,
          collapsed: false,
        })),
      );
      focusCells();
      return;
    }
    commit();
    editor.apply({
      type: axis === 'col' ? 'showColumns' : 'showRows',
      sheet,
      start: run.start,
      end: run.end,
    });
    focusCells();
  }

  function onFreeze(axis: Dimension, count: number) {
    commit();
    const applied = editor.apply({
      type: 'freeze',
      sheet,
      rows: axis === 'row' ? count : layout.frozenRows,
      columns: axis === 'col' ? count : layout.frozenColumns,
    });
    // What is frozen starts at the first row or column: the rest scrolls on from right after it.
    if (applied) {
      const { x, y } = viewport.read();
      viewport.scrollTo(axis === 'col' ? 0 : x.logical, axis === 'row' ? 0 : y.logical);
    }
    focusCells();
  }

  const selectedAddress = selectionAddress(last, rowCount, columnCount);
  const nameBoxValue = sizing
    ? (last.startCol === 0 && last.endCol === columnCount - 1) ||
      (last.startRow === 0 && last.endRow === rowCount - 1)
      ? selectedAddress
      : `${last.endRow - last.startRow + 1}R x ${last.endCol - last.startCol + 1}C`
    : toA1(active.row, active.col);

  return (
    <>
      <div
        className="formula x-formula-bar"
        data-expanded={barExpanded || undefined}
        data-formula-hidden={formulaBar ? undefined : ''}
        style={barExpanded ? { flexBasis: barHeight(barLines) } : undefined}
      >
        <div className="name-box x-name-box">
          <input
            aria-label="Name box"
            value={nameDraft ?? objectName ?? nameBoxValue}
            title={selectedAddress}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setNameDraft(e.currentTarget.value)}
            onBlur={() => setNameDraft(undefined)}
            onKeyDown={onNameKey}
          />
          <NameBoxList onChoose={selectName} />
        </div>
        <div className="x-formula-actions">
          <button
            type="button"
            className="formula-action"
            aria-label="Cancel cell edit"
            data-tip="Cancel"
            disabled={editing === undefined}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              setEditing(undefined);
              focusCells();
            }}
          >
            <Icon icon="dismiss" size={16} />
          </button>
          <button
            type="button"
            className="formula-action"
            aria-label="Commit cell edit"
            data-tip="Enter"
            disabled={editing === undefined}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              commit();
              focusCells();
            }}
          >
            <Icon icon="checkmark" size={16} />
          </button>
          <button
            type="button"
            className="formula-fx"
            aria-label="Insert function"
            data-tip="Insert Function"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => openPanel(editor, 'function')}
          >
            <Icon icon="fx" size={16} />
            <Icon icon="chevron-down" size={8} />
          </button>
        </div>
        <FormulaBarField text={editing}>
          {/* A text area, so that expanded it shows the text on several lines, wrapped; its
              keys are the cells' (Enter puts the edit in, as in one line). */}
          <textarea
            readOnly={readOnly || ghost}
            ref={input}
            className="cell-input"
            tabIndex={formulaBar ? undefined : -1}
            data-editing={editing !== undefined || undefined}
            data-spill-ghost={ghost || undefined}
            aria-label="Cell input"
            rows={1}
            wrap={barExpanded ? 'soft' : 'off'}
            spellCheck={false}
            value={editing ?? (ghost ? spill.formula : current?.input) ?? ''}
            onChange={(event) => {
              setDatePicker(undefined);
              formula.onChange(event);
            }}
            onBlur={() => setSizing(false)}
            onKeyUp={(event) => {
              if (event.key === 'Shift' || MOVES[event.key] !== undefined) setSizing(false);
            }}
            onSelect={formula.onSelect}
            onPointerDown={ghost ? undefined : formula.onBarPointerDown}
            onKeyDown={(e) => {
              onKey(e);
              // Never a new line from Enter: it is the cells' key.
              if (e.key === 'Enter' && !e.defaultPrevented) e.preventDefault();
            }}
            onPasteCapture={(event) => {
              if (editing === undefined && pasteChart(editor, event.clipboardData)) {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
            {...clipboardEvents(editor, editing !== undefined)}
          />
        </FormulaBarField>
        <button
          type="button"
          className="x-formula-expand"
          aria-label={barExpanded ? 'Collapse Formula Bar' : 'Expand Formula Bar'}
          aria-expanded={barExpanded}
          data-tip={barExpanded ? 'Collapse Formula Bar' : 'Expand Formula Bar'}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setBarExpanded(!barExpanded)}
        >
          <Icon icon={barExpanded ? 'chevron-up' : 'chevron-down'} size={16} />
        </button>
        {barExpanded ? <BarResize lines={barLines} onLines={setBarLines} /> : null}
      </div>
      {datePicker !== undefined && editing !== undefined ? (
        <DateEntryPicker
          anchor={datePicker.anchor}
          today={datePicker.today}
          dismiss={() => setDatePicker(undefined)}
          restoreFocus={focusCells}
          choose={(date) => {
            const text = dateInput(date);
            editor.edit.update({ text, caret: text.length, pointing: undefined });
            commit();
            setDatePicker(undefined);
            focusCells();
          }}
        />
      ) : null}
      <div className="x-main">
        <OutlineFrame
          rows={rows}
          cols={cols}
          view={viewport.view}
          zoom={zoom}
          frozenRows={layout.frozenRows}
          frozenColumns={layout.frozenColumns}
        >
          <div
            ref={viewport.ref}
            className="grid"
            data-no-headings={headings ? undefined : ''}
            data-direction={rtl ? 'rtl' : undefined}
            data-border-drawing={borderDrawing?.mode}
            role="grid"
            aria-label="Sheet"
            aria-rowcount={rowCount + Number(headings)}
            aria-colcount={columnCount + Number(headings)}
            style={{
              scrollPadding: `${(columnHeader + frozenTop) * zoom}px 0 0 ${(rowHeader + frozenLeft) * zoom}px`,
            }}
            onScroll={() => {
              if (datePicker !== undefined) setDatePicker(undefined);
              if (scrollRaf.current === undefined) {
                scrollRaf.current = requestAnimationFrame(() => {
                  scrollRaf.current = undefined;
                  viewport.sync();
                });
              }
            }}
            onPointerDown={startDrag}
            onPointerMove={(e) => {
              onDragMove(e);
            }}
            onPointerUp={endDrag}
            onLostPointerCapture={(e) => {
              if (borderDrag.current?.pointer === e.pointerId) borderDrag.current = undefined;
              if (dragPointer.current === e.pointerId) cancelDrag();
            }}
            onPointerCancel={cancelDrag}
            onPointerLeave={(e) => {
              if (dragPointer.current === undefined) delete e.currentTarget.dataset['borderCursor'];
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              const target = hit(e.clientX, e.clientY);
              if (target === undefined) {
                if (e.target instanceof Element && e.target.closest('.grid-corner')) {
                  commit();
                  setSelection({ active: ORIGIN, prior: [], last: all });
                  editor.setContextMenu({ x: e.clientX, y: e.clientY });
                }
                return;
              }
              if (target.kind !== 'cell') {
                const { kind, at } = target;
                // Right-clicking a header outside the selected columns (rows) selects it first.
                const selected = ranges.some((r) =>
                  kind === 'row'
                    ? r.startCol === 0 && r.endCol === columnCount - 1 && contains(r, at.row, 0)
                    : r.startRow === 0 && r.endRow === rowCount - 1 && contains(r, 0, at.col),
                );
                if (!selected) {
                  commit();
                  setSelection({
                    active: at,
                    prior: [],
                    last: across(between(at, at), kind, rowCount, columnCount),
                  });
                }
                setHeaderMenu({ x: e.clientX, y: e.clientY, axis: kind });
                return;
              }
              // Right-clicking outside the selection selects the cell first, as Sheets does.
              if (!ranges.some((r) => contains(r, target.at.row, target.at.col))) {
                commit();
                setSelection(selectCell(merges, target.at));
              }
              editor.setContextMenu({ x: e.clientX, y: e.clientY });
            }}
            onDoubleClick={(e) => {
              if (borderDrawing) return;
              const target = hit(e.clientX, e.clientY);
              if (target?.kind !== 'cell' || editing !== undefined || ghost) return;
              // A merged cell is edited in its top-left; a dropdown's opens its picker.
              const at = topLeft(merges, target.at);
              if (openPickerAt(editor, at)) return;
              setEditing(data.get(at.row, at.col)?.input ?? '', 'cell', 'edit');
            }}
          >
            <GridWindow
              rows={rows}
              cols={cols}
              rtl={rtl}
              viewport={viewport}
              headings={headings}
              selection={selection}
              data={data}
              formatAt={formatAt}
              editing={formula.cellEditing}
              referenceHit={(x, y) => hit(x, y)?.at}
              spill={spill}
              merges={merges}
              borders={editor.view.borders}
              frozenRows={layout.frozenRows}
              frozenColumns={layout.frozenColumns}
              fill={fill}
              drop={drop}
              onResize={onResize}
              onFit={onFit}
              onShow={onShow}
              onFreeze={onFreeze}
              onSelectAll={() => {
                commit();
                setSelection({ active: ORIGIN, prior: [], last: all });
                focusCells();
              }}
            />
          </div>
          <GridScrollbars viewport={viewport} />
        </OutlineFrame>
        <TaskPaneHost />
      </div>
      {headerMenu === undefined ? null : (
        <HeaderMenu
          at={headerMenu}
          axis={headerMenu.axis}
          onClose={() => setHeaderMenu(undefined)}
        />
      )}
      {formula.alert ? (
        <ValidationAlert
          alert={formula.alert}
          done={() => {
            formula.setAlert(undefined);
            focusCells();
          }}
        />
      ) : null}
      {formula.assist}
      <FilterPopups />
      <ValidationListPopup />
    </>
  );
}

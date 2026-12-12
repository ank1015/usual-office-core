import { sheetMode } from './sheetMode.ts';
import { type SheetScope, useSheetScope } from './scope.ts';
import { intersects, firstSelectable, resolvedPolicy } from './protection/policy.ts';
import { clampZoom, readSheetZoom, saveSheetZoom } from './bottom/zoom.ts';
import type { BookOp } from '@usual-office/core/book';
import type { Envelope } from './SheetBook.ts';
import {
  type Applied,
  type DataLink,
  type Summary,
  type CellRef,
  type ChartAnchor,
  type CellView,
  type Changed,
  type Op,
  type PageLayout,
  type Range,
  type SheetInfo,
  type SheetLayout,
  CoreError,
  Sheets,
} from '@usual-office/core/sheets';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { widenNumberEntry } from './numberDisplay.ts';
import { useLatest } from './useLatest.ts';
import { EditStore } from './formula/editStore.ts';
import { readViewOptions } from './viewOptions.ts';
import {
  type CellIndex,
  contains,
  overlaps,
  type Selection,
  sameRange,
  single,
} from './gridSelection.ts';
import { tableDataRange } from './table/tableTotals.ts';
import { CellBorders, CellFormats, usedEnd } from './sheetData.ts';
import { syncViewportCells, viewportDeltasSince } from './viewportCells.ts';
import {
  calculatedColumn,
  continuingFormulas,
  growTables,
  type TableExpansion,
} from './table/tableActions.ts';
import { showProtectionToast } from './toast.tsx';
import { useEditorInstance, usePreferences } from '../host.tsx';
import { canUndoAdded, undoAdded } from '../workbook/tabOps.ts';

/** How many changes can be undone. */
const HISTORY = 100;
/** How often the engine's clock is moved on. */
const TICK_MS = 60_000;

// By workbook: what was changed in the engine, whichever editor changed it.
const bookEpochs = new WeakMap<Sheets, number>();
const chartEpochs = new WeakMap<Sheets, number>();
const changeLogs = new WeakMap<Sheets, { epoch: number; changed: Changed | 'all' }[]>();
const MAX_CHANGE_LOG = 32;

/** Synchronous mutation count for an in-place workbook, updated before React commits state. */
export function workbookEpoch(book: Sheets): number {
  return bookEpochs.get(book) ?? 0;
}

/** Synchronous chart-list mutation count for an in-place workbook. */
export function chartsEpoch(book: Sheets): number {
  return chartEpochs.get(book) ?? 0;
}

function markWorkbookMutated(
  book: Sheets,
  chartsChanged: boolean,
  changed: Changed | 'all' = 'all',
) {
  const nextEpoch = (bookEpochs.get(book) ?? 0) + 1;
  bookEpochs.set(book, nextEpoch);
  if (chartsChanged) chartEpochs.set(book, (chartEpochs.get(book) ?? 0) + 1);
  let log = changeLogs.get(book);
  if (!log) {
    log = [];
    changeLogs.set(book, log);
  }
  log.push({ epoch: nextEpoch, changed });
  if (log.length > MAX_CHANGE_LOG) log.shift();
}

/**
 * Checks whether any edit between `(fromEpoch, toEpoch]` (and `(fromCellsVersion, toCellsVersion]`
 * for recalculated formula values on `openSheet`) may have touched any of `targets`.
 */
export function rangesTouchedSince(
  book: Sheets,
  openSheet: string,
  fromEpoch: number,
  toEpoch: number,
  fromCellsVersion: number,
  toCellsVersion: number,
  targets: readonly { sheet: string; range: Range }[],
): boolean {
  if (fromEpoch === toEpoch && fromCellsVersion === toCellsVersion) return false;
  if (targets.length === 0) return false;

  // 1. Check engine `Changed` log (handles format edits, multi-sheet edits, structural changes).
  if (fromEpoch !== toEpoch) {
    const log = changeLogs.get(book);
    if (!log || log.length === 0) return true;
    let expected = fromEpoch + 1;
    for (const entry of log) {
      if (entry.epoch <= fromEpoch) continue;
      if (entry.epoch > toEpoch) break;
      if (entry.epoch !== expected) return true;
      if (entry.changed === 'all' || entry.changed.workbook) return true;
      for (const change of entry.changed.on) {
        for (const target of targets) {
          if (target.sheet !== change.sheet) continue;
          if (change.all) return true;
          if (change.cells !== undefined && overlaps(change.cells, target.range)) return true;
        }
        // An edit on another sheet may affect a cross-sheet target via formulas.
        if (change.sheet !== openSheet && targets.some((t) => t.sheet !== openSheet)) return true;
      }
      expected++;
    }
    if (expected <= toEpoch) return true;
  }

  // 2. Check recalculated formula deltas on `openSheet` via viewportCells.
  if (fromCellsVersion !== toCellsVersion) {
    // If any target is on another sheet, conservatively refresh because formulas there aren't in openSheet deltas.
    if (targets.some((t) => t.sheet !== openSheet)) return true;
    const deltas = viewportDeltasSince(book, openSheet, fromCellsVersion, toCellsVersion);
    if (deltas === 'whole') return true;
    for (const delta of deltas) {
      for (const target of targets) {
        if (delta.areas.some((a) => overlaps(a, target.range))) return true;
        if (delta.cells.some((c) => contains(target.range, c.row, c.col))) return true;
        if (delta.removed.some((r) => contains(target.range, r.row, r.col))) return true;
      }
    }
  }

  return false;
}

/** An operation the engine refused: its error's code (`CoreError`) and message. */
type Refusal = { operation: Op['type']; message: string; code?: string };

/** An undo step: the grids' reverse operations, and the book's when it changed sheet tabs. */
type Step = { book?: BookOp[]; ops: Op[]; sheet: string; group?: string | undefined };
export type ApplyOptions = {
  group?: string | undefined;
  replaceGroup?: boolean | undefined;
  typedEntry?: true;
};
export type ChangeHandlers = {
  workbookId?: string;
  /** The envelope of the next change (spec/changes CHANGE-ENV-001): its ID and time, which
   * the operations are applied under (CHANGE-SAME-001, 002). */
  begin?: () => Envelope;
  /**
   * The operations were applied as the change `change`: saves it. `reverse` is the grids'
   * reverse, `before` their latest change before. `book`: the book operations of the change,
   * for an undo of a tab structure change; otherwise worked out from the grids. Answers the
   * book operations' reverse. Throws when the change is refused; the grids are then put back.
   */
  onChange: (
    ops: Op[],
    summary: Summary,
    structure: boolean,
    change: Envelope | undefined,
    reverse: Op[],
    before: string | undefined,
    book?: BookOp[],
  ) => BookOp[] | void;
  navigate: (sheet: string) => void;
  tabCommand: (op: Op) => boolean;
  nameTaken?: (name: string) => boolean;
};

/** Per-part revision counters derived from engine `Changed` / `Restore` deltas. */
export type PartVersions = {
  sheets: number;
  cells: number;
  formats: number;
  borders: number;
  merges: number;
  layout: number;
  pageLayout: number;
  protection: number;
  tables: number;
  charts: number;
  drawings: number;
  filter: number;
  comments: number;
  notes: number;
  links: number;
  outlines: number;
  conditionalRules: number;
  pivots: number;
  slicers: number;
  validation: number;
};

const INITIAL_PARTS: PartVersions = {
  sheets: 0,
  cells: 0,
  formats: 0,
  borders: 0,
  merges: 0,
  layout: 0,
  pageLayout: 0,
  protection: 0,
  tables: 0,
  charts: 0,
  drawings: 0,
  filter: 0,
  comments: 0,
  notes: 0,
  links: 0,
  outlines: 0,
  conditionalRules: 0,
  pivots: 0,
  slicers: 0,
  validation: 0,
};

function bumpAllParts(p: PartVersions, delta = 1): PartVersions {
  if (delta === 0) return p;
  return {
    sheets: p.sheets + delta,
    cells: p.cells + delta,
    formats: p.formats + delta,
    borders: p.borders + delta,
    merges: p.merges + delta,
    layout: p.layout + delta,
    pageLayout: p.pageLayout + delta,
    protection: p.protection + delta,
    tables: p.tables + delta,
    charts: p.charts + delta,
    drawings: p.drawings + delta,
    filter: p.filter + delta,
    comments: p.comments + delta,
    notes: p.notes + delta,
    links: p.links + delta,
    outlines: p.outlines + delta,
    conditionalRules: p.conditionalRules + delta,
    pivots: p.pivots + delta,
    slicers: p.slicers + delta,
    validation: p.validation + delta,
  };
}

function bumpAppliedParts(
  prev: PartVersions,
  changed: Changed,
  reverse: Op[],
  ops?: readonly Op[],
): PartVersions {
  const anyNonRestore = reverse.some(
    (op) =>
      op.type !== 'restore' ||
      (op.put !== undefined && op.put.length > 0) ||
      (op.drop !== undefined && op.drop.length > 0),
  );
  if (anyNonRestore || changed.on.some((c) => c.all)) {
    return bumpAllParts(prev, 1);
  }
  const next: PartVersions = { ...prev, cells: prev.cells + 1 };
  if (changed.sheets) next.sheets++;

  // Map sheet -> list of restore SheetParts from `reverse` for exact cell-level part attribution.
  const restoreBySheet = new Map<
    string,
    NonNullable<Extract<Op, { type: 'restore' }>['sheets']>[number]['parts'][]
  >();
  for (const op of reverse) {
    if (op.type !== 'restore' || !op.sheets) continue;
    for (const entry of op.sheets) {
      let list = restoreBySheet.get(entry.sheet);
      if (list === undefined) {
        list = [];
        restoreBySheet.set(entry.sheet, list);
      }
      list.push(entry.parts);
    }
  }

  let layoutBumped = false;
  let mergesBumped = false;
  let formatsBumped = false;
  let bordersBumped = false;
  let validationBumped = false;
  let linksBumped = false;
  let notesBumped = false;
  let protectionBumped = false;
  const bumpedNamed = new Set<string>();

  for (const change of changed.on) {
    const restored = restoreBySheet.get(change.sheet);
    if (change.layout) {
      if (restored && restored.length > 0) {
        if (
          restored.some(
            (p) => p.rows !== undefined || p.columns !== undefined || p.view !== undefined,
          )
        ) {
          layoutBumped = true;
        }
        if (restored.some((p) => p.merges !== undefined)) {
          mergesBumped = true;
        }
      } else {
        layoutBumped = true;
        mergesBumped = true;
      }
    }
    for (const part of change.parts) bumpedNamed.add(part);
    if (change.cells !== undefined) {
      if (restored && restored.length > 0) {
        for (const p of restored) {
          if (p.formats !== undefined) {
            formatsBumped = true;
            protectionBumped = true;
          }
          if (p.horizontal !== undefined || p.vertical !== undefined) bordersBumped = true;
          if (p.validation !== undefined) validationBumped = true;
          if (p.links !== undefined) linksBumped = true;
          if (p.notes !== undefined) notesBumped = true;
        }
      } else {
        formatsBumped = true;
        bordersBumped = true;
        validationBumped = true;
        linksBumped = true;
        notesBumped = true;
        protectionBumped = true;
      }
    }
  }

  if (layoutBumped) next.layout++;
  if (mergesBumped) next.merges++;
  if (formatsBumped) next.formats++;
  if (bordersBumped) next.borders++;
  if (validationBumped) {
    next.validation++;
    next.sheets++;
  }
  if (linksBumped) next.links++;
  if (notesBumped) next.notes++;
  if (protectionBumped || bumpedNamed.has('protection')) next.protection++;
  if (bumpedNamed.has('protection')) next.sheets++;
  if (bumpedNamed.has('pageLayout')) next.pageLayout++;
  if (bumpedNamed.has('tables')) {
    next.tables++;
    next.sheets++;
  }
  if (bumpedNamed.has('charts')) next.charts++;
  if (bumpedNamed.has('drawings')) next.drawings++;
  if (bumpedNamed.has('filter')) next.filter++;
  if (bumpedNamed.has('comments')) next.comments++;
  if (bumpedNamed.has('outlines')) next.outlines++;
  if (bumpedNamed.has('conditionalRules')) {
    next.conditionalRules++;
    next.sheets++;
  }
  if (bumpedNamed.has('pivots')) next.pivots++;
  if (bumpedNamed.has('slicers')) next.slicers++;
  const mayChangeSpills =
    changed.workbook ||
    changed.on.some(
      (c) =>
        c.cells !== undefined &&
        (c.cells.startRow !== c.cells.endRow || c.cells.startCol !== c.cells.endCol),
    ) ||
    (ops !== undefined &&
      ops.some((op) => op.type !== 'setCell' || op.input.trimStart().startsWith('=')));
  if (mayChangeSpills && next.sheets === prev.sheets) next.sheets++;
  return next;
}

/** What the open sheet holds, read once per change. */
export type SheetView = {
  unlockedAreas: Range[];
  layout: SheetLayout;
  pageLayout: PageLayout;
  cells: CellView[];
  /** Viewport-backed cell index when open in the editor; falls back to `indexCells(view.cells)`. */
  data?: CellIndex;
  /** The cells' set format attributes, by cell or as the engine's rectangles. */
  formats: CellFormats;
  borders: CellBorders;
  merges: Range[];
  /** The last row and column with anything in them, as Excel's used range; none when empty. */
  used: CellRef | undefined;
};

/** Looks up one cell in `view` without materializing the full sheet when viewport-backed. */
export function cellAt(view: SheetView, row: number, col: number): CellView | undefined {
  return view.data
    ? view.data.get(row, col)
    : view.cells.find((c) => c.row === row && c.col === col);
}

export type Editor = {
  /** Adds a tab structure change made outside the editor to its undo. */
  recordTabs: (ops: Op[], book: BookOp[]) => void;
  /** Forgets every undo and redo step: what they would put back no longer fits. */
  forgetHistory: () => void;
  /** The workbook. Read it freely; change it only with `apply`. */
  workbook: Sheets;
  workbookId: string | undefined;
  /** The open sheet's ID. */
  sheet: string;
  sheets: SheetInfo[];
  /** What the open sheet holds, as of the last change. */
  view: SheetView;
  /** Counts changes, undos and redos: a new value means the workbook changed. */
  version: number;
  /** Per-part revision counters so readers only re-query parts that actually changed. */
  parts: PartVersions;
  selection: Selection;
  setSelection: (selection: Selection) => void;
  /** The selection's ranges, the last one last. */
  ranges: Range[];
  /**
   * Applies operations as one change: all of them, or (one refused) none, with the refusal
   * shown. The change is saved, and undone as one. Returns whether it was applied.
   */
  apply: (ops: Op | Op[], options?: ApplyOptions) => boolean;
  /**
   * Writes links' new values from their sources into the workbook's cache (LINK-SHEET-003): not
   * an undo step, and applied in Viewing too, where it is not saved. Only `setDataLink`.
   */
  refreshLinks: (links: DataLink[]) => boolean;
  undo: () => void;
  redo: () => void;
  accessProtection: (range: string | undefined, password: string, resume?: boolean) => void;
  unlockedAreas: Range[];
  canUndo: boolean;
  tableExpansion: TableExpansion | undefined;
  canRedo: boolean;
  /** Opens a sheet: its A1 selected, the keyboard on its cells. */
  openSheet: (sheet: string, selection?: Selection) => void;
  /** Gives the keyboard back to the cells, or to the open tab's own place for it (`keyboard`). */
  focusGrid: () => void;
  /**
   * A tab that takes the keyboard itself, not in the cells' input (a document's text): how to
   * give it the keyboard. Set while it is drawn.
   */
  keyboard: RefObject<(() => void) | null>;
  /** The scale the grid is drawn at (1 is 100%): this person's, not the file's. */
  zoom: number;
  setZoom: (zoom: number) => void;
  zoomToSelection: RefObject<(() => void) | null>;
  chartPlacement: RefObject<
    | ((range: Range, size: { width: number; height: number }, centered: boolean) => ChartAnchor)
    | null
  >;
  exportExcel: () => ReturnType<Sheets['toXlsx']>;
  /** The formula bar's input, which holds the keyboard while the cells have it. */
  cellInput: RefObject<HTMLTextAreaElement | null>;
  /** Selects a cell of the open sheet and scrolls it into view. Set by the grid. */
  goToCell: RefObject<((at: CellRef) => void) | null>;
  /** Counts sheet openings: the grid starts afresh on each. */
  opening: number;
  error: Refusal | undefined;
  setError: (error: Refusal | undefined) => void;
  /** Where the grid's right-click menu is open, in window pixels; `undefined` when closed. */
  contextMenu: { x: number; y: number; keyboard?: boolean } | undefined;
  setContextMenu: (at: Editor['contextMenu']) => void;
  /** The edit of a cell under way, if any: see `formula/editStore.ts`. */
  edit: EditStore;
  /** Whether cells with formulas show their formulas instead of their values. */
  showFormulas: boolean;
  setShowFormulas: (shown: boolean) => void;
  /** This editor's own stores (`scope.ts`): its panels, dialogs, selected objects. */
  scope: SheetScope;
};

export {
  EditorContext,
  EditorStore,
  EditorStoreContext,
  useEditor,
  useEditorSelector,
  useEditorStore,
} from './editorContext.ts';

export const cellKey = (row: number, col: number) => `${row}:${col}`;

/** `version` is only for memoizing: the same workbook reads differently after a change. */
function readView(workbook: Sheets, sheet: string, _version: number, open = true): SheetView {
  // The open sheet's cells are kept in step: after an edit only what it changed is read.
  const cells = open ? workbook.openCells(sheet) : workbook.cells(sheet);
  const regions = workbook.formatRegions(sheet);
  const merges = workbook.merges(sheet);
  return {
    unlockedAreas: workbook.unlockedAreas(sheet),
    layout: workbook.layout(sheet),
    pageLayout: workbook.pageLayout(sheet),
    cells,
    formats: new CellFormats(regions),
    borders: new CellBorders(workbook.borderRegions(sheet)),
    merges,
    used: usedEnd(cells, regions, merges),
  };
}

const EMPTY_UNLOCKED: Range[] = [];

function readFormats(book: Sheets, sheet: string, _v: number) {
  return new CellFormats(book.formatRegions(sheet));
}
function readBorders(book: Sheets, sheet: string, _v: number) {
  return new CellBorders(book.borderRegions(sheet));
}
function readMerges(book: Sheets, sheet: string, _v: number) {
  return book.merges(sheet);
}
function readLayout(book: Sheets, sheet: string, _v: number) {
  return book.layout(sheet);
}
function readPageLayout(book: Sheets, sheet: string, _v: number) {
  return book.pageLayout(sheet);
}
function readUnlocked(book: Sheets, sheet: string, _v: number, guarded: boolean) {
  return guarded ? book.unlockedAreas(sheet) : EMPTY_UNLOCKED;
}

function useSheetView(
  book: Sheets,
  sheet: string,
  parts: PartVersions,
  guarded: boolean,
): SheetView {
  const layoutVersion = parts.formats + parts.merges;
  const viewport = useMemo(
    () => syncViewportCells(book, sheet, parts.cells, layoutVersion),
    [book, sheet, parts.cells, layoutVersion],
  );
  const formats = useMemo(
    () => readFormats(book, sheet, parts.formats),
    [book, sheet, parts.formats],
  );
  const borders = useMemo(
    () => readBorders(book, sheet, parts.borders),
    [book, sheet, parts.borders],
  );
  const merges = useMemo(() => readMerges(book, sheet, parts.merges), [book, sheet, parts.merges]);
  const layout = useMemo(() => readLayout(book, sheet, parts.layout), [book, sheet, parts.layout]);
  const pageLayout = useMemo(
    () => readPageLayout(book, sheet, parts.pageLayout),
    [book, sheet, parts.pageLayout],
  );
  const unlockedAreas = useMemo(
    () => readUnlocked(book, sheet, parts.protection, guarded),
    [book, sheet, parts.protection, guarded],
  );
  return useMemo(
    () => ({
      unlockedAreas,
      layout,
      pageLayout,
      get cells() {
        return viewport.allCells();
      },
      data: viewport.index,
      formats,
      borders,
      merges,
      used: viewport.used,
    }),
    [unlockedAreas, layout, pageLayout, viewport, formats, borders, merges],
  );
}
function readSheets(book: Sheets, _version: number) {
  return book.sheets();
}

function firstShown(sheets: SheetInfo[]) {
  return (sheets.find((s) => !s.hidden) ?? sheets[0])?.id ?? '';
}

/** The editor's state for a workbook, which it changes in place. */
export function useEditorState(
  book: Sheets,
  handlers: ChangeHandlers,
  requested: string | undefined,
  revision: number,
): Editor {
  // The workbook's session: an undo with none of the editor's steps left takes back the tab
  // the session just added (none in a page with no session).
  const { session } = useEditorInstance();
  const [history, setHistory] = useState<{ undos: Step[]; redos: Step[] }>({
    undos: [],
    redos: [],
  });
  // Read in handlers: two changes in one event each see the one before.
  const steps = useRef(history);
  // The handlers as last rendered, for the editor's functions, which are kept while the editor
  // is the same.
  const latest = useLatest(handlers);
  const { workbookId } = handlers;
  const cellInput = useRef<HTMLTextAreaElement>(null);
  const zoomToSelection = useRef<(() => void) | null>(null);
  const chartPlacement = useRef<NonNullable<Editor['chartPlacement']['current']>>(null);
  const goToCell = useRef<(at: CellRef) => void>(null);
  const keyboard = useRef<(() => void) | null>(null);

  const [localVersion, setVersion] = useState(0);
  const [localParts, setLocalParts] = useState<PartVersions>(INITIAL_PARTS);
  const version = localVersion + revision;
  const parts = useMemo(() => bumpAllParts(localParts, revision), [localParts, revision]);
  const sheets = useMemo(() => readSheets(book, parts.sheets), [book, parts.sheets]);
  const [localSheet, setLocalSheet] = useState(requested ?? firstShown(sheets));
  const [lastRequested, setLastRequested] = useState(requested);
  const sheet = sheets.find((s) => s.id === localSheet && !s.hidden)?.id ?? firstShown(sheets);
  const [opening, setOpening] = useState(0);
  const [selection, setSelectionState] = useState(() => single({ row: 0, col: 0 }));
  // The selection as last set, for others' changes that come between renders.

  const policy = resolvedPolicy(sheets.find((s) => s.id === sheet)?.protection);
  const guarded = Boolean(policy?.enabled && !book.protectionPaused(sheet));
  const view = useSheetView(book, sheet, parts, guarded);
  const { unlockedAreas } = view;
  const lockedSelection = !guarded || policy.allowed.includes('selectLockedCells');
  const unlockedSelection = !guarded || policy.allowed.includes('selectUnlockedCells');
  function selectable(next: Selection) {
    if (lockedSelection && unlockedSelection) return true;
    if (!lockedSelection && !unlockedSelection) return false;
    return [...next.prior, next.last].every((range) =>
      lockedSelection
        ? !unlockedAreas.some((area) => intersects(area, range))
        : book.editableRange(sheet, range),
    );
  }
  if (guarded && !selectable(selection)) {
    const first = firstSelectable(unlockedAreas, lockedSelection, unlockedSelection);
    if (first) setSelectionState(single(first));
  }
  const setSelection = (next: Selection) => {
    if (selectable(next)) setSelectionState(next);
  };
  if (lastRequested !== requested) {
    setLastRequested(requested);
    if (requested && requested !== localSheet) {
      setLocalSheet(requested);
      setSelectionState(single({ row: 0, col: 0 }));
    }
  }
  const [error, setError] = useState<Refusal>();
  const [tableExpansion, setTableExpansion] = useState<TableExpansion>();
  const [contextMenu, setContextMenu] = useState<Editor['contextMenu']>();
  const [edit] = useState(() => new EditStore());
  const [showFormulas, setShowFormulas] = useState(false);
  const scope = useSheetScope();

  // The engine has no clock: it is moved on each minute, so that `TODAY()` and the filters by
  // date follow the date while the sheet is open. It works nothing out unless the date changed.
  useEffect(() => {
    const timer = setInterval(() => {
      if (book.tick()) {
        markWorkbookMutated(book, false, 'all');
        setLocalParts((p) => bumpAllParts(p));
        setVersion((v) => v + 1);
      }
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [book]);

  const [zooms, setZooms] = useState<Record<string, number>>({});
  const preferences = usePreferences();
  // A sheet opens at 100%, as in Excel for the web, whatever zoom its file keeps; that zoom is
  // saved again unless it is changed here.
  const zoom = zooms[sheet] ?? readSheetZoom(workbookId, sheet, 1, preferences);
  function setZoom(value: number) {
    const next = clampZoom(value);
    setZooms((previous) => ({ ...previous, [sheet]: next }));
    saveSheetZoom(workbookId, sheet, next, preferences);
  }
  function exportExcel() {
    const ops: Op[] = sheets.flatMap(({ id }) => {
      const imported = book.layout(id).view ?? { zoom: 100, gridlines: true };
      const level = Math.round(
        (zooms[id] ?? readSheetZoom(workbookId, id, imported.zoom / 100, preferences)) * 100,
      );
      const { gridlines } = readViewOptions(workbookId, id, imported.gridlines, preferences);
      return level === imported.zoom && gridlines === imported.gridlines
        ? []
        : [{ type: 'setWorksheetView', sheet: id, view: { zoom: level, gridlines } }];
    });
    if (!ops.length) return book.toXlsx();
    using copy = Sheets.fromCheckpointPacked(book.checkpointPacked(), { assets: book.assetStore });
    copy.apply(ops);
    return copy.toXlsx();
  }

  function focusGrid() {
    if (keyboard.current !== null) keyboard.current();
    else cellInput.current?.focus({ preventScroll: true });
  }

  function openSheet(id: string, next = single({ row: 0, col: 0 })) {
    setLocalSheet(id);
    latest().navigate(id);

    setSelection(next);
    // A fresh grid selects A1 and takes focus, even when reopening the current tab.
    setOpening((n) => n + 1);
  }

  function record(next: { undos: Step[]; redos: Step[] }) {
    steps.current = next;
    setHistory(next);
  }

  /**
   * Applies an atomic local batch and saves its summary. Returns what
   * the engine answered, or the refusal. `undo`: they are an earlier change's reverse.
   */
  function commit(
    ops: Op[],
    undo = false,
    tabs?: BookOp[],
  ): { applied: Applied; book: BookOp[] | undefined } | { refused: unknown } {
    try {
      const change = latest().begin?.();
      const {
        applied,
        summary,
        previousChange: before,
      } = book.applySummarized(ops, undo, change?.time, change?.id);
      const putBack = () => {
        book.apply(applied.reverse);
        book.setLastChange(before);
      };
      if (
        applied.changed.sheets &&
        latest().nameTaken &&
        book.sheets().some((s) => latest().nameTaken?.(s.name))
      ) {
        putBack();
        return { refused: new Error('A document already uses this sheet name.') };
      }
      try {
        const reverse = latest().onChange(
          ops,
          summary,
          applied.changed.sheets || !!tabs,
          change,
          applied.reverse,
          before,
          tabs,
        );
        return { applied, book: reverse || undefined };
      } catch (refused) {
        putBack();
        return { refused };
      }
    } catch (refused) {
      return { refused };
    }
  }

  /** After the workbook changed: re-read it, and keep the open sheet one that exists. */
  function changed(what: Changed, reverse: Op[], ops: Op[], onSheet: string) {
    // The tabs and sheet policies are drawn again when sheet metadata or protection changed.
    const sheetsChanged =
      what.sheets || what.on.some((c) => c.all || c.parts.includes('protection'));
    const now = sheetsChanged ? book.sheets() : sheets;
    const chartsChanged =
      reverse.some(
        (op) =>
          op.type !== 'restore' ||
          (op.put !== undefined && op.put.length > 0) ||
          (op.drop !== undefined && op.drop.length > 0),
      ) || what.on.some((c) => c.all || c.parts.includes('charts'));
    markWorkbookMutated(book, chartsChanged, what);

    setLocalParts((p) => bumpAppliedParts(p, what, reverse, ops));
    setVersion((v) => v + 1);
    const added = ops.findLast(
      (op) => op.type === 'addSheet' || op.type === 'pasteSheet' || op.type === 'duplicateSheet',
    );
    if (added !== undefined) {
      openSheet(added.id);
    } else if (!now.some((s) => s.id === onSheet && !s.hidden)) {
      openSheet(firstShown(now));
    } else {
      const moved = what.on.find((change) => change.sheet === onSheet);
      const { rowCount, columnCount } =
        onSheet !== sheet || moved?.all === true || moved?.layout === true
          ? book.layout(onSheet)
          : view.layout;
      const current = selection;
      if (
        [...current.prior, current.last].some(
          ({ endRow, endCol }) => endRow >= rowCount || endCol >= columnCount,
        )
      ) {
        openSheet(onSheet);
      } else if (onSheet !== sheet) {
        openSheet(onSheet);
      }
    }
  }

  function apply(input: Op | Op[], options?: ApplyOptions): boolean {
    if (sheetMode(scope) === 'Viewing') return false;
    if (!Array.isArray(input) && latest().tabCommand(input)) return true;
    if (Array.isArray(input) && input.length === 0) return true;
    const entered = Array.isArray(input) ? input : [input];
    const typed = options?.typedEntry ? entered.find((op) => op.type === 'setCell') : undefined;
    const typedSheetHasTables =
      typed !== undefined ? (sheets.find((s) => s.id === typed.sheet)?.hasTables ?? true) : false;
    // Read from the workbook, not this render's view: an earlier change in the same event may
    // already have changed it.
    const ops = typed && !guarded && typedSheetHasTables ? growTables(book, entered) : [...entered];
    const resize = typed ? ops.find((op) => op.type === 'resizeTable') : undefined;
    const table =
      typed && resize
        ? book.tables(typed.sheet).find((candidate) => candidate.id === resize.table)
        : undefined;
    const filter = typed && table ? book.filter(typed.sheet) : null;
    const tableFilter =
      table && filter && sameRange(filter.range, tableDataRange(table)) ? filter : null;
    if (typed && table && resize && tableFilter)
      ops.push({
        type: 'setFilter',
        sheet: typed.sheet,
        range: tableDataRange({ ...table, range: resize.range }),
      });
    const continuation =
      typed && resize && table && resize.range.endRow > table.range.endRow
        ? continuingFormulas(book, typed.sheet, typed.row, typed.col, table)
        : [];
    if (typed && (!guarded || policy.allowed.includes('formatColumns'))) {
      const width = widenNumberEntry(
        typed.sheet === sheet ? view : readView(book, typed.sheet, version, false),
        typed,
        ops,
      );
      if (width) ops.push(width);
      ops.push(...continuation);
    }
    const { undos } = steps.current;
    const last = undos.at(-1);
    const group = options?.group;
    const sameGroup = group !== undefined && last?.group === group && last.sheet === sheet;
    if (options?.replaceGroup && !sameGroup) return false;
    const result = commit(options?.replaceGroup && last ? [...last.ops, ...ops] : ops);
    if ('refused' in result) {
      const e = result.refused;
      if (e instanceof CoreError && e.code === 'sheet_protected') {
        setError(undefined);
        showProtectionToast(scope);
        return false;
      }
      // The engine says which operation it refused only by its message: the first is named.
      setError({
        operation: ops[0]?.type ?? 'setCell',
        message: e instanceof Error ? e.message : String(e),
        ...(e instanceof CoreError ? { code: e.code } : {}),
      });
      return false;
    }
    // Clicking Add sheet can submit a rename first. A successful add must not hide its refusal.
    setError((previous) =>
      ops.some((op) => op.type === 'addSheet') && previous?.operation === 'renameSheet'
        ? previous
        : undefined,
    );
    // Joined to the change before, its reverse first: undone, this one is undone before that.
    const bookReverse = result.book?.length ? result.book : undefined;
    const joined = sameGroup
      ? [
          ...undos.slice(0, -1),
          {
            ...last,
            ops: [...result.applied.reverse, ...last.ops],
            ...((bookReverse || last.book) && {
              book: [...(bookReverse ?? []), ...(last.book ?? [])],
            }),
          },
        ]
      : [
          ...undos,
          { ops: result.applied.reverse, sheet, group, ...(bookReverse && { book: bookReverse }) },
        ].slice(-HISTORY);
    const policyChange = ops.some(
      (op) => op.type === 'setSheetProtection' || op.type === 'protectWorkbook',
    );
    record({ undos: policyChange ? [] : joined, redos: [] });
    if (policyChange) edit.set(undefined);
    changed(result.applied.changed, result.applied.reverse, ops, sheet);
    const fill = typed && !guarded && typedSheetHasTables ? calculatedColumn(book, typed) : [];
    const filled = fill.length > 0 && apply(fill);
    if (typed && table && resize) {
      const undo: Op[] = [{ type: 'resizeTable', table: table.id, range: table.range }];
      if (tableFilter)
        undo.push({ type: 'setFilter', sheet: typed.sheet, range: tableFilter.range });
      for (const op of ops) {
        if (op.type === 'setFormat') undo.push({ ...op, format: { numberFormat: null } });
        if (op.type === 'setCell' && !entered.includes(op)) undo.push({ ...op, input: '' });
      }
      for (const op of fill) undo.push({ ...op, input: '' });
      setTableExpansion({
        at: typed,
        sheet: typed.sheet,
        version: version + (filled ? 2 : 1),
        undo,
      });
    }

    return true;
  }

  function refreshLinks(links: DataLink[]): boolean {
    if (!links.length) return false;
    const ops: Op[] = links.map((link) => ({ type: 'setDataLink', link }));
    try {
      const saved = sheetMode(scope) !== 'Viewing';
      const change = saved ? latest().begin?.() : undefined;
      const {
        applied,
        summary,
        previousChange: before,
      } = book.applySummarized(ops, false, change?.time, change?.id);
      if (!applied.reverse.length) {
        book.setLastChange(before);
        return false;
      }
      // Saved as a change that is in no one's history; while Viewing, only shown.
      if (saved)
        try {
          latest().onChange(
            ops,
            { ...summary, items: [], touched: [] },
            false,
            change,
            applied.reverse,
            before,
          );
        } catch {
          book.apply(applied.reverse);
          book.setLastChange(before);
          return false;
        }
      markWorkbookMutated(book, false, applied.changed);
      setLocalParts((p) => bumpAppliedParts(p, applied.changed, applied.reverse));
      setVersion((v) => v + 1);
      return true;
    } catch {
      return false;
    }
  }

  function travel(direction: 'undo' | 'redo') {
    if (sheetMode(scope) === 'Viewing') return;
    const { undos, redos } = steps.current;
    const from = direction === 'undo' ? undos : redos;
    const entry = from.at(-1);
    if (entry === undefined) {
      if (direction === 'undo' && session) void undoAdded(session, sheet);
      return;
    }
    const result = commit(entry.ops, direction === 'undo', entry.book);
    if ('refused' in result) {
      // What undo would put back no longer fits the workbook: the history is of no more use.
      record({ undos: [], redos: [] });
      const e = result.refused;
      setError({
        operation: entry.ops[0]?.type ?? 'restore',
        message: e instanceof Error ? e.message : String(e),
        ...(e instanceof CoreError ? { code: e.code } : {}),
      });
      return;
    }
    const back: Step = {
      ops: result.applied.reverse,
      sheet: entry.book ? sheet : entry.sheet,
      ...(result.book?.length && { book: result.book }),
    };
    record(
      direction === 'undo'
        ? { undos: undos.slice(0, -1), redos: [...redos, back] }
        : { undos: [...undos, back], redos: redos.slice(0, -1) },
    );
    setError(undefined);
    // Back on the sheet the change was made on, when it is still there.
    changed(result.applied.changed, result.applied.reverse, [], entry.sheet);
    focusGrid();
  }

  // The same object while nothing it holds has changed: everything that reads the editor is
  // drawn again when it is a new one. Its functions read only what is listed here, refs, state
  // setters and the latest handlers.
  return useMemo<Editor>(
    () => ({
      recordTabs: (ops, tabs) => {
        record({
          undos: [...steps.current.undos, { ops, sheet, book: tabs }].slice(-HISTORY),
          redos: [],
        });
      },
      forgetHistory: () => record({ undos: [], redos: [] }),
      workbook: book,
      workbookId,
      sheet,
      sheets,
      view,
      version,
      parts,
      selection,
      setSelection,
      ranges: [...selection.prior, selection.last],
      apply,
      refreshLinks,
      undo: () => travel('undo'),
      redo: () => travel('redo'),
      unlockedAreas,
      accessProtection: (range, password, resume = false) => {
        book.accessProtection(sheet, range, password, resume);
        edit.set(undefined);
        markWorkbookMutated(book, false, 'all');
        setLocalParts((p) => bumpAllParts(p));
        setVersion((v) => v + 1);
        record({ undos: [], redos: [] });
      },
      canUndo: history.undos.length > 0 || (!!session && canUndoAdded(session, sheet)),
      tableExpansion: tableExpansion?.version === version ? tableExpansion : undefined,
      canRedo: history.redos.length > 0,
      openSheet,
      focusGrid,
      keyboard,
      zoom,
      setZoom,
      zoomToSelection,
      chartPlacement,
      exportExcel,
      cellInput,
      goToCell,
      opening,
      error,
      setError,
      contextMenu,
      setContextMenu,
      edit,
      showFormulas,
      setShowFormulas,
      scope,
    }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the functions are this render's
    [
      book,
      workbookId,
      sheet,
      sheets,
      view,
      version,
      parts,
      selection,
      history,
      guarded,
      lockedSelection,
      unlockedSelection,
      tableExpansion,
      opening,
      error,
      contextMenu,
      zoom,
      zooms,
      showFormulas,
      edit,
      scope,
    ],
  );
}

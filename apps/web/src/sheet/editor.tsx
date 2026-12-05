// The editor's state, shared by everything in the spreadsheet editor: the workbook, the open
// sheet, the selection, and the history of changes. Each feature reads it with `useEditor()`
// and changes the workbook only through `apply`, so that every change can be undone, is saved,
// and is shown. A change is an envelope (`changes.ts`), which the engine applies and answers
// with the operations that reverse it: undo applies those, as a change of its own.
//
// Others' changes (another tab's, later a server's) come through `receive`: before they change
// the workbook, the steps of undo and redo, the selection and an edit under way are moved past
// them (`sync/moving.ts`), so that undo only undoes this person's own changes.

import {
  type Applied,
  type CellRef,
  type CellView,
  type Changed,
  type Envelope,
  type Op,
  type Range,
  type SheetInfo,
  type SheetLayout,
  CoreError,
  type Workbook,
} from '@usual-office/core';
import {
  createContext,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { TabPosition } from './tabPosition.ts';
import { inPlace, moveSteps, type Step, type TravelSelection } from '../sync/moving.ts';
import { envelope } from './changes.ts';
import { EditStore } from './formula/editStore.ts';
import { type Selection, single } from './gridSelection.ts';
import { CellBorders, CellFormats, usedEnd } from './sheetData.ts';
import { growTables } from './table/tableActions.ts';

/** How many changes can be undone. */
const HISTORY = 100;
/** How often the engine's clock is moved on. */
const TICK_MS = 60_000;

/** An operation the engine refused: its error's code (`CoreError`) and message. */
type Refusal = { operation: Op['type']; message: string; code?: string };

/** A change made, as the editor gives it to be saved. */
export type Change = {
  envelope: Envelope;
  applied: Applied;
  /** The workbook's file before the change, when `wantsBefore` asked for it. */
  before?: string;
};

/** How a change is applied. */
export type ApplyOptions = {
  selection?: TravelSelection | undefined;
  /**
   * Undone with the change before it when that one was applied with the same group, and
   * nothing came between: a document's typing, a word at a time (DOCS-EDIT-005). Each is still
   * an envelope of its own, saved and sent as it is made.
   */
  group?: string | undefined;
};

/** What the editor tells of the changes it makes. */
export type ChangeHandlers = {
  /** After each change: to save it. */
  onChange: (change: Change) => void;
  /** Before each change: whether the workbook's file before it is wanted (for a version). */
  wantsBefore?: () => boolean;
};

/** What the open sheet holds, read once per change. */
export type SheetView = {
  layout: SheetLayout;
  cells: CellView[];
  /** The cells' set format attributes, by cell or as the engine's rectangles. */
  formats: CellFormats;
  borders: CellBorders;
  merges: Range[];
  /** The last row and column with anything in them, as Excel's used range; none when empty. */
  used: CellRef | undefined;
};

export type Editor = {
  position: TabPosition;
  /** The workbook. Read it freely; change it only with `apply`. */
  workbook: Workbook;
  /** The open sheet's ID. */
  sheet: string;
  sheets: SheetInfo[];
  /** What the open sheet holds, as of the last change. */
  view: SheetView;
  /** Counts changes, undos and redos: a new value means the workbook changed. */
  version: number;
  selection: Selection;
  setSelection: (selection: Selection) => void;
  /** The selection's ranges, the last one last. */
  ranges: Range[];
  /**
   * Applies operations as one change: all of them, or (one refused) none, with the refusal
   * shown. The change is saved, and undone as one. Returns whether it was applied.
   */
  apply: (ops: Op | Op[], options?: ApplyOptions) => boolean;
  undo: () => void;
  redo: () => void;
  /**
   * Tells `listener` the operations each undo or redo applied, once applied: a document puts
   * its caret where they changed it. Returns how to stop.
   */
  onTravel: (listener: (ops: Op[], at?: TravelSelection['to']) => void) => () => void;
  /**
   * Tells `listener` of others' changes before they change the workbook (`receive`), as they
   * are made on it as it is: a document moves its caret past them. Returns how to stop.
   */
  onReceive: (listener: (past: Op[]) => void) => () => void;
  /**
   * Makes a whole workbook file the workbook (an earlier version of it), as one change: saved,
   * and undone as one (`replaceWorkbook`).
   */
  restore: (json: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * Others' changes are about to change the workbook: `past` is what they do to it as it is
   * now, and `change` changes it (throwing if refused, when nothing is kept), giving what
   * changed. Undo, redo, the selection and an edit under way are moved past them first.
   */
  receive: (past: Op[], change: () => Changed[]) => void;
  /** A change made here was refused after it was shown (by the order): its refusal is shown. */
  refused: (envelope: Envelope, cause: unknown) => void;
  /** Opens a sheet with its last selection and the keyboard on its cells. */
  openSheet: (sheet: string) => void;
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
  /** The formula bar's input, which holds the keyboard while the cells have it. */
  cellInput: RefObject<HTMLTextAreaElement | null>;
  /** Selects a cell of the open sheet and scrolls it into view. Set by the grid. */
  goToCell: RefObject<((at: CellRef) => void) | null>;
  /** Counts sheet openings: the grid starts afresh on each. */
  opening: number;
  error: Refusal | undefined;
  setError: (error: Refusal | undefined) => void;
  /** Where the grid's right-click menu is open, in window pixels; `undefined` when closed. */
  contextMenu: { x: number; y: number } | undefined;
  setContextMenu: (at: { x: number; y: number } | undefined) => void;
  /** The edit of a cell under way, if any: see `formula/editStore.ts`. */
  edit: EditStore;
  /** Whether cells with formulas show their formulas instead of their values. */
  showFormulas: boolean;
  setShowFormulas: (shown: boolean) => void;
};

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (editor === null) throw new Error('useEditor is for the spreadsheet editor only.');
  return editor;
}

export const cellKey = (row: number, col: number) => `${row}:${col}`;

/** `version` is only for memoizing: the same workbook reads differently after a change. */
function readView(workbook: Workbook, sheet: string, _version: number): SheetView {
  const cells = workbook.cells(sheet);
  const regions = workbook.formatRegions(sheet);
  const merges = workbook.merges(sheet);
  return {
    layout: workbook.layout(sheet),
    cells,
    formats: new CellFormats(regions),
    borders: new CellBorders(workbook.borderRegions(sheet)),
    merges,
    used: usedEnd(cells, regions, merges),
  };
}

function firstShown(sheets: SheetInfo[]) {
  return (sheets.find((s) => !s.hidden) ?? sheets[0])?.id ?? '';
}

/** The editor's state for a workbook, which it changes in place. */
export function useEditorState(book: Workbook, handlers: ChangeHandlers): Editor {
  const [history, setHistory] = useState<{ undos: Step[]; redos: Step[] }>({
    undos: [],
    redos: [],
  });
  // Read in handlers: two changes in one event each see the one before.
  const steps = useRef(history);
  const cellInput = useRef<HTMLTextAreaElement>(null);
  const goToCell = useRef<(at: CellRef) => void>(null);
  const keyboard = useRef<(() => void) | null>(null);
  const [travelled] = useState(() => new Set<(ops: Op[], at?: TravelSelection['to']) => void>());
  const [receivers] = useState(() => new Set<(past: Op[]) => void>());
  const [sheets, setSheets] = useState(() => book.sheets());
  const [sheet, setSheet] = useState(() => firstShown(sheets));
  const [version, setVersion] = useState(0);
  const [positions] = useState(() => new Map<string, TabPosition>());
  const position = useMemo(() => {
    const kept = positions.get(sheet) ?? new TabPosition();
    positions.set(sheet, kept);
    return kept;
  }, [positions, sheet]);
  const [opening, setOpening] = useState(0);
  const [selection, setSelectionState] = useState(() => single({ row: 0, col: 0 }));
  // The selection as last set, for others' changes that come between renders.
  const latestSelection = useRef(selection);
  const setSelection = (next: Selection) => {
    latestSelection.current = next;
    setSelectionState(next);
  };
  const [error, setError] = useState<Refusal>();
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number }>();
  const [zoom, setZoom] = useState(1);
  const [edit] = useState(() => new EditStore());
  const [showFormulas, setShowFormulas] = useState(false);

  // The engine has no clock: it is moved on each minute, so that `TODAY()` and the filters by
  // date follow the date while the sheet is open. It works nothing out unless the date changed.
  useEffect(() => {
    const timer = setInterval(() => {
      if (book.tick()) setVersion((v) => v + 1);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [book]);

  const view = useMemo(() => readView(book, sheet, version), [book, sheet, version]);

  function focusGrid() {
    if (keyboard.current !== null) keyboard.current();
    else cellInput.current?.focus({ preventScroll: true });
  }

  function openSheet(id: string) {
    position.keep({ cells: latestSelection.current });
    const kept = positions.get(id)?.saved.cells;
    const layout = kept && book.layout(id);
    const fits =
      kept &&
      layout &&
      [kept.last, ...kept.prior].every(
        (r) => r.endRow < layout.rowCount && r.endCol < layout.columnCount,
      );
    setSheet(id);
    setSelection(fits ? kept : single({ row: 0, col: 0 }));
    // The newly mounted editor takes the keyboard, even when reopening the current tab.
    setOpening((n) => n + 1);
  }

  function record(next: { undos: Step[]; redos: Step[] }) {
    steps.current = next;
    setHistory(next);
  }

  /**
   * Applies operations as one change, an envelope: all, or (one refused) none. Gives back what
   * the engine answered, or the refusal. `undo`: they are an earlier change's reverse.
   */
  function commit(ops: Op[], undo = false): { applied: Applied } | { refused: unknown } {
    const before = handlers.wantsBefore?.() === true ? book.toJson() : undefined;
    const change = envelope(ops, undo);
    let applied: Applied;
    try {
      applied = book.applyEnvelope(change);
    } catch (refused) {
      return { refused };
    }
    handlers.onChange({ envelope: change, applied, ...(before === undefined ? {} : { before }) });
    return { applied };
  }

  /** After the workbook changed: re-read it, and keep the open sheet one that exists. */
  function changed(what: Changed, ops: Op[], onSheet: string) {
    // The tabs are drawn again only when the list of sheets changed.
    const now = book.sheets();
    if (what.sheets) {
      setSheets(now);
      const ids = new Set(now.map((tab) => tab.id));
      for (const id of positions.keys()) if (!ids.has(id)) positions.delete(id);
    }
    setVersion((v) => v + 1);
    const added = ops.findLast(
      (op) => op.type === 'addSheet' || op.type === 'addTab' || op.type === 'duplicateSheet',
    );
    if (added !== undefined) {
      openSheet(added.id);
    } else if (!now.some((s) => s.id === onSheet && !s.hidden)) {
      openSheet(firstShown(now));
    } else if (onSheet !== sheet) {
      openSheet(onSheet);
    } else {
      const moved = what.on.find((change) => change.sheet === onSheet);
      const { rowCount, columnCount } =
        moved?.all === true || moved?.layout === true ? book.layout(onSheet) : view.layout;
      const current = latestSelection.current;
      if (
        [...current.prior, current.last].some(
          ({ endRow, endCol }) => endRow >= rowCount || endCol >= columnCount,
        )
      ) {
        openSheet(onSheet);
      }
    }
  }

  function apply(input: Op | Op[], options?: ApplyOptions): boolean {
    if (Array.isArray(input) && input.length === 0) return true;
    // A table grows when typed directly below or right of it.
    const ops = growTables(book, Array.isArray(input) ? input : [input]);
    const result = commit(ops);
    if ('refused' in result) {
      const e = result.refused;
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
    const { undos } = steps.current;
    const last = undos.at(-1);
    const group = options?.group;
    const bookmark = options?.selection && {
      from: options.selection.to,
      to: options.selection.from,
    };
    // Joined to the change before, its reverse first: undone, this one is undone before that.
    const joined =
      group !== undefined && last?.group === group && last.sheet === sheet
        ? [
            ...undos.slice(0, -1),
            {
              ...last,
              selection: bookmark && { ...bookmark, to: last.selection?.to ?? bookmark.to },
              ops: [...result.applied.reverse, ...last.ops],
            },
          ]
        : [...undos, { ops: result.applied.reverse, sheet, group, selection: bookmark }].slice(
            -HISTORY,
          );
    record({ undos: joined, redos: [] });
    changed(result.applied.changed, ops, sheet);
    return true;
  }

  function travel(direction: 'undo' | 'redo') {
    const { undos, redos } = steps.current;
    const from = direction === 'undo' ? undos : redos;
    const entry = from.at(-1);
    if (entry === undefined) return;
    const result = commit(entry.ops, direction === 'undo');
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
    const bookmark = entry.selection;
    const back = {
      ops: result.applied.reverse,
      sheet: bookmark ? entry.sheet : sheet,
      selection: bookmark && { from: bookmark.to, to: bookmark.from },
    };
    record(
      direction === 'undo'
        ? { undos: undos.slice(0, -1), redos: [...redos, back] }
        : { undos: [...undos, back], redos: redos.slice(0, -1) },
    );
    setError(undefined);
    // Back on the sheet the change was made on, when it is still there.
    changed(result.applied.changed, [], entry.sheet);
    if (entry.sheet !== sheet && bookmark) {
      const destination = positions.get(entry.sheet);
      destination?.keep({
        text: { marginPage: destination.saved.text?.marginPage ?? 1, selection: bookmark.to },
      });
    }
    for (const listener of travelled) listener(entry.ops, bookmark?.to);
    focusGrid();
  }

  function restore(json: string) {
    const ops: Op[] = [{ type: 'replaceWorkbook', file: json }];
    const result = commit(ops);
    if ('refused' in result) {
      const e = result.refused;
      setError({
        operation: 'replaceWorkbook',
        message: e instanceof Error ? e.message : String(e),
        ...(e instanceof CoreError ? { code: e.code } : {}),
      });
      return;
    }
    record({
      undos: [...steps.current.undos, { ops: result.applied.reverse, sheet }].slice(-HISTORY),
      redos: [],
    });
    setError(undefined);
    changed(result.applied.changed, [], sheet);
    focusGrid();
  }

  /** Where a cell of `on` is after `past`; `undefined` when it is gone. */
  function cellAfter(past: Op[], on: string, row: number, col: number): CellRef | undefined {
    let ops: Op[] = [{ type: 'setCell', sheet: on, row, col, input: '.' }];
    for (const op of past) ops = ops.flatMap((moved) => book.transform(moved, op));
    const [moved] = ops;
    return moved?.type === 'setCell' && moved.sheet === on
      ? { row: moved.row, col: moved.col }
      : undefined;
  }

  /** A range of the open sheet after `past`: around what is left of it. */
  function rangeAfter(past: Op[], range: Range): Range | undefined {
    let ops: Op[] = [{ type: 'clearFormat', sheet, range }];
    for (const op of past) ops = ops.flatMap((moved) => book.transform(moved, op));
    const ranges = ops.flatMap((moved) =>
      moved.type === 'clearFormat' && moved.sheet === sheet ? [moved.range] : [],
    );
    if (ranges.length === 0) return undefined;
    return {
      startRow: Math.min(...ranges.map((r) => r.startRow)),
      startCol: Math.min(...ranges.map((r) => r.startCol)),
      endRow: Math.max(...ranges.map((r) => r.endRow)),
      endCol: Math.max(...ranges.map((r) => r.endCol)),
    };
  }

  function receive(past: Op[], change: () => Changed[]) {
    const { undos, redos } = steps.current;
    const moved = { undos: moveSteps(book, undos, past), redos: moveSteps(book, redos, past) };
    // Rows and columns inserted or deleted by others move what is selected and an edit's cell.
    let selected: Selection | undefined;
    let origin: { sheet: string; row: number; col: number } | undefined;
    if (!inPlace(past)) {
      const current = latestSelection.current;
      const active = cellAfter(past, sheet, current.active.row, current.active.col);
      if (active !== undefined) {
        const last = rangeAfter(past, current.last) ?? {
          ...active,
          endRow: active.row,
          endCol: active.col,
          startRow: active.row,
          startCol: active.col,
        };
        selected = {
          active,
          last,
          prior: current.prior.flatMap((range) => rangeAfter(past, range) ?? []),
        };
      }
      const editing = edit.get()?.origin;
      if (editing !== undefined) {
        const at = cellAfter(past, editing.sheet, editing.row, editing.col);
        if (at !== undefined) origin = { sheet: editing.sheet, ...at };
      }
    }
    for (const listener of receivers) listener(past);
    const changes = change();
    record(moved);
    if (selected !== undefined) setSelection(selected);
    if (origin !== undefined) edit.update({ origin });
    changed(
      {
        sheets: changes.some((c) => c.sheets),
        workbook: changes.some((c) => c.workbook),
        on: changes.flatMap((c) => c.on),
      },
      [],
      sheet,
    );
  }

  function showRefusal(made: Envelope, cause: unknown) {
    // What undo would do was worked out with the change in: it is of no more use.
    record({ undos: [], redos: [] });
    setError({
      operation: made.ops[0]?.type ?? 'setCell',
      message: cause instanceof Error ? cause.message : String(cause),
      ...(cause instanceof CoreError ? { code: cause.code } : {}),
    });
  }

  return {
    workbook: book,
    position,
    sheet,
    sheets,
    view,
    version,
    selection,
    setSelection,
    ranges: [...selection.prior, selection.last],
    apply,
    undo: () => travel('undo'),
    redo: () => travel('redo'),
    onTravel: (listener) => {
      travelled.add(listener);
      return () => travelled.delete(listener);
    },
    onReceive: (listener) => {
      receivers.add(listener);
      return () => receivers.delete(listener);
    },
    restore,
    canUndo: history.undos.length > 0,
    canRedo: history.redos.length > 0,
    receive,
    refused: showRefusal,
    openSheet,
    focusGrid,
    keyboard,
    zoom,
    setZoom,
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
  };
}

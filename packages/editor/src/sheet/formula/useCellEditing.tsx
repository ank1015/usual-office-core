import { ruleMessage } from '../validation/ruleMessage.ts';
// Editing a cell, as the grid does it, with what Sheets adds for formulas: references coloured
// and outlined, suggestions of functions, tables and columns, the function's help, pointing at cells to put their
// references in (clicking, dragging, the arrow keys, on any sheet), and F4. The edit itself is
// kept in the editor's `EditStore`; the grid draws it and gives the keys and the pointer here
// first.

import { requestCellEdit } from '../protection/ManageProtection.tsx';
import { indexCells, single } from '../gridSelection.ts';
import {
  type CellRef,
  type Op,
  translateFormula,
  type ValidationAlertStyle,
} from '@usual-office/core/sheets';
import {
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
  type SyntheticEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { Editor } from '../editor.tsx';
import { withTypedLink } from '../links/linkUrl.ts';
import { typedLinks } from '../links/dataLinks.ts';
import { liveTabOf } from '../../dataLinks/live.ts';
import { useEditorInstance } from '../../host.tsx';
import { tabFiles } from '../../workbook/files.ts';
import { topLeft, type Dimension, type Selection, type SelectionKind } from '../gridSelection.ts';
import { columnData, tableAt } from '../table/tableModel.ts';
import { functionNamed, suggestionsFor, type Suggestion } from './catalog.ts';
import type { EditSession } from './editStore.ts';
import { FormulaAssist } from './FormulaAssist.tsx';
import { refContext } from './formulaTables.ts';
import { escapeColumn } from './tableRefs.ts';
import { suggestionsAt as offeredAt } from './suggest.ts';
import {
  addressOf,
  callAtCaret,
  canPointAt,
  closeParentheses,
  cycleReference,
  isFormula,
  sheetPrefix,
  tokenize,
} from './tokens.ts';
import './formula.css';
import { surfaceOf } from '../scope.ts';

export type ValidationAlertState = {
  style: ValidationAlertStyle;
  title: string | undefined;
  text: string | undefined;
  /** Keeps what was typed. */
  proceed: () => void;
  /** Goes back to the edit, with what was typed. */
  retry: () => void;
  /** Leaves the cell as it was. */
  cancel: () => void;
};

const MOVES: Record<string, [Dimension, number]> = {
  ArrowUp: ['row', -1],
  ArrowDown: ['row', 1],
  ArrowLeft: ['col', -1],
  ArrowRight: ['col', 1],
};

/** What the grid lends: finding the cell under the pointer, and moving among cells. */
export type GridAccess = {
  hit: (clientX: number, clientY: number) => { at: CellRef; kind: SelectionKind } | undefined;
  /** Selects a cell and scrolls it into view. */
  go: (at: CellRef) => void;
  /** Scrolls a cell into view. */
  reveal: (at: CellRef) => void;
  /** The next shown cell that way (with Ctrl, to the edge of the data). */
  step: (from: CellRef, axis: Dimension, delta: number, jump: boolean) => CellRef;
};

const sameCell = (a: CellRef, b: CellRef) => a.row === b.row && a.col === b.col;
const cellOf = (s: EditSession) => ({ row: s.origin.row, col: s.origin.col });

export function useCellEditing(
  editor: Editor,
  active: CellRef,
  /** The input of the active cell, as it is. */
  currentInput: string,
  grid: GridAccess,
) {
  const store = editor.edit;
  // The open workbook, whose tabs a typed link names (none in a page with no session).
  const { session: workbook } = useEditorInstance();
  const session = useSyncExternalStore(store.subscribe, store.get);
  // Also when only the help is collapsed or expanded.
  useSyncExternalStore(store.subscribe, store.version);
  const input = editor.cellInput;
  const [choice, setChoice] = useState({ name: '', index: 0 });

  /** The suggestions at the caret: none while a reference is being pointed at. */
  function suggestionsAt(s: EditSession) {
    if (s.autoSum === true) {
      return {
        name: 'autoSum',
        start: 1,
        typed: 'SUM',
        list: suggestionsFor('SUM').map((info) => ({
          name: info.name,
          description: info.description,
          group: 'Functions',
          insert: info.name,
        })),
      };
    }
    if (s.pointing !== undefined) return undefined;
    const offered = offeredAt(s.text, s.caret, refContext(editor));
    // Keyed by where and what is typed, so a choice made with the arrows stays while it does.
    return offered === undefined
      ? undefined
      : { ...offered, name: `${offered.start}:${offered.typed}` };
  }
  const drag = useRef<{ pointer: number; kind: SelectionKind }>(undefined);
  const editing = session?.text;
  /** The edit goes into the active cell of this sheet: else it is shown in the formula bar only. */
  const here =
    session !== undefined &&
    session.origin.sheet === editor.sheet &&
    sameCell(session.origin, active);

  const opened = useRef(false);
  useLayoutEffect(() => {
    if (opened.current) return;
    opened.current = true;
    // A grid opened afresh (another sheet, or the same again): a formula's edit goes on, to point
    // at cells there; any other is left, as it was before.
    const s = store.get();
    if (
      s !== undefined &&
      !isFormula(s.text) &&
      !(s.origin.sheet === editor.sheet && sameCell(s.origin, active))
    )
      store.set(undefined);
    // A text area made afresh has its caret at the start: the edit's is where it was.
    const el = input.current;
    const kept = store.get();
    if (el !== null) {
      const caret = kept === undefined ? el.value.length : Math.min(kept.caret, el.value.length);
      el.setSelectionRange(caret, caret);
    }
    const back = store.takeReturn();
    if (back !== undefined) {
      grid.go(back.delta === 0 ? back.at : grid.step(back.at, back.axis, back.delta, false));
      if (back.selection !== undefined) editor.setSelection(back.selection);
    }
  });

  useLayoutEffect(() => {
    const el = input.current;
    if (session?.placeCaret !== true || el === null) return;
    el.setSelectionRange(
      session.caret,
      session.completion === undefined ? session.caret : session.text.length,
    );
    store.caretPlaced();
  });

  function caretNow(s: EditSession) {
    const el = input.current;
    return el !== null && el.value === s.text ? (el.selectionStart ?? s.text.length) : s.caret;
  }

  function setEditing(
    text: string | undefined,
    place: EditSession['place'] = 'cell',
    mode?: EditSession['mode'],
    afterUnlock = text,
  ) {
    if (text === undefined) return store.set(undefined);
    if (store.get() !== undefined)
      return store.update({ text, caret: text.length, pointing: undefined });
    const start = (value: string) =>
      store.set({
        text: value,
        origin: { sheet: editor.sheet, row: active.row, col: active.col },
        initial: currentInput,
        selection: editor.selection,
        caret: value.length,
        place,
        mode,
        placeCaret: place === 'cell',
      });
    if (requestCellEdit(editor, single(active).last, () => start(afterUnlock ?? text))) start(text);
  }

  /**
   * A data validation alert, shown when what was typed fails the cell's rule, as Excel's: Stop
   * offers Retry (back to the edit) and Cancel; Warning, keeping it (Yes), editing it (No) or
   * Cancel; Information, keeping it (OK) or Cancel.
   */
  const [alert, setAlert] = useState<ValidationAlertState>();
  const columnSliceCache = useRef<
    | {
        workbook: Editor['workbook'];
        sheet: string;
        col: number;
        row: number;
        cellsVersion: number;
        entries: { lower: string; value: string }[];
      }
    | undefined
  >(undefined);

  /** Puts what is typed into the cell where the edit began. */
  function commit(fill = false) {
    const s = store.get();
    if (s === undefined) return;
    store.set(undefined);
    let text = closeParentheses(s.text);
    if (isFormula(text)) {
      const table = tableAt(editor.workbook.tables(s.origin.sheet), s.origin.row, s.origin.col);
      if (table) {
        const prefix = table.name.toLowerCase() + '[@';
        text =
          '=' +
          tokenize(text)
            .map((token) =>
              token.kind === 'table' && token.text.toLowerCase().startsWith(prefix)
                ? token.text.slice(table.name.length)
                : token.text,
            )
            .join('');
      }
    }
    if (!fill && text === s.initial && !s.wrap) return;
    const sheet = s.origin.sheet,
      at = cellOf(s);
    const selection = editor.sheet === sheet ? editor.selection : s.selection;
    const ranges =
      fill && selection !== undefined
        ? [...selection.prior, selection.last]
        : [{ startRow: at.row, endRow: at.row, startCol: at.col, endCol: at.col }];
    const proceed = (links: Op[] = []) => {
      const ops: Op[] = [...links];
      const written = new Set<string>();
      const merges = editor.sheet === sheet ? editor.view.merges : editor.workbook.merges(sheet);
      for (const range of ranges) {
        for (let row = range.startRow; row <= range.endRow; row++) {
          for (let col = range.startCol; col <= range.endCol; col++) {
            const cell = topLeft(merges, { row, col });
            const key = `${cell.row}:${cell.col}`;
            if (written.has(key)) continue;
            written.add(key);
            const value =
              isFormula(text) && !sameCell(cell, at)
                ? translateFormula(text, cell.row - at.row, cell.col - at.col)
                : text;
            ops.push(...withTypedLink({ type: 'setCell', sheet, ...cell, input: value }));
          }
        }
        if (s.wrap) ops.push({ type: 'setFormat', sheet, range, format: { wrap: 'wrap' } });
      }
      editor.apply(ops, { typedEntry: true });
    };
    // A document's anchor named by names the workbook has no link for yet: resolved first, and
    // added with the formula as one change (LINK-SHEET-002); refused, the edit stays open.
    if (isFormula(text) && text.includes('#') && editor.workbook.unknownLinks(text).length) {
      const typed = text;
      const book = editor.workbookId ?? '';
      const files = workbook ? tabFiles(workbook) : [];
      void typedLinks(editor, typed, files, liveTabOf(book, sheet)?.id).then(
        proceed,
        (e: unknown) => {
          editor.setError({
            operation: 'setCell',
            message: e instanceof Error ? e.message : String(e),
          });
          if (editor.sheet === sheet) grid.go(at);
          store.set({ ...s, text: typed, caret: typed.length, placeCaret: true });
        },
      );
      return;
    }
    const sheetHasValidations =
      editor.sheets.find((info) => info.id === sheet)?.hasValidations ?? true;
    const rule =
      text.trim() && sheetHasValidations ? editor.workbook.dataValidation(sheet, at) : undefined;
    if (rule?.errorAlert !== undefined) {
      let result;
      try {
        result = editor.workbook.validateCellInput(sheet, at, text);
      } catch {
        // The editor reports a refused input through its normal operation path.
        proceed();
        return;
      }
      if (!result.valid && result.alert !== undefined) {
        const back = () => {
          if (editor.sheet === sheet) {
            if (fill) grid.reveal(at);
            else grid.go(at);
          }
        };
        setAlert({
          style: result.alert.style,
          title: result.alert.message?.title,
          text: result.alert.message?.text || ruleMessage(rule.criteria),
          proceed,
          retry: () => {
            back();
            store.set({ ...s, text, caret: text.length, placeCaret: true });
          },
          cancel: back,
        });
        return;
      }
    }
    proceed();
  }

  /** Back to the cell the edit went into, from another sheet or cell, then that way. */
  function goBack(s: EditSession, axis: Dimension, delta: number, selection?: Selection) {
    const at = cellOf(s);
    if (s.origin.sheet !== editor.sheet) {
      store.returnTo({ at, axis, delta, selection });
      editor.openSheet(s.origin.sheet);
    } else grid.go(delta === 0 ? at : grid.step(at, axis, delta, false));
  }

  /** Puts the reference of the range from `anchor` to `focus` in, in place of the one pointed. */
  function point(anchor: CellRef, focus: CellRef, kind: SelectionKind, mouse = false) {
    const s = store.get();
    if (s === undefined) return;
    const caret = caretNow(s);
    const start = s.pointing?.start ?? caret;
    const end = s.pointing?.end ?? caret;
    const area = {
      startRow: Math.min(anchor.row, focus.row),
      endRow: Math.max(anchor.row, focus.row),
      startCol: Math.min(anchor.col, focus.col),
      endCol: Math.max(anchor.col, focus.col),
    };
    const shown = editor.sheets.find((sheet) => sheet.id === editor.sheet)?.name ?? '';
    const prefix = s.origin.sheet === editor.sheet ? '' : sheetPrefix(shown);
    let ref = prefix + addressOf(area, kind);
    if (
      mouse &&
      kind === 'cell' &&
      sameCell(anchor, focus) &&
      s.origin.row === focus.row &&
      s.origin.sheet === editor.sheet
    ) {
      const table = tableAt(editor.workbook.tables(editor.sheet), focus.row, focus.col);
      if (table) {
        const column = focus.col - table.range.startCol;
        const range = columnData(table, column);
        const name = table.columns[column]?.name;
        if (range && name && focus.row >= range.startRow && focus.row <= range.endRow) {
          const escaped = escapeColumn(name);
          ref = `${table.name}[@${/^[\p{L}\p{N}_]+$/u.test(name) ? escaped : `[${escaped}]`}]`;
        }
      }
    }
    store.update({
      text: s.text.slice(0, start) + ref + s.text.slice(end),
      caret: start + ref.length,
      pointing: { start, end: start + ref.length, anchor, focus, kind },
      autoSum: undefined,
      placeCaret: true,
    });
  }

  function choose(suggestion: Suggestion) {
    const s = store.get();
    if (s === undefined) return;
    if (s.autoSum === true) {
      const text = `=${suggestion.name}${s.text.slice(4)}`;
      const delta = text.length - s.text.length;
      const reference = s.pointing;
      store.update({
        text,
        caret: s.caret + delta,
        placeCaret: true,
        autoSum: undefined,
        pointing:
          reference === undefined
            ? undefined
            : { ...reference, start: reference.start + delta, end: reference.end + delta },
      });
      return;
    }
    const offered = offeredAt(s.text, s.caret, refContext(editor));
    if (offered === undefined) return;
    const text = s.text.slice(0, offered.start) + suggestion.insert + s.text.slice(s.caret);
    store.update({ text, caret: offered.start + suggestion.insert.length, placeCaret: true });
  }

  /** The keys of an edit, before the grid's own. Says whether it took the key. */
  function onKey(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    const s = store.get();
    if (s === undefined) return false;
    const formula = isFormula(s.text);
    if (e.key === 'F2') {
      e.preventDefault();
      store.update({ mode: s.mode === 'edit' ? undefined : 'edit' });
      return true;
    }
    if (e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      const start = e.currentTarget.selectionStart;
      const end = e.currentTarget.selectionEnd;
      store.update({
        text: s.text.slice(0, start) + '\n' + s.text.slice(end),
        caret: start + 1,
        completion: undefined,
        pointing: undefined,
        autoSum: undefined,
        wrap: true,
        placeCaret: true,
      });
      return true;
    }
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      commit(true);
      if (!here) goBack(s, 'row', 0, s.selection);
      return true;
    }
    if (s.completion !== undefined && e.key === 'ArrowRight') {
      e.preventDefault();
      store.update({ caret: s.text.length, completion: undefined, placeCaret: true });
      return true;
    }
    const live = { ...s, caret: caretNow(s) };
    const offered = formula ? suggestionsAt(live) : undefined;
    if (offered !== undefined) {
      const index =
        choice.name === offered.name ? Math.min(choice.index, offered.list.length - 1) : 0;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = offered.list.length;
        setChoice({ name: offered.name, index: (index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
        return true;
      }
      const info = offered.list[index];
      // A name typed out in full (a defined name, a table) is left as it is: the key goes on.
      const typedOut =
        s.autoSum === true
          ? info?.name === 'SUM'
          : info?.insert === live.text.slice(offered.start, live.caret);
      if ((e.key === 'Tab' || e.key === 'Enter') && !e.shiftKey && !typedOut) {
        e.preventDefault();
        if (info !== undefined) choose(info);
        return true;
      }
    }
    if (formula && e.key === 'F4') {
      e.preventDefault();
      const cycled = cycleReference(s.text, live.caret);
      if (cycled !== undefined) {
        store.update({
          text: cycled.text,
          caret: cycled.end,
          placeCaret: true,
          pointing:
            s.pointing === undefined
              ? undefined
              : { ...s.pointing, start: cycled.start, end: cycled.end },
        });
      }
      return true;
    }
    if (formula && e.key === 'F1') {
      e.preventDefault();
      if (s.hiddenHelp !== undefined) store.update({ hiddenHelp: undefined });
      else store.toggleHelp();
      return true;
    }
    const move = MOVES[e.key];
    if (
      formula &&
      move !== undefined &&
      s.mode !== 'edit' &&
      !e.altKey &&
      (s.pointing !== undefined || canPointAt(s.text, live.caret))
    ) {
      e.preventDefault();
      const [axis, delta] = move;
      const from = s.pointing?.focus ?? active;
      const next = grid.step(from, axis, delta, e.ctrlKey || e.metaKey);
      point(e.shiftKey ? (s.pointing?.anchor ?? active) : next, next, 'cell');
      grid.reveal(next);
      return true;
    }
    if (!here && (e.key === 'Enter' || e.key === 'Tab')) {
      e.preventDefault();
      commit();
      goBack(s, e.key === 'Enter' ? 'row' : 'col', e.shiftKey ? -1 : 1);
      return true;
    }
    if (!here && e.key === 'Escape') {
      e.preventDefault();
      store.set(undefined);
      goBack(s, 'row', 0);
      return true;
    }
    return false;
  }

  function onChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const text = e.currentTarget.value;
    const caret = e.currentTarget.selectionStart ?? text.length;
    const previous = store.get();
    // An edit begun by typing is in the cell: one begun in the formula bar began on its press.
    if (previous === undefined) setEditing(text, 'cell');
    const change = e.nativeEvent as InputEvent;
    const autocomplete =
      change.inputType === 'insertText' &&
      !change.isComposing &&
      caret === text.length &&
      text.trim() !== '' &&
      !text.startsWith("'") &&
      !text.includes('\n') &&
      (previous?.place ?? 'cell') === 'cell' &&
      previous?.mode !== 'edit' &&
      !isFormula(text);
    const lower = text.toLowerCase();
    const candidates = new Map<string, string>();
    if (autocomplete) {
      let cached = columnSliceCache.current;
      const cellsVersion = editor.parts.cells;
      if (
        !cached ||
        cached.workbook !== editor.workbook ||
        cached.sheet !== editor.sheet ||
        cached.col !== active.col ||
        cached.row !== active.row ||
        cached.cellsVersion !== cellsVersion
      ) {
        // Bound autocomplete scan to ±500 rows around active.row so 100k-row sheets stay instant,
        // and cache the slice for the active edit session so typing N chars scans at most once.
        const scanStart = Math.max(0, active.row - 500);
        const scanEnd = active.row + 500;
        const entries: { lower: string; value: string }[] = [];
        for (const cell of (editor.view.data ?? indexCells(editor.view.cells)).columnCells(
          active.col,
          scanStart,
          scanEnd,
        )) {
          if (
            cell.col !== active.col ||
            cell.row === active.row ||
            cell.value.type !== 'text' ||
            isFormula(cell.input)
          )
            continue;
          const value = cell.value.value;
          entries.push({ lower: value.toLowerCase(), value });
        }
        cached = {
          workbook: editor.workbook,
          sheet: editor.sheet,
          col: active.col,
          row: active.row,
          cellsVersion,
          entries,
        };
        columnSliceCache.current = cached;
      }
      for (const entry of cached.entries) {
        if (entry.lower.startsWith(lower)) candidates.set(entry.lower, entry.value);
        if (candidates.size > 1) break;
      }
    }
    const match = candidates.size === 1 ? candidates.values().next().value : undefined;
    const completion = match !== undefined && match.length > text.length ? caret : undefined;
    store.update({
      text: completion === undefined ? text : (match ?? text),
      caret,
      pointing: undefined,
      autoSum: undefined,
      completion,
      placeCaret: completion !== undefined,
    });
  }

  function onSelect(e: SyntheticEvent<HTMLTextAreaElement>) {
    const s = store.get();
    const el = e.currentTarget;
    if (s === undefined || el.value !== s.text) return;
    const caret = el.selectionStart ?? s.text.length;
    if (s.completion === caret && el.selectionEnd === s.text.length) return;
    if (caret === s.caret && el.selectionEnd === caret) return;
    // Moving the caret ends pointing: the next click is no longer to replace that reference.
    const keep = s.pointing !== undefined && s.pointing.end === caret && el.selectionEnd === caret;
    store.update({
      caret,
      pointing: keep ? s.pointing : undefined,
      completion: undefined,
      autoSum: undefined,
    });
  }

  /** A press in the formula bar edits the cell there, with its input as it is. */
  function onBarPointerDown() {
    if (store.get() === undefined) setEditing(currentInput, 'bar', 'edit');
    else
      store.update({
        place: 'bar',
        mode: 'edit',
        pointing: undefined,
        completion: undefined,
        autoSum: undefined,
      });
  }

  /** A press on the cells while a reference can go at the caret points at them. */
  function pointerDown(e: PointerEvent<HTMLDivElement>): boolean {
    const s = store.get();
    if (s === undefined || !isFormula(s.text) || e.button !== 0 || !e.isPrimary) return false;
    if (s.pointing === undefined && !canPointAt(s.text, caretNow(s))) return false;
    const target = grid.hit(e.clientX, e.clientY);
    if (target === undefined) return false;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, kind: target.kind };
    const extend = e.shiftKey && s.pointing?.kind === target.kind;
    point(extend ? (s.pointing?.anchor ?? target.at) : target.at, target.at, target.kind, true);
    input.current?.focus({ preventScroll: true });
    return true;
  }

  function pointerMove(e: { pointerId: number; clientX: number; clientY: number }): boolean {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return false;
    const target = grid.hit(e.clientX, e.clientY);
    const p = store.get()?.pointing;
    if (target?.kind === d.kind && p !== undefined && !sameCell(p.focus, target.at)) {
      point(p.anchor, target.at, d.kind, true);
    }
    return true;
  }

  function pointerUp(e: { pointerId: number }): boolean {
    if (drag.current?.pointer !== e.pointerId) return false;
    drag.current = undefined;
    return true;
  }

  // What to show under the edit.
  let assist = null;
  if (session !== undefined && isFormula(session.text)) {
    const offered = suggestionsAt(session);
    const call = callAtCaret(session.text, session.caret);
    const info = call === undefined ? undefined : functionNamed(call.name);
    const index =
      offered !== undefined && choice.name === offered.name
        ? Math.min(choice.index, offered.list.length - 1)
        : 0;
    assist = (
      <FormulaAssist
        anchor={() =>
          session.place === 'cell' && here
            ? surfaceOf(editor).querySelector('.grid .active-cell')
            : input.current
        }
        typed={offered?.typed ?? ''}
        suggestions={offered?.list ?? []}
        chosen={index}
        autoSum={session.autoSum === true}
        onChoose={choose}
        help={
          info === undefined ||
          call === undefined ||
          call.name === session.hiddenHelp ||
          session.autoSum === true
            ? undefined
            : { info, argument: call.argument }
        }
        collapsed={store.helpCollapsed}
        onToggleHelp={() => store.toggleHelp()}
        onDismissHelp={() => store.update({ hiddenHelp: call?.name })}
      />
    );
  }

  return {
    editing,
    /** What the active cell shows as typed: only when the edit goes into it. */
    cellEditing: here ? editing : undefined,
    setEditing,
    commit,
    alert,
    setAlert,
    onKey,
    onChange,
    onSelect,
    onBarPointerDown,
    pointerDown,
    pointerMove,
    pointerUp,
    assist,
  };
}

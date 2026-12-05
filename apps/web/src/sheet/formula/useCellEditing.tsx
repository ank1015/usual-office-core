// Editing a cell, as the grid does it, with what Sheets adds for formulas: references coloured
// and outlined, suggestions of functions, tables and columns, the function's help, pointing at cells to put their
// references in (clicking, dragging, the arrow keys, on any sheet), and F4. The edit itself is
// kept in the editor's `EditStore`; the grid draws it and gives the keys and the pointer here
// first.

import type { CellRef, ValidationAlertStyle } from '@usual-office/core/sheets';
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
import type { Dimension, SelectionKind } from '../gridSelection.ts';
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
    }
  });

  useLayoutEffect(() => {
    const el = input.current;
    if (session?.placeCaret !== true || el === null) return;
    el.setSelectionRange(session.caret, session.caret);
    store.caretPlaced();
  });

  function caretNow(s: EditSession) {
    const el = input.current;
    return el !== null && el.value === s.text ? (el.selectionStart ?? s.text.length) : s.caret;
  }

  function setEditing(text: string | undefined, place: EditSession['place'] = 'cell') {
    if (text === undefined) return store.set(undefined);
    if (store.get() !== undefined)
      return store.update({ text, caret: text.length, pointing: undefined });
    store.set({
      text,
      origin: { sheet: editor.sheet, row: active.row, col: active.col },
      initial: currentInput,
      caret: text.length,
      place,
    });
  }

  /**
   * A data validation alert, shown when what was typed fails the cell's rule, as Excel's: Stop
   * offers Retry (back to the edit) and Cancel; Warning, keeping it (Yes), editing it (No) or
   * Cancel; Information, keeping it (OK) or Cancel.
   */
  const [alert, setAlert] = useState<ValidationAlertState>();

  /** Puts what is typed into the cell where the edit began. */
  function commit() {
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
    if (text === s.initial) return;
    const sheet = s.origin.sheet,
      at = cellOf(s);
    const proceed = () =>
      editor.apply(withTypedLink({ type: 'setCell', sheet, ...at, input: text }), {
        typedEntry: true,
      });
    if (text.trim() && editor.workbook.dataValidation(sheet, at)?.errorAlert !== undefined) {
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
          if (editor.sheet === sheet) grid.go(at);
        };
        setAlert({
          style: result.alert.style,
          title: result.alert.message?.title,
          text: result.alert.message?.text,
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
  function goBack(s: EditSession, axis: Dimension, delta: number) {
    const at = cellOf(s);
    if (s.origin.sheet !== editor.sheet) {
      store.returnTo({ at, axis, delta });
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
      store.toggleHelp();
      return true;
    }
    const move = MOVES[e.key];
    if (
      formula &&
      move !== undefined &&
      s.place === 'cell' &&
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
    // An edit begun by typing is in the cell: one begun in the formula bar began on its press.
    if (store.get() === undefined) setEditing(text, 'cell');
    store.update({ text, caret, pointing: undefined, autoSum: undefined });
  }

  function onSelect(e: SyntheticEvent<HTMLTextAreaElement>) {
    const s = store.get();
    const el = e.currentTarget;
    if (s === undefined || el.value !== s.text) return;
    const caret = el.selectionStart ?? s.text.length;
    if (caret === s.caret && el.selectionEnd === caret) return;
    // Moving the caret ends pointing: the next click is no longer to replace that reference.
    const keep = s.pointing !== undefined && s.pointing.end === caret && el.selectionEnd === caret;
    store.update({ caret, pointing: keep ? s.pointing : undefined, autoSum: undefined });
  }

  /** A press in the formula bar edits the cell there, with its input as it is. */
  function onBarPointerDown() {
    if (store.get() === undefined) setEditing(currentInput, 'bar');
    else store.update({ place: 'bar', pointing: undefined, autoSum: undefined });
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
            ? document.querySelector('.grid .active-cell')
            : input.current
        }
        typed={offered?.typed ?? ''}
        suggestions={offered?.list ?? []}
        chosen={index}
        autoSum={session.autoSum === true}
        onChoose={choose}
        help={
          info === undefined || call === undefined || session.autoSum === true
            ? undefined
            : { info, argument: call.argument }
        }
        collapsed={store.helpCollapsed}
        onToggleHelp={() => store.toggleHelp()}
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

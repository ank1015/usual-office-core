// Notes, Excel's older yellow notes beside a cell (separate from comment threads): read from the
// workbook, and what Review › Notes and the grid's menu do with them. Which notes are shown
// (Show/Hide Note, Show All Notes, Previous/Next Note) and the one being written are this
// person's view, not the file's: kept outside React, as the comment request is, so that the
// ribbon, the grid's menu and the search can ask, and `NoteBoxes` shows them.

import type { CellNote, CellRef, Op, Sheets } from '@usual-office/core/sheets';

import { currentAuthor } from '../../editor/comments/author.ts';
import { openThreadAt } from '../comments/threads.ts';
import type { Editor } from '../editor.tsx';
import { contains, type Selection } from '../gridSelection.ts';
import { type InScope, perEditor, Store, useSheetScope, useStore } from '../scope.ts';

const EMPTY_NOTES: CellNote[] = [];
// The notes of the open sheet, read once per change. Kept by workbook: what it holds, whichever
// editor shows it.
const cache = new WeakMap<Sheets, { sheet: string; version: number; notes: CellNote[] }>();

/** The open sheet's notes, in reading order (row by row). */
export function notesOf(
  editor: Pick<Editor, 'workbook' | 'sheet' | 'version'> & { parts?: Editor['parts'] },
): CellNote[] {
  const { workbook, sheet, version, parts } = editor;
  const v = parts?.notes ?? version;
  let cached = cache.get(workbook);
  if (cached === undefined || cached.sheet !== sheet || cached.version !== v) {
    const read = workbook.notes(sheet);
    cached = { sheet, version: v, notes: read.length === 0 ? EMPTY_NOTES : read };
    cache.set(workbook, cached);
  }
  return cached.notes;
}

export function noteAt(notes: CellNote[], row: number, col: number) {
  return notes.find((n) => n.row === row && n.col === col);
}

/** The notes in the selection's ranges. */
export function selectedNotes(editor: Editor): CellNote[] {
  return notesOf(editor).filter((n) => editor.ranges.some((r) => contains(r, n.row, n.col)));
}

/** A note's place, as kept in the sets below. */
export const noteKey = (sheet: string, row: number, col: number) => `${sheet}!${row}:${col}`;

export type NotePlace = { sheet: string; row: number; col: number };

type State = {
  /** Per-note visibility exceptions to Show All Notes, by `noteKey`. */
  toggled: ReadonlySet<string>;
  /** Show All Notes. */
  all: boolean;
  /** The note being written; `n` counts requests, so that asking again gives it the keyboard. */
  editing: (NotePlace & { n: number }) | undefined;
  /**
   * Shown by Previous or Next Note, while its cell stays the active one; `from` is the selection
   * it was asked on, which holds until the note's cell is selected.
   */
  peek: (NotePlace & { from: Selection }) | undefined;
};

// Each editor's own (`scope.ts`).
const notesOfEditor = perEditor(() => ({
  store: new Store<State>({ toggled: new Set(), all: false, editing: undefined, peek: undefined }),
  requests: 0,
}));

function stateOf(at: InScope): State {
  return notesOfEditor(at).store.get();
}

function set(at: InScope, next: Partial<State>) {
  const { store } = notesOfEditor(at);
  store.set({ ...store.get(), ...next });
}

export function useNotes(): State {
  return useStore(notesOfEditor(useSheetScope()).store);
}

/** Opens the active cell's note to write in: a new one, or the one it has (New/Edit Note). */
export function editNote(editor: Editor) {
  const { row, col } = editor.selection.active;
  const notes = notesOfEditor(editor);
  set(editor, { editing: { sheet: editor.sheet, row, col, n: ++notes.requests } });
}

export function closeNoteEdit(at: InScope) {
  if (stateOf(at).editing !== undefined) set(at, { editing: undefined });
}

export function clearPeek(at: InScope) {
  if (stateOf(at).peek !== undefined) set(at, { peek: undefined });
}

/** Saves what was written in a note: an empty note is no note. Gives whether it was applied. */
export function saveNote(editor: Editor, at: NotePlace, text: string): boolean {
  const notes = editor.workbook.notes(at.sheet);
  const was = noteAt(notes, at.row, at.col)?.text;
  const next = text.trim() === '' ? null : text;
  if ((was ?? null) === next) return true;
  return editor.apply({ type: 'setNote', sheet: at.sheet, row: at.row, col: at.col, text: next });
}

/** Delete Note: the notes in the selection. */
export function deleteNotes(editor: Editor) {
  const ops: Op[] = selectedNotes(editor).map((n) => ({
    type: 'setNote',
    sheet: editor.sheet,
    row: n.row,
    col: n.col,
    text: null,
  }));
  editor.apply(ops);
  editor.focusGrid();
}

/** Previous or Next Note: selects the note before or after the active cell, round the sheet, and shows it. */
export function stepNote(editor: Editor, delta: 1 | -1) {
  const notes = notesOf(editor);
  const { row, col } = editor.selection.active;
  const after = (n: CellRef) => n.row > row || (n.row === row && n.col > col);
  const before = (n: CellRef) => n.row < row || (n.row === row && n.col < col);
  const next =
    delta > 0 ? (notes.find(after) ?? notes[0]) : (notes.findLast(before) ?? notes.at(-1));
  editor.focusGrid();
  if (next === undefined) return;
  set(editor, {
    peek: { sheet: editor.sheet, row: next.row, col: next.col, from: editor.selection },
  });
  editor.goToCell.current?.({ row: next.row, col: next.col });
}

/** Show/Hide Note: keeps the active cell's note shown, or stops. */
export function toggleNote(editor: Editor) {
  const { row, col } = editor.selection.active;
  const key = noteKey(editor.sheet, row, col);
  const toggled = new Set(stateOf(editor).toggled);
  if (toggled.has(key)) toggled.delete(key);
  else toggled.add(key);
  set(editor, { toggled, peek: undefined });
  editor.focusGrid();
}

/** Show All Notes: shows every note; again, hides every one, those kept shown too (as Excel). */
export function toggleAllNotes(editor: Editor) {
  set(editor, { all: !stateOf(editor).all, toggled: new Set(), peek: undefined });
  editor.focusGrid();
}

/**
 * Convert Note to Comment (the selection's notes) and Convert All Notes (every sheet's): each
 * note becomes a comment thread of its text, by the person converting, and goes; a cell that
 * has an open thread gets the note as a reply to it. All as one change.
 */
export function convertNotes(editor: Editor, which: 'selection' | 'all') {
  const sheets =
    which === 'selection'
      ? [{ sheet: editor.sheet, notes: selectedNotes(editor) }]
      : editor.sheets.map((s) => ({ sheet: s.id, notes: editor.workbook.notes(s.id) }));
  const author = currentAuthor();
  const at = Date.now();
  const ops: Op[] = [];
  for (const { sheet, notes } of sheets) {
    if (notes.length === 0) continue;
    const threads = editor.workbook.comments(sheet);
    for (const note of notes) {
      const thread = openThreadAt(threads, note.row, note.col);
      const id = crypto.randomUUID();
      ops.push(
        thread === undefined
          ? {
              type: 'addComment',
              sheet,
              row: note.row,
              col: note.col,
              id,
              author,
              text: note.text,
              at,
            }
          : { type: 'replyComment', thread: thread.id, id, author, text: note.text, at },
        { type: 'setNote', sheet, row: note.row, col: note.col, text: null },
      );
    }
  }
  editor.apply(ops);
  editor.focusGrid();
}

/** Whether any sheet of the workbook has a note: Convert All Notes has something to do. */
export function workbookHasNotes(editor: Editor) {
  return editor.sheets.some((s) =>
    s.id === editor.sheet ? notesOf(editor).length > 0 : editor.workbook.notes(s.id).length > 0,
  );
}

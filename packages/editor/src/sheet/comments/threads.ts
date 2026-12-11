// Comment threads, read from the workbook, and the request to write one (Insert comment, its
// shortcut, the grid menu's Comment). The request is kept outside React because shortcuts are
// given only the editor; `CommentCard` shows it.

import type { CommentThread, Sheets } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import type { Selection } from '../gridSelection.ts';
import type { Shortcut } from '../shortcuts.ts';
import { MOD } from '../toolbar/tools.tsx';
import { type InScope, instanceIn, perEditor, Store, useSheetScope, useStore } from '../scope.ts';
import { isBuiltIn } from '../../extensions/registry.ts';

const EMPTY_THREADS: CommentThread[] = [];
// The threads of the open sheet, read once per change for every pane that draws them. Kept by
// workbook: what it holds, whichever editor shows it.
const cache = new WeakMap<Sheets, { sheet: string; version: number; threads: CommentThread[] }>();

export function threadsOf(
  editor: Pick<Editor, 'workbook' | 'sheet' | 'version'> & { parts?: Editor['parts'] },
): CommentThread[] {
  const { workbook, sheet, version, parts } = editor;
  const v = parts?.comments ?? version;
  let cached = cache.get(workbook);
  if (cached === undefined || cached.sheet !== sheet || cached.version !== v) {
    const read = workbook.comments(sheet);
    cached = { sheet, version: v, threads: read.length === 0 ? EMPTY_THREADS : read };
    cache.set(workbook, cached);
  }
  return cached.threads;
}

/** A cell's first open thread in reading order. */
export function openThreadAt(threads: CommentThread[], row: number, col: number) {
  return threads.find((t) => !t.resolved && t.row === row && t.col === col);
}

/** Prefer the open thread for a cell's preview, otherwise show a resolved one. */
export function threadAt(threads: CommentThread[], row: number, col: number) {
  return openThreadAt(threads, row, col) ?? threads.find((t) => t.row === row && t.col === col);
}

/**
 * Where a comment was asked for: the active cell of `selection`, which it holds for. `n` counts
 * requests: asking again gives the card the keyboard again.
 */
export type CommentRequest = { selection: Selection; row: number; col: number; n: number };

// Each editor's own (`scope.ts`).
const requestsOf = perEditor(() => ({
  store: new Store<CommentRequest | undefined>(undefined),
  count: 0,
}));

/** Opens the comment card on the active cell: a new thread, or a reply to its open one. */
export function insertComment(editor: Editor) {
  if (!isBuiltIn(instanceIn(editor), 'usual-office.comments')) return;
  const { selection } = editor;
  const requests = requestsOf(editor);
  requests.store.set({ selection, ...selection.active, n: ++requests.count });
}

export function closeCommentRequest(at: InScope) {
  requestsOf(at).store.set(undefined);
}

export function useCommentRequest() {
  return useStore(requestsOf(useSheetScope()).store);
}

/** The shortcut's keys, as menus show them. */
export const COMMENT_KEYS = `${MOD}${MOD === '⌘' ? '⌥' : 'Alt+'}M`;

export const commentShortcuts: Shortcut[] = [
  // ⌥M types µ on a Mac.
  {
    command: 'insert.new-comment',
    label: 'New Comment',
    keys: ['mod+alt+m', 'mod+alt+µ'],
    run: insertComment,
  },
];

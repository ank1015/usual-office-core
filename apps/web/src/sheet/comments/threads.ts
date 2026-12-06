// Comment threads, read from the workbook, and the request to write one (Insert comment, its
// shortcut, the grid menu's Comment). The request is kept outside React because shortcuts are
// given only the editor; `CommentCard` shows it.

import type { CommentThread, Workbook } from '@usual-office/core/sheets';
import { useSyncExternalStore } from 'react';

import type { Editor } from '../editor.tsx';
import type { Selection } from '../gridSelection.ts';
import type { Shortcut } from '../shortcuts.ts';
import { MOD } from '../toolbar/tools.tsx';

const EMPTY_THREADS: CommentThread[] = [];
// The threads of the open sheet, read once per change for every pane that draws them.
let cached:
  { workbook: Workbook; sheet: string; version: number; threads: CommentThread[] } | undefined;

export function threadsOf(
  editor: Pick<Editor, 'workbook' | 'sheet' | 'version'> & { parts?: Editor['parts'] },
): CommentThread[] {
  const { workbook, sheet, version, parts } = editor;
  const v = parts?.comments ?? version;
  if (
    cached === undefined ||
    cached.workbook !== workbook ||
    cached.sheet !== sheet ||
    cached.version !== v
  ) {
    const read = workbook.comments(sheet);
    cached = { workbook, sheet, version: v, threads: read.length === 0 ? EMPTY_THREADS : read };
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

let request: CommentRequest | undefined;
let requests = 0;
const listeners = new Set<() => void>();

function set(next: CommentRequest | undefined) {
  request = next;
  for (const listener of listeners) listener();
}

/** Opens the comment card on the active cell: a new thread, or a reply to its open one. */
export function insertComment(editor: Editor) {
  const { selection } = editor;
  set({ selection, ...selection.active, n: ++requests });
}

export function closeCommentRequest() {
  if (request !== undefined) set(undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCommentRequest() {
  return useSyncExternalStore(subscribe, () => request);
}

/** The shortcut's keys, as menus show them. */
export const COMMENT_KEYS = `${MOD}${MOD === '⌘' ? '⌥' : 'Alt+'}M`;

export const commentShortcuts: Shortcut[] = [
  // ⌥M types µ on a Mac.
  { keys: ['mod+alt+m', 'mod+alt+µ'], run: insertComment },
];

// Review › Comment's Previous, Next and Delete Comment: the open sheet's threads in reading order
// (row by row), as the Comments pane lists them too.

import type { CommentThread, Op } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { contains } from '../gridSelection.ts';
import { threadsOf } from './threads.ts';

/** The Comments pane's ID (`openPane`). */
export const COMMENTS_PANE = 'comments';

const byPlace = (a: CommentThread, b: CommentThread) => a.row - b.row || a.col - b.col;

/** The open sheet's open threads, by their cells' places: row by row. */
export function threadsInOrder(editor: Editor): CommentThread[] {
  return threadsOf(editor)
    .filter((t) => !t.resolved)
    .toSorted(byPlace);
}

/** The open threads in the selection. */
export function selectedThreads(editor: Editor): CommentThread[] {
  return threadsInOrder(editor).filter((t) => editor.ranges.some((r) => contains(r, t.row, t.col)));
}

/** Selects the cell of the thread before or after the active cell, round the sheet. */
export function stepComment(editor: Editor, delta: 1 | -1) {
  const threads = threadsInOrder(editor);
  const { row, col } = editor.selection.active;
  const next =
    delta > 0
      ? (threads.find((t) => t.row > row || (t.row === row && t.col > col)) ?? threads[0])
      : (threads.findLast((t) => t.row < row || (t.row === row && t.col < col)) ?? threads.at(-1));
  editor.focusGrid();
  if (next !== undefined) editor.goToCell.current?.({ row: next.row, col: next.col });
}

/** Delete Comment: the selection's threads, each whole. */
export function deleteComments(editor: Editor) {
  const ops: Op[] = selectedThreads(editor).map((t) => ({ type: 'deleteComment', id: t.id }));
  editor.apply(ops);
  editor.focusGrid();
}

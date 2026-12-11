import type { DocRange } from '@usual-office/core/docs';
import { currentDocState, type DocState } from '../docState.ts';
import { commentRange } from './ranges.ts';
import { isBuiltIn } from '../../extensions/registry.ts';

/** Every mode a document is in. A person who may edit chooses among Editing, Reviewing and
 * Viewing; Commenting is for a host that lets people comment and change nothing else
 * (`modesFor`). */
export const modes = ['Editing', 'Reviewing', 'Commenting', 'Viewing'] as const;

/** Whether the text is read-only: Viewing, and Commenting, where only comments change. */
export const textLocked = (mode: (typeof modes)[number]) =>
  mode === 'Viewing' || mode === 'Commenting';

/** The operations of comments (DOCS-COMMENT-001), which Commenting allows and no other. */
const COMMENT_OPS: ReadonlySet<string> = new Set([
  'addComment',
  'replyComment',
  'editComment',
  'deleteComment',
  'resolveThread',
  'setCommentRange',
  'restoreComments',
  'restoreThread',
]);

/** Whether every operation is a comment's. */
export const onlyComments = (ops: readonly { type: string }[]) =>
  ops.every((op) => COMMENT_OPS.has(op.type));
export const markups = ['All Markup', 'Simple Markup', 'No Markup', 'Original'] as const;

export const markupFilters = ['Insertions and Deletions', 'Formatting', 'Comments'] as const;

export function toggleTracking(docState: DocState = currentDocState()) {
  docState.set({
    mode: docState.view().mode === 'Reviewing' ? 'Editing' : 'Reviewing',
    pending: undefined,
    draft: undefined,
  });
}

export function newComment(docState: DocState = currentDocState()) {
  if (docState.editor && !isBuiltIn(docState.editor, 'usual-office.comments')) return;
  const view = docState.view();
  const selection = view.finder?.selection();
  if (!selection || !view.index || view.mode === 'Viewing') return;
  const range = commentRange(view.index, selection);
  view.finder?.select({ anchor: range.from, focus: range.to });
  docState.set({ draft: range, activeThread: undefined });
}

export function selectRange(range: DocRange, docState: DocState = currentDocState()) {
  docState.view().finder?.select({ anchor: range.from, focus: range.to });
}

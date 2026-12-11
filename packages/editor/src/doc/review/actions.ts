import type { DocRange } from '@usual-office/core/docs';
import { currentDocState, type DocState } from '../docState.ts';
import { commentRange } from './ranges.ts';
import { isBuiltIn } from '../../extensions/registry.ts';

export const modes = ['Editing', 'Reviewing', 'Viewing'] as const;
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

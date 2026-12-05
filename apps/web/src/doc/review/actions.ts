import type { DocRange } from '@usual-office/core';
import { docView, setDocView } from '../docState.ts';
import { commentRange } from './ranges.ts';

export const modes = ['Editing', 'Reviewing', 'Viewing'] as const;
export const markups = ['All Markup', 'Simple Markup', 'No Markup', 'Original'] as const;

export const markupFilters = ['Insertions and Deletions', 'Formatting', 'Comments'] as const;

export function toggleTracking() {
  setDocView({
    mode: docView().mode === 'Reviewing' ? 'Editing' : 'Reviewing',
    pending: undefined,
    draft: undefined,
  });
}

export function newComment() {
  const view = docView();
  const selection = view.finder?.selection();
  if (!selection || !view.index || view.mode === 'Viewing') return;
  const range = commentRange(view.index, selection);
  view.finder?.select({ anchor: range.from, focus: range.to });
  setDocView({ draft: range, activeThread: undefined });
}

export function selectRange(range: DocRange) {
  docView().finder?.select({ anchor: range.from, focus: range.to });
}

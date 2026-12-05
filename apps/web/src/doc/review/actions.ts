import type { DocRange } from '@usual-office/core';
import { docView, setDocView } from '../docState.ts';
import { commentRange } from './ranges.ts';

export const modes = ['Editing', 'Suggesting', 'Viewing'] as const;
export const markups = ['All Markup', 'Simple Markup', 'No Markup'] as const;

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

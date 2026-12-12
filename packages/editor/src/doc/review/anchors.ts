import type { DocRange, Op, Document as LocalDocument } from '@usual-office/core/docs';
import { collapsed, type DocSelection } from '../model.ts';

/** A draft has no thread yet. Transform its proposed anchor on the common base,
 * using the same boundary biases as the engine uses for a posted comment. */
export function rangeAfter(book: LocalDocument, range: DocRange, past: Op[]): DocRange {
  return book.rangeAfter(range, past);
}

/** Review decisions may remove several disjoint spans or join breaks in different
 * parts. Move the caret through the engine's decision before applying it. */
export function selectionAfterReview(book: LocalDocument, selection: DocSelection, past: Op[]) {
  const point = (p: DocSelection['focus']) => rangeAfter(book, { from: p, to: p }, past).from;
  const anchor = point(selection.anchor);
  return { ...selection, anchor, focus: collapsed(selection) ? anchor : point(selection.focus) };
}

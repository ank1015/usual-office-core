import type { DocRange, Op, Workbook } from '@usual-office/core';
import { collapsed, type DocSelection } from '../model.ts';

/** A draft has no thread yet. Transform its proposed anchor on the common base,
 * using the same boundary biases as the engine uses for a posted comment. */
export function rangeAfter(book: Workbook, sheet: string, range: DocRange, past: Op[]): DocRange {
  const anchor: Op = { type: 'setCommentRange', sheet, thread: '', ...range };
  const [moved] = book.transformSequences([anchor], past);
  const op = moved.find((o) => o.type === 'setCommentRange');
  return op ? { from: op.from, to: op.to, ...(op.deleted && { deleted: true }) } : range;
}

/** Review decisions may remove several disjoint spans or join breaks in different
 * parts. Move the caret through the engine's decision before applying it. */
export function selectionAfterReview(
  book: Workbook,
  sheet: string,
  selection: DocSelection,
  past: Op[],
) {
  const point = (p: DocSelection['focus']) =>
    rangeAfter(book, sheet, { from: p, to: p }, past).from;
  const anchor = point(selection.anchor);
  return { ...selection, anchor, focus: collapsed(selection) ? anchor : point(selection.focus) };
}

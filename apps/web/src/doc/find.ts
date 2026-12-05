// Finding text in a document and replacing it (DOCS-FIND): where the text is, paragraph by
// paragraph, by the rules scripts find it by (`findIn` in packages/sdk/src/docs.ts, so that a
// person and an agent find the same): the text as typed, any case unless Match case, and with
// Whole words only, not where a letter, digit or `_` is just before or after it. Pure: the
// document in, places and operations out.

import type { Op } from '@usual-office/core';

import { cleanText } from './clipboard.ts';
import {
  type DocIndex,
  type DocSelection,
  marksAt,
  type Place,
  samePlace,
  textOf,
} from './model.ts';

export type FindOptions = { matchCase: boolean; wholeWord: boolean };

/** Where a match is: in one paragraph, from one offset to another (UTF-16). */
export type Found = { paragraph: string; from: number; to: number };

const WORD = String.raw`[\p{L}\p{N}_]`;

/** Every match of `query` in the document, in its order. */
export function findAll(index: DocIndex, query: string, options: FindOptions): Found[] {
  if (query === '') return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    options.wholeWord ? `(?<!${WORD})${literal}(?!${WORD})` : literal,
    options.matchCase ? 'gu' : 'giu',
  );
  const found: Found[] = [];
  for (const paragraph of index.paragraphs) {
    const body = textOf(paragraph);
    for (const m of body.matchAll(pattern)) {
      const from = m.index;
      const to = from + m[0].length;
      found.push({ paragraph: paragraph.id, from, to });
    }
  }
  return found;
}

export const selectionOf = (found: Found): DocSelection => ({
  anchor: { paragraph: found.paragraph, at: found.from },
  focus: { paragraph: found.paragraph, at: found.to },
});

/** The match the selection is, or -1. */
export function matchAt(index: DocIndex, matches: readonly Found[], selection: DocSelection) {
  const { start, end } = index.ordered(selection);
  return matches.findIndex(
    (m) =>
      samePlace(start, { paragraph: m.paragraph, at: m.from }) &&
      samePlace(end, { paragraph: m.paragraph, at: m.to }),
  );
}

/**
 * The match next after `from` (`direction` 1) or before it (-1), round past the document's end
 * to its start and back; with `inclusive`, one that starts at `from` too. -1 when none.
 */
export function stepMatch(
  index: DocIndex,
  matches: readonly Found[],
  from: Place,
  direction: 1 | -1,
  inclusive = false,
): number {
  if (matches.length === 0) return -1;
  const order = (m: Found) => index.compare({ paragraph: m.paragraph, at: m.from }, from);
  if (direction === 1) {
    const next = matches.findIndex((m) => (inclusive ? order(m) >= 0 : order(m) > 0));
    return next === -1 ? 0 : next;
  }
  const before = matches.findLastIndex((m) => order(m) < 0);
  return before === -1 ? matches.length - 1 : before;
}

/** A match in its paragraph's words, for the list of results: what is before, it, what after. */
export function contextOf(index: DocIndex, found: Found, around = 24) {
  const paragraph = index.paragraph(found.paragraph);
  const body = paragraph === undefined ? '' : textOf(paragraph);
  let start = Math.max(0, found.from - around);
  let end = Math.min(body.length, found.to + around * 2);
  // Cut at spaces, not in a word.
  if (start > 0) {
    const space = body.indexOf(' ', start);
    if (space !== -1 && space < found.from) start = space + 1;
  }
  if (end < body.length) {
    const space = body.lastIndexOf(' ', end);
    if (space > found.to) end = space;
  }
  return {
    before: (start > 0 ? '…' : '') + body.slice(start, found.from),
    match: body.slice(found.from, found.to),
    after: body.slice(found.to, end) + (end < body.length ? '…' : ''),
  };
}

/**
 * The operations that put `text` where each match is, each with the marks of the text it
 * replaces (its first character's), as scripts' `replace` does. In each paragraph the last
 * match first, so that each one's offsets are still where it was.
 */
export function replaceOps(
  sheet: string,
  index: DocIndex,
  matches: readonly Found[],
  text: string,
) {
  const clean = cleanText(text);
  const ops: Op[] = [];
  const ordered = matches.toSorted((a, b) =>
    a.paragraph === b.paragraph
      ? b.from - a.from
      : index.indexOf(a.paragraph) - index.indexOf(b.paragraph),
  );
  for (const { paragraph: id, from, to } of ordered) {
    const paragraph = index.paragraph(id);
    if (paragraph === undefined) continue;
    const marks = marksAt(paragraph, from + 1);
    if (to > from) ops.push({ type: 'deleteText', sheet, paragraph: id, from, to });
    if (clean !== '')
      ops.push({ type: 'insertText', sheet, paragraph: id, at: from, text: clean, marks });
  }
  return ops;
}

/** How many there are, as the Find pane says it (DOCS-FIND-002). */
export function resultsText(current: number, total: number): string {
  if (total === 0) return 'No results';
  const results = total === 1 ? 'result' : 'results';
  return current < 0 ? `${total} ${results}` : `${current + 1} of ${total} ${results}`;
}

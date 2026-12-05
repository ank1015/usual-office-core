import type { CommentThread, DocRange, Suggestion } from '@usual-office/core';
import {
  collapsed,
  type DocIndex,
  type DocSelection,
  type Place,
  samePlace,
  textOf,
} from '../model.ts';

export type DocThread = CommentThread & DocRange;
export type Revision = Suggestion &
  DocRange & {
    pieces: (DocRange & { kind: 'Inserted' | 'Deleted'; text: string })[];
  };

export function commentRange(index: DocIndex, at: DocSelection): DocRange {
  const { start: from, end: to } = index.ordered(at);
  if (collapsed(at)) {
    const paragraph = index.paragraph(from.paragraph);
    for (const word of (paragraph ? textOf(paragraph) : '').matchAll(/[\p{L}\p{N}\p{M}_]+/gu)) {
      const end = word.index + word[0].length;
      if (word.index <= from.at && from.at <= end)
        return { from: { ...from, at: word.index }, to: { ...from, at: end } };
    }
  }
  return { from, to };
}

export function docThreads(threads: CommentThread[], index: DocIndex) {
  return threads
    .filter((t): t is DocThread => !!t.from && !!t.to && !t.resolved)
    .toSorted((a, b) => index.compare(a.from, b.from));
}

export function revisions(index: DocIndex): Revision[] {
  const changes = new Map<string, Revision>();
  function add(
    mark: Suggestion | undefined,
    kind: 'Inserted' | 'Deleted',
    from: Place,
    to: Place,
    text: string,
  ) {
    if (!mark) return;
    const change = changes.get(mark.id) ?? { ...mark, from, to, pieces: [] };
    const last = change.pieces.at(-1);
    if (last && last.kind === kind && samePlace(last.to, from)) {
      last.text += text;
      last.to = to;
    } else change.pieces.push({ from, to, kind, text });
    change.to = to;
    changes.set(mark.id, change);
  }
  for (const p of index.paragraphs) {
    let at = 0;
    const place = (offset: number) => ({ paragraph: p.id, at: offset });
    add(p.inserted, 'Inserted', place(0), place(0), '¶');
    for (const run of p.runs ?? []) {
      const end = at + run.text.length;
      add(run.deleted, 'Deleted', place(at), place(end), run.text);
      add(run.inserted, 'Inserted', place(at), place(end), run.text);
      at = end;
    }
    add(p.joined, 'Deleted', place(at), place(at), '¶');
  }
  return [...changes.values()];
}

export function selectedRange<T extends DocRange>(
  index: DocIndex,
  ranges: T[],
  selection?: DocSelection,
) {
  if (!selection) return;
  const { start, end } = index.ordered(selection);
  return (
    ranges.find((r) => samePlace(start, r.from) && samePlace(end, r.to)) ??
    ranges.find((r) => index.compare(r.from, start) <= 0 && index.compare(start, r.to) < 0) ??
    ranges.find((r) => samePlace(start, r.to))
  );
}

export function adjacent<T extends DocRange>(
  index: DocIndex,
  ranges: T[],
  at: DocSelection | undefined,
  direction: 1 | -1,
  current: T | undefined,
) {
  if (current) return ranges[(ranges.indexOf(current) + direction + ranges.length) % ranges.length];
  if (!at) return ranges[0];
  const compare = (r: T) => index.compare(r.from, at.focus);
  return direction === 1
    ? (ranges.find((r) => compare(r) >= 0) ?? ranges[0])
    : (ranges.findLast((r) => compare(r) <= 0) ?? ranges.at(-1));
}

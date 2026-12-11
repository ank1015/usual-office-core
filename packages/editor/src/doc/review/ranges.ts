import type {
  CommentThread,
  DocRange,
  DocTable,
  FormatRevision,
  Suggestion,
} from '@usual-office/core/docs';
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
    pieces: (DocRange & { kind: 'Inserted' | 'Deleted' | 'Formatted' | 'Table'; text: string })[];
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
    .filter((t): t is DocThread => !!t.from && !!t.to)
    .toSorted((a, b) => index.compare(a.from, b.from));
}

/** A removed band is anchored to its surviving neighbour at the same grid position. */
function tableAnchor(live: DocTable, before: DocTable | undefined, after: DocTable) {
  let row = 0,
    column = 0;
  if (before) {
    row = after.rows.findIndex((r, i) => {
      const old = before.rows[i];
      return (
        old?.id !== r.id ||
        old.cells.length !== r.cells.length ||
        r.cells.some((c, n) => {
          const prev = old.cells[n];
          return c.id !== prev?.id || c.span !== prev.span || c.rowSpan !== prev.rowSpan;
        })
      );
    });
    if (row < 0) row = before.rows.length !== after.rows.length ? after.rows.length - 1 : 0;
    const old = before.rows[row],
      next = after.rows[row];
    if (old && next && old.id === next.id) {
      const changed = next.cells.findIndex((c, n) => {
        const prev = old.cells[n];
        return prev?.id !== c.id || prev.span !== c.span || prev.rowSpan !== c.rowSpan;
      });
      column = changed >= 0 ? changed : Math.max(0, next.cells.length - 1);
    }
  }
  const found = after.rows[row]?.cells[column];
  const liveRow =
    live.rows.find((r) => r.id === after.rows[row]?.id) ??
    live.rows[Math.min(row, live.rows.length - 1)];
  return (
    (
      liveRow?.cells.find((c) => c.id === found?.id) ??
      liveRow?.cells[Math.min(column, liveRow.cells.length - 1)]
    )?.paragraphs[0] ?? live.rows[0]?.cells[0]?.paragraphs[0]
  );
}

// Shared by every editor on the page: kept by index, which is content.
const revisionCache = new WeakMap<DocIndex, Revision[]>();
export function revisions(index: DocIndex): Revision[] {
  const cached = revisionCache.get(index);
  if (cached) return cached;
  const changes = new Map<string, Revision>();
  function add(
    mark: Suggestion | undefined,
    kind: 'Inserted' | 'Deleted' | 'Formatted' | 'Table',
    from: Place,
    to: Place,
    text: string,
  ) {
    if (!mark) return;
    const change = changes.get(mark.id) ?? { ...mark, from, to, pieces: [] };
    const last = change.pieces.at(-1);
    if (
      last &&
      last.kind === kind &&
      samePlace(last.to, from) &&
      (kind !== 'Formatted' || text === last.text)
    ) {
      if (kind !== 'Formatted') last.text += text;
      last.to = to;
    } else change.pieces.push({ from, to, kind, text });
    change.to = to;
    changes.set(mark.id, change);
  }
  function format(revision: FormatRevision, from: Place, to: Place) {
    const [property, value] = Object.entries(revision.after)[0] ?? [];
    if (!property) return;
    const name =
      property[0]?.toUpperCase() +
      property.slice(1).replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase());
    const label =
      value === true
        ? name
        : value === false || value == null
          ? name + ' off'
          : typeof value === 'object' && 'kind' in value
            ? value.kind === 'bullet'
              ? 'Bullets'
              : 'Numbering'
            : typeof value === 'object'
              ? name
              : name + ': ' + String(value);
    add(revision.mark, 'Formatted', from, to, label);
  }
  for (const { table: block } of index.tables.values()) {
    if (!block.revision) continue;
    const bands = block.revision.bands ?? [];
    const steps = [block.revision, ...bands];
    for (const [i, change] of steps.entries()) {
      const before = i === 0 ? block.revision.original : bands[i - 1]?.before;
      const anchor = tableAnchor(block, before, bands[i]?.before ?? block);
      if (!anchor) continue;
      const point = { paragraph: anchor.id, at: 0 };
      add(change.mark, 'Table', point, point, change.description);
    }
  }
  for (const p of index.paragraphs) {
    let at = 0;
    const place = (offset: number) => ({ paragraph: p.id, at: offset });
    for (const rev of p.formatted ?? []) format(rev, place(0), place(textOf(p).length));
    add(p.inserted, 'Inserted', place(0), place(0), '¶');
    for (const run of p.runs ?? []) {
      const end = at + run.text.length;
      for (const rev of run.formatted ?? []) format(rev, place(at), place(end));
      add(run.deleted, 'Deleted', place(at), place(end), run.text);
      add(run.inserted, 'Inserted', place(at), place(end), run.text);
      at = end;
    }
    add(p.joined, 'Deleted', place(at), place(at), '¶');
  }
  const sorted = [...changes.values()].toSorted((a, b) => index.compare(a.from, b.from));
  revisionCache.set(index, sorted);
  return sorted;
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

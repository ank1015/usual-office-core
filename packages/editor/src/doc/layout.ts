// Flow measured lines and table rows through the body columns of each physical page.
// A paragraph keeps a UTF-16 offset at each break so editing, printing and fields
// can share the same placement even when the next column wraps at a different width.

import type { DocLineNumbers } from '@usual-office/core/docs';
import { FootnoteLayout, type MeasuredNote } from './parts/footnoteLayout.ts';

/** A paragraph as laid out: its space before and after, and each line's height, in pixels. */
export type MeasuredParagraph = {
  id: string;
  endnoteSection?: number;
  before: number;
  widowControl?: boolean | undefined;
  keepNext?: boolean | undefined;
  keepLines?: boolean | undefined;
  /** Space occupied by a table’s heading rows when this row starts a new page. */
  headerHeight?: number;
  /** Rows joined by a merged cell or heading should move together if they fit. */
  keepHeight?: number;
  keepNotes?: MeasuredNote[];
  after: number;
  lines: readonly number[];
  columnBreakBefore?: boolean | undefined;
  pageBreakAfter?: boolean | undefined;
  breakClearance?: number | undefined;
  numbered?: boolean;
  sectionBreakAfter?: boolean | undefined;
  pageBreakBefore?: boolean | undefined;
  noteOffsets?: ReadonlyMap<number, MeasuredNote[]>;
  footnotes?: ReadonlyMap<number, MeasuredNote[]>;
};

/**
 * A piece of a paragraph on one page: from its line `line` (0 for its start), pushed down by
 * `margin` pixels from where it would be, onto page `page` (from 0).
 */
export type Piece = import('./columns.ts').ColumnPosition & {
  line: number;
  from?: number;
  margin: number;
  page: number;
  column?: number;
  columnTop?: number;
  endTop?: number;
  repeat?: boolean;
  noteTop?: number;
};

export type LineNumber = {
  value: number;
  column: number;
  top: number;
  height: number;
  left?: number;
};
export type PageLineNumbers = ReadonlyMap<number, readonly LineNumber[]>;

export type Layout = {
  /** Each paragraph's pieces, its first from line 0. */
  pieces: ReadonlyMap<string, readonly Piece[]>;
  pages: number;
  endY?: number;
  nextLineNumber?: number;
  sections?: import('./sections.ts').SectionLayout;
  lineNumbers?: PageLineNumbers;
};

export type ColumnMeasure = {
  paragraph: MeasuredParagraph;
  start: (line: number) => number | undefined;
};

/** Less than a pixel's difference is the same layout: what rounding makes. */
const SLACK = 0.5;

/**
 * Where each paragraph's pieces go: `height` is a page's text's, `stride` from one page's top
 * to the next's (its height and the gap between).
 */
export function paginate(
  paragraphs: readonly MeasuredParagraph[],
  height: number,
  stride: number,
  columns = 1,
  reflow?: (source: MeasuredParagraph, column: number, from: number) => ColumnMeasure | undefined,
  numbering?: DocLineNumbers,
  sectionTop?: number,
  firstLineNumber?: number,
  beneathText = false,
): Layout {
  const reservations = new Map<number, number>();
  // A reference in a later column can shorten a column already placed on the page.
  // Replay with that footnote band reserved from the first column onward.
  for (;;) {
    const result = place();
    if (result) return result;
  }

  function place(): Layout | undefined {
    const pieces = new Map<string, Piece[]>();
    const lineNumbers = numbering && new Map<number, LineNumber[]>();
    let nextNumber = firstLineNumber ?? numbering?.start ?? 1;
    let page = 0;
    let column = 0;
    let earlierBottom = 0;
    // Where the next thing goes, from the first page's text's top.
    let y = sectionTop ?? 0;
    const pageTop = () => page * stride;
    function advance(newPage = false) {
      earlierBottom = Math.max(earlierBottom, y - pageTop());
      column++;
      if (newPage || column === columns) {
        column = 0;
        page++;
        if (numbering?.restart === 'newPage') nextNumber = numbering.start;
        earlierBottom = 0;
      }
      y = pageTop() + (page === 0 ? (sectionTop ?? 0) : 0);
    }
    const notes = new FootnoteLayout(height);
    const bodyBottom = new Map<number, number>();
    let pendingPage = false;
    for (const [sourceIndex, source] of paragraphs.entries()) {
      const mine: Piece[] = [];
      let previous = y;
      let moved = false;
      if ((source.pageBreakBefore || pendingPage) && (pieces.size > 0 || (sectionTop ?? 0) > 0)) {
        advance(true);
        moved = true;
      } else if (source.columnBreakBefore && !source.pageBreakBefore) {
        advance();
        moved = true;
      }
      let fragment = reflow?.(source, column, 0);
      let paragraph = fragment?.paragraph ?? source;
      let i = 0;
      let from = 0;
      while (i < paragraph.lines.length) {
        const line = paragraph.lines[i] ?? 0;
        const first = i === 0 && from === 0;
        const header = first ? (paragraph.headerHeight ?? 0) : 0;
        const repeat = moved && header > 0 && header + line <= height + SLACK;
        const occupied = line + (first ? paragraph.before : 0) + (repeat ? header : 0);
        let keep = first ? (paragraph.keepHeight ?? line) : line;
        // Include the first and last pair of lines in the fit decision.
        if (paragraph.widowControl && (i === 0 || i === paragraph.lines.length - 2))
          keep = Math.max(keep, line + (paragraph.lines[i + 1] ?? 0));
        if (
          first &&
          (paragraph.keepLines || (paragraph.widowControl && paragraph.lines.length === 3))
        )
          keep = Math.max(
            keep,
            paragraph.lines.reduce((a, b) => a + b, 0),
          );
        if (source.keepNext && i === paragraph.lines.length - 1) {
          const following = paragraphs[sourceIndex + 1];
          if (following && !following.pageBreakBefore && !following.columnBreakBefore) {
            const count = following.keepLines
              ? following.lines.length
              : following.widowControl
                ? 2
                : 1;
            keep = Math.max(
              keep,
              line +
                source.after +
                following.before +
                following.lines.slice(0, count).reduce((a, b) => a + b, 0),
            );
          }
        }
        if (first && source.keepNext) {
          let group = paragraph.lines.reduce((a, b) => a + b, 0);
          let previousParagraph = source;
          for (let j = sourceIndex + 1; previousParagraph.keepNext && j < paragraphs.length; j++) {
            const next = paragraphs[j];
            if (!next || next.pageBreakBefore || next.columnBreakBefore) break;
            const count =
              next.keepNext || next.keepLines ? next.lines.length : next.widowControl ? 2 : 1;
            group +=
              previousParagraph.after +
              next.before +
              next.lines.slice(0, count).reduce((a, b) => a + b, 0);
            previousParagraph = next;
          }
          if (group + paragraph.before <= height + SLACK) keep = Math.max(keep, group);
        }
        const together = keep + header <= height + SLACK;
        const clearance = i === paragraph.lines.length - 1 ? (source.breakClearance ?? 0) : 0;
        const bottom = y - pageTop() + occupied + (together ? keep - line : 0) + clearance;
        const attached = paragraph.footnotes?.get(i);
        const neededNotes = together ? (paragraph.keepNotes ?? attached) : attached;
        const required = notes.required(page, neededNotes);
        const reserved = reservations.get(page) ?? 0;
        if (
          neededNotes?.length &&
          bottom + required <= height + SLACK &&
          earlierBottom + required > height + SLACK &&
          required > reserved + SLACK
        ) {
          reservations.set(page, required);
          return undefined;
        }
        const fits =
          bottom + Math.max(reserved, required) <= height + SLACK &&
          (!neededNotes?.length || earlierBottom + required <= height + SLACK);
        if (!fits && (y > pageTop() + SLACK || notes.reserved(page) || earlierBottom > 0)) {
          advance();
          moved = true;
          const offset = fragment?.start(i);
          if (offset !== undefined) {
            from = offset;
            fragment = reflow?.(source, column, from);
            paragraph = fragment?.paragraph ?? source;
            i = 0;
          }
          continue;
        }
        if (i === 0 || moved)
          mine.push({
            line: i,
            page,
            margin: y - previous,
            ...(fragment && { from }),
            ...((columns > 1 || sectionTop !== undefined) && { column, columnTop: y - pageTop() }),
            ...(repeat && { repeat }),
          });
        if (lineNumbers && numbering && source.numbered) {
          if (nextNumber % numbering.countBy === 0) {
            let onPage = lineNumbers.get(page);
            if (!onPage) lineNumbers.set(page, (onPage = []));
            onPage.push({
              value: nextNumber,
              column,
              top: y - pageTop() + (first ? paragraph.before : 0),
              height: line,
            });
          }
          nextNumber++;
        }
        y += occupied;
        const placed = mine.at(-1);
        if (sectionTop !== undefined && placed) placed.endTop = y - pageTop();
        bodyBottom.set(page, Math.max(bodyBottom.get(page) ?? 0, y - pageTop() + clearance));
        notes.add(page, Math.max(earlierBottom, y - pageTop() + clearance), attached);
        i++;
        previous = y;
        moved = false;
      }
      y += source.after;
      pieces.set(source.id, mine);
      if (source.sectionBreakAfter && numbering?.restart === 'newSection')
        nextNumber = numbering.start;
      pendingPage = !!source.pageBreakAfter;
    }
    notes.appendPieces(pieces, stride, beneathText ? bodyBottom : undefined);
    return {
      pieces,
      ...(lineNumbers && { lineNumbers, nextLineNumber: nextNumber }),
      ...(sectionTop !== undefined && { endY: Math.max(earlierBottom, y - pageTop()) }),
      pages: Math.max(page + (pendingPage ? 2 : 1), notes.pages),
    };
  }
}

/** Whether two layouts put every piece in the same place, to a pixel's rounding. */
export function sameLayout(a: Layout, b: Layout): boolean {
  if (a.lineNumbers?.size !== b.lineNumbers?.size) return false;
  for (const [page, lines] of a.lineNumbers ?? []) {
    const other = b.lineNumbers?.get(page);
    if (
      lines.length !== other?.length ||
      lines.some((line, i) => {
        const item = other[i];
        return (
          !item ||
          line.value !== item.value ||
          line.column !== item.column ||
          line.left !== item.left ||
          Math.abs(line.top - item.top) > SLACK ||
          Math.abs(line.height - item.height) > SLACK
        );
      })
    )
      return false;
  }
  if (a.pages !== b.pages || a.pieces.size !== b.pieces.size) return false;
  for (const [id, mine] of a.pieces) {
    const theirs = b.pieces.get(id);
    if (theirs === undefined || theirs.length !== mine.length) return false;
    for (const [i, piece] of mine.entries()) {
      const other = theirs[i];
      if (
        other === undefined ||
        other.line !== piece.line ||
        other.page !== piece.page ||
        other.repeat !== piece.repeat ||
        other.column !== piece.column ||
        Math.abs((other.endTop ?? 0) - (piece.endTop ?? 0)) > SLACK ||
        other.left !== piece.left ||
        other.width !== piece.width ||
        other.originY !== piece.originY ||
        other.originX !== piece.originX ||
        Math.abs((other.columnTop ?? 0) - (piece.columnTop ?? 0)) > SLACK ||
        Math.abs((other.noteTop ?? 0) - (piece.noteTop ?? 0)) > SLACK ||
        Math.abs(other.margin - piece.margin) > SLACK
      ) {
        return false;
      }
    }
  }
  return true;
}

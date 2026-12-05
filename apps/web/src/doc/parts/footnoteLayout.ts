import type { MeasuredParagraph, Piece } from '../layout.ts';

export type MeasuredNote = { id: string; paragraphs: MeasuredParagraph[] };

type NoteLine = { note: string; paragraph: string; line: number; height: number };
type Band = { height: number; lines: NoteLine[] };

/** The rule and the space below it, once per page. */
export const NOTE_RULE = 12;

function noteLines(notes: readonly MeasuredNote[]) {
  return notes.flatMap((note) =>
    note.paragraphs.flatMap((p) =>
      p.lines.map((h, line) => ({
        note: note.id,
        paragraph: p.id,
        line,
        height: h + (line === 0 ? p.before : 0) + (line === p.lines.length - 1 ? p.after : 0),
      })),
    ),
  );
}

/** Allocate a page's notes as their reference lines are placed. A long note continues
 * below the next page's body, leaving both the body and the note in reading order. */
export class FootnoteLayout {
  readonly #bands = new Map<number, Band>();
  readonly #height: number;
  #pages = 0;
  constructor(height: number) {
    this.#height = height;
  }

  get pages() {
    return this.#pages;
  }

  required(page: number, notes: readonly MeasuredNote[] | undefined) {
    const reserved = this.#bands.get(page)?.height ?? 0;
    if (!notes?.length) return reserved;
    if (page < this.#pages - 1) return Infinity;
    const lines = noteLines(notes);
    const total = lines.reduce((sum, line) => sum + line.height, 0);
    // Keep a note whole when it fits a fresh page. An oversized note needs room for its first line.
    const needed = total + NOTE_RULE < this.#height ? total : (lines[0]?.height ?? 0);
    return reserved + (reserved ? 0 : NOTE_RULE) + needed;
  }

  add(page: number, bottom: number, notes: readonly MeasuredNote[] | undefined) {
    if (!notes?.length) return;
    for (const line of noteLines(notes)) {
      let band = this.#bands.get(page);
      if (band && bottom + band.height + line.height > this.#height + 0.5) {
        page++;
        bottom = 0;
        band = this.#bands.get(page);
      }
      if (!band) {
        band = { height: NOTE_RULE, lines: [] };
        this.#bands.set(page, band);
        this.#pages = Math.max(this.#pages, page + 1);
      }
      band.lines.push(line);
      band.height += line.height;
    }
  }

  reserved(page: number) {
    return this.#bands.has(page);
  }

  /** Page-local positions for drawing and printing, and gaps between editable pieces of
   * the same note. A single editing surface can span several physical pages. */
  appendPieces(
    pieces: Map<string, Piece[]>,
    stride: number,
    bodyBottom?: ReadonlyMap<number, number>,
  ) {
    const ends = new Map<string, number>();
    for (const [page, band] of this.#bands) {
      let top = (bodyBottom ? (bodyBottom.get(page) ?? 0) : this.#height - band.height) + NOTE_RULE;
      for (const line of band.lines) {
        const mine = pieces.get(line.paragraph) ?? [];
        if (mine.at(-1)?.page !== page) {
          const absolute = page * stride + top;
          mine.push({
            line: line.line,
            page,
            noteTop: top,
            margin: absolute - (ends.get(line.note) ?? absolute),
          });
          pieces.set(line.paragraph, mine);
        }
        top += line.height;
        ends.set(line.note, page * stride + top);
      }
    }
  }
}

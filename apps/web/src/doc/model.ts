// A document as the editor reads it (DOCS-MODEL-002): places in its text, its selection, and the
// marks and settings text and paragraphs show, their own or their style's. Pure: the engine's
// `Doc` in, plain values out.

import { cellsBetween, type LocatedCell, readingOrder, TableGrid } from './table/grid.ts';
import type {
  Doc,
  DocTable,
  DocStyle,
  Marks,
  Paragraph,
  ParagraphAlign,
  ParagraphList,
} from '@usual-office/core';

/** A place in the text: a paragraph's ID and an offset in its text, in UTF-16 (as the engine). */
export type Place = { paragraph: string; at: number };

/** The selection: where it was started and where it is now (the caret). */
export type DocSelection = {
  anchor: Place;
  focus: Place;
  cells?: true;
  throughMark?: true;
  band?: { table: string; axis: 'Row' | 'Column'; at: number };
};

export const samePlace = (a: Place, b: Place) => a.paragraph === b.paragraph && a.at === b.at;

export const collapsed = (selection: DocSelection) =>
  !selection.cells && samePlace(selection.anchor, selection.focus);

export const caretAt = (place: Place): DocSelection => ({ anchor: place, focus: place });

// A manual break occupies one UTF-16 offset in a run. LF is reserved for paragraph boundaries.
export const LINE_SEPARATOR = '\u2028';

export function textOf(paragraph: Paragraph): string {
  return (paragraph.runs ?? []).map((run) => run.text).join('');
}

export function lengthOf(paragraph: Paragraph): number {
  let length = 0;
  for (const run of paragraph.runs ?? []) length += run.text.length;
  return length;
}

/** A document's paragraphs by ID, with where each is. */
export class DocIndex {
  readonly doc: Doc;
  readonly paragraphs: Paragraph[];
  readonly container: string | undefined;
  readonly #at = new Map<string, number>();

  readonly cells = new Map<string, LocatedCell>();
  readonly tables = new Map<string, TableGrid>();

  readonly parents = new Map<string, LocatedCell>();

  constructor(doc: Doc, paragraphs = readingOrder(doc.blocks), container?: string) {
    this.container = container;
    this.doc = doc;
    this.paragraphs = paragraphs;
    const register = (table: DocTable) => {
      const grid = new TableGrid(table);
      this.tables.set(table.id, grid);
      for (const position of grid.cells) {
        for (const nested of Object.values(position.cell.tablesBefore ?? {}).flat()) {
          this.parents.set(nested.id, { grid, position });
          register(nested);
        }
        for (const p of position.cell.paragraphs) this.cells.set(p.id, { grid, position });
      }
    };
    for (const block of container === undefined ? doc.blocks : []) {
      if (block.kind === 'table') {
        const { kind: _kind, ...table } = block;
        register(table);
      }
    }
    for (const [i, paragraph] of this.paragraphs.entries()) this.#at.set(paragraph.id, i);
  }

  /** Where the paragraph is, from 0; -1 when it is not there. */
  indexOf(id: string): number {
    return this.#at.get(id) ?? -1;
  }

  has(id: string): boolean {
    return this.#at.has(id);
  }

  paragraph(id: string): Paragraph | undefined {
    const i = this.#at.get(id);
    return i === undefined ? undefined : this.paragraphs[i];
  }

  /** -1, 0 or 1 as `a` is before, at or after `b`. */
  compare(a: Place, b: Place): number {
    const i = this.indexOf(a.paragraph);
    const j = this.indexOf(b.paragraph);
    if (i !== j) return i < j ? -1 : 1;
    return a.at === b.at ? 0 : a.at < b.at ? -1 : 1;
  }

  cellRange(a: Place, b: Place) {
    const first = this.cells.get(a.paragraph);
    const last = this.cells.get(b.paragraph);
    if (!first || first.grid !== last?.grid || first.position === last.position) return undefined;
    return cellsBetween(first.grid, first.position, last.position);
  }

  /** The selection's ends in the document's order. */
  ordered(selection: DocSelection): { start: Place; end: Place } {
    const { anchor, focus } = selection;
    return this.compare(anchor, focus) <= 0
      ? { start: anchor, end: focus }
      : { start: focus, end: anchor };
  }

  /** The paragraphs from the one `start` is in to the one `end` is in. */
  between(start: Place, end: Place): Paragraph[] {
    const cells = this.cellRange(start, end);
    if (cells) return cells.flatMap((p) => p.cell.paragraphs);
    const from = this.indexOf(start.paragraph);
    const to = this.indexOf(end.paragraph);
    return this.paragraphs.slice(from, to + 1);
  }

  /**
   * Each paragraph the selection is in, with the part of its text selected (all of it in
   * those between its ends).
   */
  pieces(selection: DocSelection): { paragraph: Paragraph; from: number; to: number }[] {
    const { start, end } = this.ordered(selection);
    const wholeCells = this.cellRange(start, end) !== undefined;
    return this.between(start, end).map((paragraph) => ({
      paragraph,
      from: !wholeCells && paragraph.id === start.paragraph ? start.at : 0,
      to: !wholeCells && paragraph.id === end.paragraph ? end.at : lengthOf(paragraph),
    }));
  }

  /** The place in the document nearest `place`: its paragraph's or, gone, the first's. */
  clamp(place: Place, before?: DocIndex): Place {
    let paragraph = this.paragraph(place.paragraph);
    if (!paragraph && before) {
      const old = before.cells.get(place.paragraph);
      const grid = old && this.tables.get(old.grid.table.id);
      if (grid && old) {
        const row = Math.min(old.position.row, grid.table.rows.length - 1);
        const col = Math.min(old.position.col, grid.table.columns.length - 1);
        paragraph = grid.at(row, col)?.cell.paragraphs[0];
      }
      if (!paragraph) {
        const at = before.indexOf(place.paragraph);
        paragraph =
          before.paragraphs.slice(at + 1).find((p) => this.has(p.id)) ??
          before.paragraphs.slice(0, at).findLast((p) => this.has(p.id));
        if (paragraph) paragraph = this.paragraph(paragraph.id);
      }
    }
    paragraph ??= this.paragraphs[0];
    if (paragraph === undefined) return place;
    return { paragraph: paragraph.id, at: Math.min(Math.max(0, place.at), lengthOf(paragraph)) };
  }

  start(): Place {
    return { paragraph: this.paragraphs[0]?.id ?? '', at: 0 };
  }

  end(): Place {
    const last = this.paragraphs.at(-1);
    return { paragraph: last?.id ?? '', at: last === undefined ? 0 : lengthOf(last) };
  }
}

/** A run's marks, without its text. */
export function marksOf(run: Marks & { text?: string }): Marks {
  const { text: _, ...marks } = run;
  return marks;
}

/**
 * The marks text typed at `at` takes, as the engine gives it (DOCS-MODEL-004): those of the
 * text before, or after it at the paragraph's start; none in an empty paragraph.
 */
export function marksAt(paragraph: Paragraph, at: number): Marks {
  const runs = paragraph.runs ?? [];
  let start = 0;
  for (const run of runs) {
    const end = start + run.text.length;
    if (at === 0 ? end > 0 : at <= end) {
      const {
        object: _,
        formatted: _format,
        inserted: _ins,
        deleted: _del,
        legacyLiteral: _legacy,
        ...marks
      } = marksOf(run);
      return marks;
    }
    start = end;
  }
  return paragraph.mark ?? {};
}

/** The runs of a paragraph's text from `from` to `to`, cut at their ends. */
export function runsIn(
  paragraph: Paragraph,
  from: number,
  to: number,
): { from: number; to: number; marks: Marks; text: string }[] {
  const pieces: { from: number; to: number; marks: Marks; text: string }[] = [];
  let start = 0;
  for (const run of paragraph.runs ?? []) {
    const end = start + run.text.length;
    const a = Math.max(start, from);
    const b = Math.min(end, to);
    if (a < b) {
      pieces.push({
        from: a,
        to: b,
        marks: marksOf(run),
        text: run.text.slice(a - start, b - start),
      });
    }
    start = end;
  }
  return pieces;
}

const NORMAL: DocStyle = {
  name: 'Normal',
  font: 'Calibri',
  size: 11,
  color: '#000000',
  spaceBefore: 0,
  spaceAfter: 8,
  lineSpacing: 1.08,
};

/** The styles by name. */
type ResolvedStyle = DocStyle & { characters?: ReadonlyMap<string, Marks> };
export type Styles = ReadonlyMap<string, ResolvedStyle>;

export function stylesByName(styles: readonly DocStyle[]): Styles {
  const characters = new Map<string, Marks>();
  for (const s of styles.filter((candidate) => candidate.character)) {
    const marks = s.run ?? {
      ...(s.bold !== undefined && { bold: s.bold }),
      ...(s.italic !== undefined && { italic: s.italic }),
      ...(s.underline !== undefined && { underline: s.underline }),
      ...(s.color !== '#000000' && { color: s.color }),
    };
    characters.set(s.name, marks);
  }
  return new Map(styles.map((style) => [style.name, { ...style, characters }]));
}

export function styleOf(styles: Styles, paragraph: Paragraph): ResolvedStyle {
  return styles.get(paragraph.style) ?? styles.get('Normal') ?? NORMAL;
}

/** Marks as text shows them: each its own, or its style's. */
export type ShownMarks = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  caps: boolean;
  smallCaps: boolean;
  underlineStyle: NonNullable<Marks['underlineStyle']> | null;
  underlineColor: string | null;
  strike: boolean;
  script: 'sub' | 'super' | null;
  font: string;
  size: number;
  color: string;
  highlight: string | null;
};

export const HYPERLINK_COLOR = '#0563C1';

export function effectiveMarks(style: ResolvedStyle, marks: Marks): Marks {
  return {
    ...style.run,
    ...(marks.link && style.characters?.get('Hyperlink')),
    ...(marks.characterStyle && style.characters?.get(marks.characterStyle)),
    ...marks,
  };
}

export function styledParagraph(style: DocStyle, paragraph: Paragraph): Paragraph {
  if (!style.settings) return paragraph;
  const result: Paragraph = {
    ...Object.fromEntries(Object.entries(style.settings).filter(([, v]) => v != null)),
    ...paragraph,
  };
  if (paragraph.lineSpacing !== undefined && !paragraph.lineRule) delete result.lineRule;
  if (paragraph.suppressStyleList && !paragraph.list) {
    delete result.list;
    delete result.numbering;
  }
  return result;
}

export function shownMarks(style: DocStyle, direct: Marks): ShownMarks {
  const marks = effectiveMarks(style, direct);
  return {
    bold: marks.bold ?? style.bold ?? false,
    italic: marks.italic ?? style.italic ?? false,
    underline: marks.underline ?? (marks.link !== undefined || style.underline === true),
    caps: marks.caps ?? false,
    smallCaps: marks.smallCaps ?? false,
    underlineStyle: marks.underlineStyle ?? null,
    underlineColor: marks.underlineColor ?? null,
    strike: marks.strike ?? false,
    script: marks.script ?? null,
    font: marks.font ?? style.font,
    size: marks.size ?? style.size,
    color: marks.color ?? (marks.link === undefined ? style.color : HYPERLINK_COLOR),
    highlight: marks.highlight ?? null,
  };
}

/** What a paragraph's style sets of a mark, as a run leaves it out. */
export function styleMark<K extends keyof ShownMarks>(style: DocStyle, mark: K): ShownMarks[K] {
  return shownMarks(style, {})[mark];
}

/** A paragraph's settings as it shows them: its own, or its style's. */
export type ShownParagraph = {
  align: ParagraphAlign;
  indentLeft: number;
  indentRight: number;
  indentFirst: number;
  spaceBefore: number;
  spaceAfter: number;
  lineSpacing: number;
  list: ParagraphList | undefined;
};

/** Where a list paragraph's text starts, and how far its label hangs (DOCS-MODEL-003). */
export const LIST_INDENT = 36;
export const LIST_HANG = 18;

export function shownParagraph(style: DocStyle, paragraph: Paragraph): ShownParagraph {
  paragraph = styledParagraph(style, paragraph);
  const { list } = paragraph;
  const level = paragraph.numbering?.levels.find((l) => l.list.level === list?.level);
  const listLeft =
    level?.indentLeft ?? (list === undefined ? undefined : LIST_INDENT * (list.level + 1));
  return {
    align: paragraph.align ?? style.align ?? 'left',
    indentLeft: paragraph.indentLeft ?? listLeft ?? style.indentLeft ?? 0,
    indentRight: paragraph.indentRight ?? style.indentRight ?? 0,
    indentFirst:
      paragraph.indentFirst ?? level?.indentFirst ?? (list === undefined ? 0 : -LIST_HANG),
    spaceBefore: paragraph.spaceBefore ?? style.spaceBefore,
    spaceAfter: paragraph.spaceAfter ?? style.spaceAfter,
    lineSpacing: paragraph.lineSpacing ?? style.lineSpacing,
    list,
  };
}

// Word groups consecutive paragraphs with matching borders and uses the between edge inside a group.
export function paragraphEdges(
  p: Paragraph,
  shown: ShownParagraph,
  story?: DocIndex | null,
  styles?: Styles,
) {
  const at = story?.indexOf(p.id) ?? -1;
  const neighbor = (delta: number) => {
    const source = at < 0 ? undefined : story?.paragraphs[at + delta];
    const adjacent = source && styles ? styledParagraph(styleOf(styles, source), source) : source;
    return adjacent && story?.cells.get(p.id)?.position === story?.cells.get(adjacent.id)?.position
      ? adjacent
      : undefined;
  };
  const prev = neighbor(-1),
    next = neighbor(1);
  const sameBorders = (other?: Paragraph) =>
    p.borders && other?.borders && JSON.stringify(p.borders) === JSON.stringify(other.borders);
  const previousAfter =
    !prev ||
    prev.sectionEnd ||
    prev.pageBreakAfter ||
    p.pageBreakBefore ||
    (prev.contextualSpacing && prev.style === p.style)
      ? 0
      : (prev.spaceAfter ?? styles?.get(prev.style)?.spaceAfter ?? 0);
  const top = sameBorders(prev) ? undefined : p.borders?.top;
  const bottom = sameBorders(next) ? p.borders?.between : p.borders?.bottom;
  return {
    top,
    bottom,
    before:
      (p.contextualSpacing && prev?.style === p.style
        ? 0
        : Math.max(0, shown.spaceBefore - previousAfter)) + (top?.offset ?? 0),
    after:
      (p.contextualSpacing && next?.style === p.style ? 0 : shown.spaceAfter) +
      (bottom?.offset ?? 0),
  };
}

/** A new paragraph's ID: unique on this device and, by its randomness, on every other. */
export function newParagraphId(index: DocIndex, taken: ReadonlySet<string> = new Set()): string {
  for (;;) {
    const id = `p${crypto.randomUUID().slice(0, 8)}`;
    if (!index.has(id) && !taken.has(id)) return id;
  }
}

export const OBJECT_CHARACTER = '\uFFFC';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The offset of the character (as it is seen: a grapheme) before `at`. */
export function previousCharacter(text: string, at: number): number {
  let last = 0;
  for (const { index } of segmenter.segment(text)) {
    if (index >= at) break;
    last = index;
  }
  // Grapheme segmentation may group a combining mark with an object.
  const object = text.slice(last, at).lastIndexOf(OBJECT_CHARACTER);
  if (object === -1) return last;
  const offset = last + object;
  return offset === at - 1 ? offset : offset + 1;
}

/** The offset after the character at `at`. */
export function nextCharacter(text: string, at: number): number {
  if (text[at] === OBJECT_CHARACTER) return at + 1;
  for (const { index, segment } of segmenter.segment(text)) {
    if (index + segment.length <= at) continue;
    const object = segment.indexOf(OBJECT_CHARACTER, at - index);
    return index + (object === -1 ? segment.length : object);
  }
  return text.length;
}

const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const spaceAt = (text: string, at: number) => /\s/.test(text.charAt(at));

/** A word, punctuation, or object is a separate stop, including in scripts without spaces. */
export function previousWord(text: string, at: number): number {
  while (at > 0 && spaceAt(text, at - 1)) at--;
  return words.segment(text).containing(at - 1)?.index ?? 0;
}

export function nextWord(text: string, at: number, trailingSpaces = true): number {
  if (!trailingSpaces) while (spaceAt(text, at)) at++;
  const segment = words.segment(text).containing(at);
  if (!segment) return text.length;
  at = segment.index + segment.segment.length;
  if (trailingSpaces) while (spaceAt(text, at)) at++;
  return at;
}

export function paragraphStop(
  index: DocIndex,
  place: Place,
  up: boolean,
  modifier: 'meta' | 'ctrl' | 'alt',
): Place {
  const i = index.indexOf(place.paragraph);
  const current = index.paragraphs[i];
  if (!current) return place;
  if (up) {
    const target = ((modifier === 'meta' || place.at === 0) && index.paragraphs[i - 1]) || current;
    return { paragraph: target.id, at: 0 };
  }
  const next = index.paragraphs[i + 1];
  if (next && (modifier !== 'alt' || place.at === lengthOf(current)))
    return { paragraph: next.id, at: modifier === 'alt' ? lengthOf(next) : 0 };
  return { paragraph: current.id, at: lengthOf(current) };
}

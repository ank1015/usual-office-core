// Documents as scripts change them (spec/agents/docs.md): a paragraph's text set as the
// smallest edit that makes it, a document written as Markdown made the paragraph operations it
// is (its paragraphs keep their IDs, as a page's elements do: `pages.ts`), finding text, and
// what a paragraph shows of its style. No engine here: the host applies what these make.

import type {
  DocBlock,
  DocStyle,
  MarkChanges,
  Marks,
  Op,
  Paragraph,
  ParagraphChanges,
  ParagraphList,
  Run,
} from '@usual-office/core';

import { newCell } from './doc-tables.ts';
import {
  type Block,
  type BodyBlock,
  isBodyParagraph,
  CODE_FONT,
  type MarkdownBlock,
  type MarkdownTable,
  normalRuns,
  type ObjectMarkdown,
  paragraphInline,
  paragraphKey,
  PLAIN_STYLES,
  tableMarkdown,
} from './markdown.ts';
import { align } from './pages.ts';

export const textOf = (p: { runs?: Run[] }): string => (p.runs ?? []).map((r) => r.text).join('');

/** The marks every run may have, as the engine names them. */
export const MARKS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'script',
  'font',
  'size',
  'color',
  'highlight',
  'link',
] as const;

/** What a paragraph may set apart from its style. */
export const SETTINGS = [
  'align',
  'indentLeft',
  'indentRight',
  'indentFirst',
  'spaceBefore',
  'spaceAfter',
  'lineSpacing',
  'list',
] as const;

/** A run's marks, without its text. */
export function marksOf(run: Run | undefined): Marks {
  const marks: Marks = {};
  if (run === undefined) return marks;
  for (const key of MARKS) {
    const value = run[key];
    if (value !== undefined) (marks as Record<string, unknown>)[key] = value;
  }
  return marks;
}

/** The marks of each UTF-16 unit of a paragraph's text. */
function marksByUnit(runs: Run[]): Marks[] {
  const out: Marks[] = [];
  for (const run of runs) {
    const marks = marksOf(run);
    for (let i = 0; i < run.text.length; i++) out.push(marks);
  }
  return out;
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** What Markdown says of marks: bold, italic, underline, strike, and code (its font). */
const mdOf = (m: Marks) =>
  [
    m.bold === true,
    m.italic === true,
    m.underline === true,
    m.strike === true,
    m.font === CODE_FONT,
  ]
    .map(Number)
    .join('') + (m.link ?? '');

/** A piece of a paragraph's text taken out (`from`…`to`) and `text` typed in its place. */
type Hunk = { from: number; to: number; text: string; at: number };

/** Words, and each other character (a character of two units is one). */
const TOKENS = /[\p{L}\p{N}_]+|[\s\S]/gu;

/** Where each token starts, and the end. */
function startsOf(tokens: string[]): number[] {
  const out = [0];
  for (const t of tokens) out.push((out.at(-1) ?? 0) + t.length);
  return out;
}

/** The pieces that make `before` into `after`, word by word, in order. */
function hunksOf(before: string, after: string): Hunk[] {
  const a = before.match(TOKENS) ?? [];
  const b = after.match(TOKENS) ?? [];
  const aAt = startsOf(a);
  const bAt = startsOf(b);
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  for (const [oi, ni] of [...align(a, b), [a.length, b.length] as [number, number]]) {
    if (oi > i || ni > j) {
      hunks.push({
        from: aAt[i] ?? 0,
        to: aAt[oi] ?? 0,
        text: after.slice(bAt[j] ?? 0, bAt[ni] ?? 0),
        at: bAt[j] ?? 0,
      });
    }
    i = oi + 1;
    j = ni + 1;
  }
  return hunks;
}

/**
 * The operations that make a paragraph's text `text`, word by word: what differs taken out and
 * typed in (so that what is kept keeps its marks, and edits made beside it merge). Typed over
 * text taken out, it has that text's marks, as typing over a selection does. With `runs`, the
 * text then takes the Markdown marks of those runs (bold, italic, underline, strike, code);
 * others (colour, size…) stay as typing gives them.
 */
export function textEdits(sheet: string, p: Paragraph, text: string, runs?: Run[]): Op[] {
  const ops: Op[] = [];
  const units = marksByUnit(p.runs ?? []);
  const desired = runs === undefined ? undefined : marksByUnit(runs);
  // From the last to the first, so that each one's offsets are where it was.
  for (const hunk of hunksOf(textOf(p), text).toReversed()) {
    const over = hunk.to > hunk.from ? units[hunk.from] : undefined;
    if (hunk.to > hunk.from) {
      ops.push({ type: 'deleteText', sheet, paragraph: p.id, from: hunk.from, to: hunk.to });
      if (desired !== undefined) units.splice(hunk.from, hunk.to - hunk.from);
    }
    if (hunk.text === '') continue;
    const inherited = over ?? units[hunk.from > 0 ? hunk.from - 1 : 0] ?? {};
    let marks: Marks | undefined = over === undefined ? undefined : { ...over };
    if (desired !== undefined) {
      // The Markdown marks of what is typed, over those it would have had.
      const want = desired[hunk.at] ?? {};
      marks = { ...inherited };
      for (const key of ['bold', 'italic', 'underline', 'strike'] as const) {
        if (want[key] === true) marks[key] = true;
        else delete marks[key];
      }
      if (want.link === undefined) delete marks.link;
      else marks.link = want.link;
      if (want.font === CODE_FONT) marks.font = CODE_FONT;
      else if (marks.font === CODE_FONT) delete marks.font;
    }
    ops.push({
      type: 'insertText',
      sheet,
      paragraph: p.id,
      at: hunk.from,
      text: hunk.text,
      ...(marks === undefined ? {} : { marks }),
    });
    if (desired !== undefined) {
      const end = hunk.from + hunk.text.length;
      units.length += hunk.text.length;
      units.copyWithin(end, hunk.from);
      units.fill(marks ?? inherited, hunk.from, end);
    }
  }
  if (desired === undefined) return ops;
  // Where the Markdown marks are not yet what they are to be, set them.
  let i = 0;
  while (i < text.length) {
    const want = desired[i] ?? {};
    const have = units[i] ?? {};
    if (mdOf(want) === mdOf(have)) {
      i++;
      continue;
    }
    let j = i + 1;
    while (
      j < text.length &&
      mdOf(desired[j] ?? {}) === mdOf(want) &&
      mdOf(units[j] ?? {}) === mdOf(have)
    ) {
      j++;
    }
    const marks: MarkChanges = {};
    for (const key of ['bold', 'italic', 'underline', 'strike'] as const) {
      if ((want[key] === true) !== (have[key] === true))
        marks[key] = want[key] === true ? true : null;
    }
    if (want.link !== have.link) marks.link = want.link ?? null;
    if ((want.font === CODE_FONT) !== (have.font === CODE_FONT)) {
      marks.font = want.font === CODE_FONT ? CODE_FONT : null;
    }
    ops.push({ type: 'formatText', sheet, paragraph: p.id, from: i, to: j, marks });
    i = j;
  }
  return ops;
}

const sameList = (a: ParagraphList | undefined, b: ParagraphList | undefined) =>
  a === undefined || b === undefined
    ? a === b
    : a.kind === b.kind &&
      a.level === b.level &&
      (a.kind === 'bullet' || b.kind === 'bullet' || a.format === b.format);

/** The style a paragraph written as `block` is to have: a plain paragraph keeps a plain style. */
function styleFor(old: Paragraph, block: Block): string {
  return PLAIN_STYLES.has(old.style) && PLAIN_STYLES.has(block.style) ? old.style : block.style;
}

type ParagraphWords = { counts: Map<string, number>; total: number };

function wordsOf(p: { runs?: Run[] }): ParagraphWords {
  const text = textOf(p);
  // A paragraph with no words can still keep its ID if its text is identical.
  const words = text.match(/[\p{L}\p{N}_]+/gu) ?? [text];
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return { counts, total: words.length };
}

/** The fraction of the new paragraph's words that occur in the old paragraph. */
function likeness(old: ParagraphWords, next: ParagraphWords): number {
  let shared = 0;
  for (const [word, count] of next.counts) shared += Math.min(count, old.counts.get(word) ?? 0);
  return shared / next.total;
}

type Candidate = { index: number; words: ParagraphWords };
type WordIndex = Map<string, { candidates: Candidate[]; start: number }>;

function indexWords(paragraphs: readonly BodyBlock[], from: number, to: number): WordIndex {
  const index: WordIndex = new Map();
  for (let i = from; i < to; i++) {
    const p = paragraphs[i];
    if (p === undefined || !isBodyParagraph(p)) continue;
    const words = wordsOf(p);
    const candidate = { index: i, words };
    for (const word of words.counts.keys()) {
      const posting = index.get(word);
      if (posting === undefined) index.set(word, { candidates: [candidate], start: 0 });
      else posting.candidates.push(candidate);
    }
  }
  return index;
}

/** The first eligible paragraph in the gap that has enough words in common. */
function firstSimilar(index: WordIndex, next: ParagraphWords, from: number, to: number): number {
  const checked = new Set<number>();
  let earliest = to;
  for (const word of next.counts.keys()) {
    const posting = index.get(word);
    if (posting === undefined) continue;
    const { candidates } = posting;
    // Successive paragraphs in this gap can only match later candidates.
    while ((candidates[posting.start]?.index ?? to) < from) posting.start++;
    for (let i = posting.start; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (candidate === undefined || candidate.index >= earliest) break;
      if (checked.has(candidate.index)) continue;
      checked.add(candidate.index);
      if (likeness(candidate.words, next) >= 0.5) {
        earliest = candidate.index;
        break;
      }
    }
  }
  return earliest;
}

function written(block: BodyBlock): BodyBlock {
  if (block.kind === 'table' || block.kind === 'sheetTable') return block;
  if (block.kind === 'toc') {
    const { entries: _entries, ...toc } = block;
    return toc;
  }
  const { label: _label, ...p } = block;
  return p;
}

export function makeTable(block: MarkdownTable, width: number, newId: () => string) {
  const count = block.align.length;
  return {
    kind: 'table' as const,
    id: newId(),
    columns: Array.from({ length: count }, () => width / count),
    rows: block.rows.map((row, r) => ({
      id: newId(),
      ...(r === 0 ? { header: true } : {}),
      cells: row.map((paragraphs, c) =>
        newCell(
          paragraphs.map((runs) => ({
            style: 'Normal',
            runs,
            ...(block.align[c] === undefined ? {} : { align: block.align[c] }),
          })),
          newId,
        ),
      ),
    })),
  };
}

function makeBlock(block: MarkdownBlock, width: number, newId: () => string): BodyBlock {
  if (block.kind === 'table') return makeTable(block, width, newId);
  if (block.kind === 'toc') return { kind: 'toc', id: newId(), levels: 3 };
  return { ...block, id: newId(), runs: normalRuns(block.runs) };
}

export function bodyKey(
  block: BodyBlock,
  objectAt?: ObjectMarkdown,
  sheetTable?: (id: string) => string,
): string {
  if (block.kind === 'sheetTable') return sheetTable?.(block.id) ?? JSON.stringify(block);
  if (block.kind === 'toc') return '[TOC]';
  if (block.kind === 'table') return tableMarkdown(block, objectAt);
  return paragraphKey(block, paragraphInline(block, objectAt).trim());
}

export function engineBlock(block: BodyBlock): DocBlock {
  return isBodyParagraph(block) ? { ...block, kind: 'paragraph' } : block;
}

type Written = {
  ops: Op[];
  whole: BodyBlock[];
  /** A changed paragraph that writes objects whole uses setDoc, so its notes stay attached. */
  replaceBody: boolean;
};

/**
 * The document `before` written as `blocks`. Paragraphs whose Markdown is the same keep their
 * IDs and all they set (alignment, colours: what Markdown cannot say); one whose text changed is
 * paired in order with an old one sharing at least half its words and keeps its ID; the rest
 * are taken out and put in.
 */
export function writeBlocks(
  sheet: string,
  before: readonly BodyBlock[],
  blocks: readonly MarkdownBlock[],
  newId: () => string,
  width = 468,
  objectAt?: ObjectMarkdown,
  reviewEdits?: typeof textEdits,
  sheetTable?: (id: string) => string,
): Written {
  const wanted = blocks.length > 0 ? blocks : [{ style: 'Normal', runs: [] }];
  const oldKeys = before.map((block) =>
    bodyKey(
      reviewEdits === undefined || !isBodyParagraph(block)
        ? block
        : { ...block, runs: (block.runs ?? []).filter((r) => r.deleted === undefined) },
      objectAt,
      sheetTable,
    ),
  );
  const newKeys = wanted.map((block) =>
    bodyKey(
      makeBlock(block, width, () => ''),
      objectAt,
    ),
  );
  const oldKeySet = new Set(oldKeys);
  const same = newKeys.some((key) => oldKeySet.has(key)) ? align(oldKeys, newKeys) : [];
  /** Each new block's old paragraph, and whether it is unchanged. */
  const pairs = new Map<number, { old: number; same: boolean }>();
  const omittedBefore = new Map<number, BodyBlock[]>();
  const kept = new Set<number>();
  let lastOld = -1;
  let lastNew = -1;
  for (const [oi, ni] of [...same, [before.length, wanted.length] as [number, number]]) {
    // Between two that are the same, a new one takes the next old one its text is like.
    let from = lastOld + 1;
    if (lastOld >= 0 && oi < before.length && from < oi && lastNew + 1 === ni) {
      const omitted = before.slice(from, oi);
      // The export leaves these out, even when the paragraphs on both sides survive.
      if (
        omitted.every(
          (p) =>
            isBodyParagraph(p) &&
            !p.pageBreakBefore &&
            !p.columnBreakBefore &&
            p.list === undefined &&
            textOf(p) === '',
        )
      ) {
        omittedBefore.set(ni, omitted);
        for (let o = from; o < oi; o++) kept.add(o);
      }
    }
    if (from < oi && lastNew + 1 < ni) {
      let unpairedOld = from;
      let unpairedNew = lastNew + 1;
      const fill = (oldEnd: number, newEnd: number) => {
        // In review, edit a paragraph in place where possible so its break and ID can stay.
        if (reviewEdits === undefined) return;
        while (unpairedOld < oldEnd && unpairedNew < newEnd) {
          const old = before[unpairedOld++];
          const next = wanted[unpairedNew];
          if (
            (old !== undefined && !isBodyParagraph(old)) ||
            next?.kind === 'table' ||
            next?.kind === 'toc'
          )
            break;
          pairs.set(unpairedNew++, { old: unpairedOld - 1, same: false });
        }
      };
      const byWord = indexWords(before, from, oi);
      for (let n = lastNew + 1; n < ni && from < oi; n++) {
        const next = wanted[n];
        if (next === undefined || next.kind === 'table' || next.kind === 'toc') continue;
        const o = firstSimilar(byWord, wordsOf(next), from, oi);
        if (o < oi) {
          fill(o, n);
          pairs.set(n, { old: o, same: false });
          from = o + 1;
          unpairedOld = from;
          unpairedNew = n + 1;
        }
      }
      fill(oi, ni);
    }
    if (oi < before.length) pairs.set(ni, { old: oi, same: true });
    lastOld = oi;
    lastNew = ni;
  }

  const ops: Op[] = [];
  const whole: BodyBlock[] = [];
  let replaceBody = false;
  /** Paragraphs to put in, after the paragraph `after`. */
  let pending: { after: string | undefined; paragraphs: BodyBlock[] } | undefined;
  const inserts: Op[] = [];
  const flush = () => {
    if (pending !== undefined && pending.paragraphs.length > 0) {
      inserts.push({
        type: 'insertParagraphs',
        sheet,
        after: pending.after,
        paragraphs: pending.paragraphs,
      });
    }
    pending = undefined;
  };
  let previous: string | undefined;
  wanted.forEach((block, n) => {
    const pair = pairs.get(n);
    const old = pair === undefined ? undefined : before[pair.old];
    if (pair !== undefined && old !== undefined) {
      flush();
      kept.add(pair.old);
      previous = old.id;
      if (pair.same) {
        for (const p of omittedBefore.get(n) ?? []) whole.push(written(p));
        whole.push(written(old));
        return;
      }
      if (!isBodyParagraph(old) || block.kind === 'table' || block.kind === 'toc') {
        throw new Error('Only paragraphs can match by their words.');
      }
      if (
        (old.runs ?? []).some((r) => r.object !== undefined) ||
        block.runs.some((r) => r.object !== undefined)
      ) {
        replaceBody = true;
      } else {
        ops.push(...(reviewEdits ?? textEdits)(sheet, old, textOf(block), block.runs));
      }
      const style = styleFor(old, block);
      const settings: ParagraphChanges = {};
      if (!sameList(old.list, block.list)) settings.list = block.list ?? null;
      if (Boolean(old.pageBreakBefore) !== Boolean(block.pageBreakBefore))
        settings.pageBreakBefore = block.pageBreakBefore ?? null;
      if (Boolean(old.columnBreakBefore) !== Boolean(block.columnBreakBefore))
        settings.columnBreakBefore = block.columnBreakBefore ?? null;
      const changes = Object.keys(settings).length > 0;
      if (style !== old.style || changes) {
        ops.push({
          type: 'setParagraph',
          sheet,
          paragraph: old.id,
          ...(style === old.style ? {} : { style }),
          ...(changes ? { settings } : {}),
        });
      }
      const { label: _label, ...original } = old;
      const next: Paragraph = { ...original, style, runs: normalRuns(block.runs) };
      if (block.pageBreakBefore) next.pageBreakBefore = true;
      else delete next.pageBreakBefore;
      if (block.columnBreakBefore) next.columnBreakBefore = true;
      else delete next.columnBreakBefore;
      if (block.list === undefined) delete next.list;
      else if (!sameList(old.list, block.list)) next.list = block.list;
      whole.push(next);
      return;
    }
    const made = makeBlock(block, width, newId);
    pending ??= { after: previous, paragraphs: [] };
    pending.paragraphs.push(made);
    whole.push(made);
    previous = made.id;
  });
  flush();
  ops.push(...inserts);
  const removed = before.filter((_, o) => !kept.has(o)).map((p) => p.id);
  if (removed.length > 0) ops.push({ type: 'removeParagraphs', sheet, paragraphs: removed });
  return { ops, whole, replaceBody };
}

export function newBlocks(
  blocks: readonly MarkdownBlock[],
  width: number,
  newId: () => string,
): BodyBlock[] {
  return blocks.map((block) => makeBlock(block, width, newId));
}

/** Whether a document is as made: one empty paragraph. */
export const isBlank = (blocks: readonly BodyBlock[]) => {
  const first = blocks[0];
  return (
    blocks.length === 1 &&
    first !== undefined &&
    isBodyParagraph(first) &&
    !first.pageBreakBefore &&
    !first.columnBreakBefore &&
    textOf(first) === '' &&
    first.list === undefined
  );
};

// ─── Finding ────────────────────────────────────────────────────────────────────────────────

const WORD = /[\p{L}\p{N}_]/u;

function wordAt(text: string, at: number): boolean {
  const code = text.codePointAt(at);
  return code !== undefined && WORD.test(String.fromCodePoint(code));
}

export type Found = { paragraph: string; from: number; to: number; text: string };

/** Where `text` is in the paragraphs, each paragraph's in order; at most `most`. */
export function findIn(
  paragraphs: readonly Paragraph[],
  text: string,
  options: { matchCase?: boolean; wholeWord?: boolean },
  most: number,
): Found[] {
  const found: Found[] = [];
  const pattern = new RegExp(
    text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    options.matchCase === true ? 'gu' : 'giu',
  );
  for (const p of paragraphs) {
    const body = textOf(p);
    const deleted: { from: number; to: number }[] = [];
    let at = 0;
    for (const run of p.runs ?? []) {
      const end = at + run.text.length;
      if (run.deleted !== undefined) {
        const last = deleted.at(-1);
        if (last?.to === at) last.to = end;
        else deleted.push({ from: at, to: end });
      }
      at = end;
    }
    pattern.lastIndex = 0;
    let gap = 0;
    for (let match = pattern.exec(body); match !== null; match = pattern.exec(body)) {
      const from = match.index;
      const to = from + match[0].length;
      while ((deleted[gap]?.to ?? Infinity) <= from) gap++;
      const nextGap = deleted[gap];
      if (nextGap !== undefined && nextGap.from < to) {
        pattern.lastIndex = nextGap.to;
        continue;
      }
      if (options.wholeWord === true) {
        const lastGap = deleted[gap - 1];
        const left = lastGap?.to === from ? lastGap.from : from;
        const right = nextGap?.from === to ? nextGap.to : to;
        const previous =
          isLow(body.charCodeAt(left - 1)) && isHigh(body.charCodeAt(left - 2))
            ? left - 2
            : left - 1;
        if (wordAt(body, previous) || wordAt(body, right)) continue;
      }
      found.push({ paragraph: p.id, from, to, text: match[0] });
      if (found.length >= most) return found;
    }
  }
  return found;
}

/** Ranges are given in document order. Each replacement takes the marks at its start. */
export function replaceEdits(
  sheet: string,
  paragraphs: readonly Paragraph[],
  ranges: readonly Pick<Found, 'paragraph' | 'from' | 'to'>[],
  text: string,
): Op[] {
  const ops: Op[] = [];
  let match = ranges.length - 1;
  // Walk back through the document so each range's original offsets still apply.
  for (let i = paragraphs.length - 1; i >= 0 && match >= 0; i--) {
    const p = paragraphs[i];
    if (p === undefined || p.id !== ranges[match]?.paragraph) continue;
    const units = text === '' ? [] : marksByUnit(p.runs ?? []);
    let range = ranges[match];
    while (range?.paragraph === p.id) {
      const { from, to } = range;
      if (to > from) ops.push({ type: 'deleteText', sheet, paragraph: p.id, from, to });
      if (text !== '') {
        ops.push({
          type: 'insertText',
          sheet,
          paragraph: p.id,
          at: from,
          text,
          ...(to > from ? { marks: units[from] ?? {} } : {}),
        });
      }
      range = ranges[--match];
    }
  }
  return ops;
}

// ─── What a paragraph shows ─────────────────────────────────────────────────────────────────

/** A paragraph's settings as it shows them: its own, else its list's indents, else its style's. */
export function shownSettings(p: Paragraph, style: DocStyle | undefined) {
  const list = p.list;
  return {
    align: p.align ?? style?.align ?? 'left',
    indentLeft:
      p.indentLeft ?? (list === undefined ? (style?.indentLeft ?? 0) : 36 * (list.level + 1)),
    indentRight: p.indentRight ?? style?.indentRight ?? 0,
    indentFirst: p.indentFirst ?? (list === undefined ? 0 : -18),
    spaceBefore: p.spaceBefore ?? style?.spaceBefore ?? 0,
    spaceAfter: p.spaceAfter ?? style?.spaceAfter ?? 0,
    lineSpacing: p.lineSpacing ?? style?.lineSpacing ?? 1,
  };
}

/** How many words: the pieces of text between spaces, as the status bar counts them. */
export function countWords(text: string): number {
  let words = 0;
  let inWord = false;
  for (const char of text) {
    const space = /\s/.test(char);
    if (!space && !inWord) words++;
    inWord = !space;
  }
  return words;
}

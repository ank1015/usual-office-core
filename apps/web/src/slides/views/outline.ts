// Outline view's lines and edits (SLIDES-EDIT-010, SLIDES-TEXT-008): each slide's title, then
// the paragraphs of its first body, content or subtitle placeholder by level. Every edit is
// engine operations on those placeholders; a gesture of several batches joins one undo step.
import type { ObjectView, Op } from '@usual-office/core/slides';

import { showToast } from '../../editor/toast.tsx';
import { idMaker, nextLayout, run } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';

export type OutlineLine = {
  slide: string;
  /** The slide's index in the deck. */
  index: number;
  kind: 'title' | 'body';
  /** The placeholder the line is in; a title line without one is read only. */
  target: string | undefined;
  /** The paragraph's number in its body, and its UTF-16 offsets there. */
  paragraph: number;
  from: number;
  to: number;
  /** 0 to 8 for body lines: the engine's levels 1 to 9, less one. */
  level: number;
  text: string;
};

export const MAX_LEVEL = 8;

const TITLES = new Set(['title', 'ctrTitle']);
const BODIES = new Set(['body', 'obj', 'subTitle']);

function placeholders(shapes: readonly ObjectView[], kinds: ReadonlySet<string>) {
  return shapes.find((o) => o.placeholder && kinds.has(o.placeholder.type));
}

/** A slide's title and body placeholders. */
export function outlineTargets(book: SlidesBook, slide: string) {
  try {
    const { shapes } = book.deck.slide(slide);
    return {
      title: placeholders(shapes, TITLES)?.id,
      body: placeholders(shapes, BODIES)?.id,
    };
  } catch {
    return { title: undefined, body: undefined };
  }
}

function paragraphs(book: SlidesBook, target: string) {
  let text = '';
  try {
    text = book.deck.plainText(target);
  } catch {
    return [];
  }
  let at = 0;
  return text.split('\n').map((t, i) => {
    const from = at;
    at += t.length + 1;
    let level = 0;
    try {
      level = (book.deck.textFormat(target, from, from).paragraph.level ?? 1) - 1;
    } catch {
      level = 0;
    }
    return { paragraph: i, from, to: from + t.length, text: t, level };
  });
}

/** The outline's lines, slide by slide. An empty body has no lines. */
export function outlineLines(book: SlidesBook): OutlineLine[] {
  const out: OutlineLine[] = [];
  for (const s of book.deck.summary().slides) {
    const { title, body } = outlineTargets(book, s.id);
    const titleText = title
      ? (paragraphs(book, title)
          .map((p) => p.text)
          .join(' ') ?? '')
      : '';
    out.push({
      slide: s.id,
      index: s.index,
      kind: 'title',
      target: title,
      paragraph: 0,
      from: 0,
      to: titleText.length,
      level: 0,
      text: titleText,
    });
    if (!body) continue;
    const paras = paragraphs(book, body);
    if (paras.length === 1 && paras[0]?.text === '') continue;
    for (const p of paras)
      out.push({ slide: s.id, index: s.index, kind: 'body', target: body, ...p });
  }
  return out;
}

/** A key that joins a gesture's batches into one undo step. */
let gestures = 0;
const gesture = () => `outline-gesture:${++gestures}`;

/** Typing in a line: the part that changed, replaced, joined with the line's other typing. */
export function typeInLine(book: SlidesBook, line: OutlineLine, value: string): void {
  if (!line.target) return;
  const old = line.kind === 'title' ? plainTitle(book, line.target) : line.text;
  const from = line.kind === 'title' ? 0 : line.from;
  let start = 0;
  while (start < old.length && start < value.length && old[start] === value[start]) start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < value.length - start &&
    old[old.length - 1 - end] === value[value.length - 1 - end]
  )
    end++;
  const text = value.slice(start, value.length - end);
  const removed = old.length - end;
  if (removed === start && !text) return;
  run(
    book,
    [
      {
        type: 'replaceText',
        target: line.target,
        from: from + start,
        to: from + removed,
        text,
      },
    ],
    `outline:${line.target}:${line.paragraph}`,
  );
}

function plainTitle(book: SlidesBook, target: string): string {
  try {
    return book.deck.plainText(target).replaceAll('\n', ' ');
  } catch {
    return '';
  }
}

/** Adds a slide after `after`, titled `title`, with body lines; one undo step with `before`. */
function addSlideAfter(
  book: SlidesBook,
  after: string,
  title: string,
  lines: { text: string; level: number }[],
  before: Op[],
  key: string,
): string | undefined {
  const index = book.deck.summary().slides.findIndex((s) => s.id === after);
  const layout = lines.length ? bodyLayout(book, after) : nextLayout(book, after);
  if (!layout) return undefined;
  const id = idMaker(book).slide();
  if (!run(book, [...before, { type: 'addSlide', id, layout, at: index + 1 }], key))
    return undefined;
  const targets = outlineTargets(book, id);
  const ops: Op[] = [];
  if (title && targets.title)
    ops.push({ type: 'insertText', target: targets.title, at: 0, text: title });
  if (lines.length && targets.body) ops.push(...bodyOps(targets.body, 0, lines, false));
  if (ops.length) run(book, ops, key);
  book.seal();
  return id;
}

/** A layout with a body for a slide that takes lines: the slide's own when it has one, else
 * its master's Title and Content. */
function bodyLayout(book: SlidesBook, slide: string): string | undefined {
  const next = nextLayout(book, slide);
  const layouts = book.deck.layouts();
  const own = layouts.find((l) => l.id === next);
  if (own && (own.type === 'obj' || own.type === 'tx')) return own.id;
  return (layouts.find((l) => l.master === own?.master && l.type === 'obj') ?? own)?.id;
}

/** Inserting lines into a body at `at`, then their levels. */
function bodyOps(
  target: string,
  at: number,
  lines: { text: string; level: number }[],
  leadingBreak: boolean,
): Op[] {
  const text = (leadingBreak ? '\n' : '') + lines.map((l) => l.text).join('\n');
  const ops: Op[] = [{ type: 'insertText', target, at, text }];
  let offset = at + (leadingBreak ? 1 : 0);
  for (const l of lines) {
    ops.push({
      type: 'formatParagraphs',
      target,
      from: offset,
      to: offset + l.text.length,
      set: { level: Math.min(MAX_LEVEL, Math.max(0, l.level)) + 1 },
    });
    offset += l.text.length + 1;
  }
  return ops;
}

/** Where the caret goes after an edit. */
export type Focus = { slide: string; kind: 'title' | 'body'; paragraph: number; caret: number };

/** Enter: in a title, a new slide after it, taking the title's text after the caret; in a body
 * line, a paragraph after the caret at its level. */
export function enter(book: SlidesBook, line: OutlineLine, caret: number): Focus | undefined {
  if (line.kind === 'body' && line.target) {
    if (run(book, [{ type: 'insertText', target: line.target, at: line.from + caret, text: '\n' }]))
      return { slide: line.slide, kind: 'body', paragraph: line.paragraph + 1, caret: 0 };
    return undefined;
  }
  const key = gesture();
  const rest = line.text.slice(caret);
  const before: Op[] =
    rest && line.target
      ? [{ type: 'deleteText', target: line.target, from: caret, to: line.text.length }]
      : [];
  const id = addSlideAfter(book, line.slide, rest, [], before, key);
  return id ? { slide: id, kind: 'title', paragraph: 0, caret: 0 } : undefined;
}

/** Tab (`by` 1) and Shift-Tab (`by` -1) on a line (SLIDES-EDIT-010). */
export function changeLevel(
  book: SlidesBook,
  lines: readonly OutlineLine[],
  line: OutlineLine,
  by: 1 | -1,
): Focus | undefined {
  if (line.kind === 'body' && line.target) {
    if (by < 0 && line.level === 0) return promote(book, lines, line);
    const level = Math.min(MAX_LEVEL, Math.max(0, line.level + by));
    if (level === line.level) return undefined;
    run(book, [
      {
        type: 'formatParagraphs',
        target: line.target,
        from: line.from,
        to: line.to,
        set: { level: level + 1 },
      },
    ]);
    return { slide: line.slide, kind: 'body', paragraph: line.paragraph, caret: -1 };
  }
  if (by > 0) return demote(book, lines, line);
  return undefined;
}

/** A first-level body line becomes the title of a new slide after its slide, taking the lines
 * after it, one level shallower. */
function promote(
  book: SlidesBook,
  lines: readonly OutlineLine[],
  line: OutlineLine,
): Focus | undefined {
  if (!line.target) return undefined;
  const body = lines.filter((l) => l.slide === line.slide && l.kind === 'body');
  const after = body.filter((l) => l.paragraph > line.paragraph);
  const last = body.at(-1);
  const end = last?.to ?? line.to;
  const from = line.paragraph === 0 ? 0 : line.from - 1;
  const remove: Op[] = [{ type: 'deleteText', target: line.target, from, to: end }];
  const id = addSlideAfter(
    book,
    line.slide,
    line.text,
    after.map((l) => ({ text: l.text, level: l.level - 1 })),
    remove,
    gesture(),
  );
  return id ? { slide: id, kind: 'title', paragraph: 0, caret: -1 } : undefined;
}

/** A slide's title becomes a first-level line at the end of the slide before, its own lines
 * one level deeper after it, and the slide goes. */
function demote(
  book: SlidesBook,
  lines: readonly OutlineLine[],
  line: OutlineLine,
): Focus | undefined {
  const slides = book.deck.summary().slides;
  const at = slides.findIndex((s) => s.id === line.slide);
  const previous = slides[at - 1];
  if (!previous) return undefined;
  const { body } = outlineTargets(book, previous.id);
  if (!body) {
    showToast('The slide before has no place for text.');
    return undefined;
  }
  let existing = '';
  try {
    existing = book.deck.plainText(body);
  } catch {
    return undefined;
  }
  const own = lines.filter((l) => l.slide === line.slide && l.kind === 'body');
  const moved = [
    { text: line.text, level: 0 },
    ...own.map((l) => ({ text: l.text, level: l.level + 1 })),
  ];
  const ops: Op[] = [
    ...bodyOps(body, existing.length, moved, existing.length > 0),
    { type: 'deleteSlides', slides: [line.slide] },
  ];
  if (!run(book, ops)) return undefined;
  const paragraph = existing.length ? existing.split('\n').length : 0;
  return { slide: previous.id, kind: 'body', paragraph, caret: -1 };
}

/** Backspace at a body line's start: an empty line goes; a line with text joins the one before
 * in the same body. The caret goes to where they meet (`caret` -1 is a line's end). */
export function backspace(
  book: SlidesBook,
  lines: readonly OutlineLine[],
  line: OutlineLine,
): Focus | undefined {
  if (line.kind !== 'body' || !line.target) return undefined;
  if (line.paragraph === 0) {
    if (line.text) return undefined;
    run(book, [{ type: 'deleteText', target: line.target, from: 0, to: 1 }]);
    return { slide: line.slide, kind: 'title', paragraph: 0, caret: -1 };
  }
  const before = lines.find(
    (l) => l.slide === line.slide && l.kind === 'body' && l.paragraph === line.paragraph - 1,
  );
  run(book, [{ type: 'deleteText', target: line.target, from: line.from - 1, to: line.from }]);
  return {
    slide: line.slide,
    kind: 'body',
    paragraph: line.paragraph - 1,
    caret: line.text ? (before?.text.length ?? -1) : -1,
  };
}

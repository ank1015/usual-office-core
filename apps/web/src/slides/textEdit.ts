// Editing text in place (SLIDES-EDIT-007): typing, deleting and moving the caret as batches of
// the engine's text operations. A typing burst joins one undo step; AutoFit's operations
// (`deck.fitText`) join the batch that changed the text.
import type { Op, RunSet, TextItem } from '@usual-office/core/slides';

import { run } from './commands.ts';
import { measure } from './measure.ts';
import type { SlidesBook } from './slidesBook.ts';
import {
  caretAt,
  lineOf,
  nextCluster,
  nextWord,
  offsetOnLine,
  paragraphAt,
} from './textGeometry.ts';
import type { Editing, SlidesView } from './view.ts';

/** The key typing joins an undo step with. */
export const typingKey = (id: string) => `type:${id}`;

export function plainText(book: SlidesBook, id: string): string {
  try {
    return book.deck.plainText(id);
  } catch {
    return '';
  }
}

export function ordered(e: Editing): [number, number] {
  return e.anchor <= e.focus ? [e.anchor, e.focus] : [e.focus, e.anchor];
}

/** Starts editing an object's text, with the caret or a selection. */
export function startEditing(
  view: SlidesView,
  id: string,
  anchor: number,
  focus: number = anchor,
): void {
  view.set({ objects: [id], editing: { id, anchor, focus }, focus: 'slide' });
}

/** Ends editing, leaving the object selected. */
export function endEditing(book: SlidesBook, view: SlidesView): void {
  book.seal();
  view.set({ editing: undefined });
}

/** Applies a text batch, then what AutoFit needs, in one step joined by `key`. */
function applyText(book: SlidesBook, id: string, ops: Op[], key: string | undefined): boolean {
  if (!run(book, ops, key)) return false;
  if (!book.hasAutoFit(id)) return true;
  try {
    const fit = book.deck.fitText(id, measure);
    if (fit.length) book.apply(fit, key);
  } catch {
    // A body without AutoFit, or one the batch took away.
  }
  return true;
}

/** Replaces the selection with text (or inserts it at the caret), with the formatting pending
 * at the caret; the caret goes after it. */
export function typeText(
  book: SlidesBook,
  view: SlidesView,
  text: string,
  options: { key?: string | undefined; properties?: RunSet | undefined } = {},
): void {
  const { editing, pending } = view.state;
  if (!editing) return;
  const [from, to] = ordered(editing);
  const properties =
    pending || options.properties ? { ...pending, ...options.properties } : undefined;
  const extra = properties ? { properties } : {};
  const op: Op =
    from === to
      ? { type: 'insertText', target: editing.id, at: from, text, ...extra }
      : { type: 'replaceText', target: editing.id, from, to, text, ...extra };
  const key = 'key' in options ? options.key : typingKey(editing.id);
  if (applyText(book, editing.id, [op], key)) {
    const at = from + text.length;
    view.set({ editing: { id: editing.id, anchor: at, focus: at }, pending: undefined });
  }
}

/** Backspace or Delete: the selection, or a cluster or word before or after the caret. */
export function deleteText(
  book: SlidesBook,
  view: SlidesView,
  forward: boolean,
  unit: 'cluster' | 'word' | 'line' = 'cluster',
  item?: TextItem,
): void {
  const { editing } = view.state;
  if (!editing) return;
  let [from, to] = ordered(editing);
  if (from === to) {
    const text = plainText(book, editing.id);
    let other: number;
    if (unit === 'word') other = nextWord(text, from, forward);
    else if (unit === 'line' && item) {
      const line = item.lines[lineOf(item, from)];
      other = line ? (forward ? line.to : line.from) : from;
    } else other = nextCluster(text, from, forward);
    [from, to] = forward ? [from, other] : [other, from];
  }
  if (from === to) return;
  const op: Op = { type: 'deleteText', target: editing.id, from, to };
  if (applyText(book, editing.id, [op], typingKey(editing.id)))
    view.set({ editing: { id: editing.id, anchor: from, focus: from } });
}

export type Motion =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'wordLeft'
  | 'wordRight'
  | 'lineStart'
  | 'lineEnd'
  | 'start'
  | 'end';

/** Where a caret motion takes the focus. `goal` keeps the x up and down go along. */
export function moved(
  text: string,
  item: TextItem | undefined,
  at: number,
  motion: Motion,
  goal?: number,
): { at: number; goal?: number } {
  switch (motion) {
    case 'left':
      return { at: nextCluster(text, at, false) };
    case 'right':
      return { at: nextCluster(text, at, true) };
    case 'wordLeft':
      return { at: nextWord(text, at, false) };
    case 'wordRight':
      return { at: nextWord(text, at, true) };
    case 'start':
      return { at: 0 };
    case 'end':
      return { at: text.length };
    case 'lineStart':
    case 'lineEnd': {
      if (!item) return { at: paragraphAt(text, at)[motion === 'lineStart' ? 0 : 1] };
      const line = item.lines[lineOf(item, at)];
      if (!line) return { at };
      return { at: motion === 'lineStart' ? line.from : line.to };
    }
    case 'up':
    case 'down': {
      if (!item) return { at: motion === 'up' ? 0 : text.length };
      const caret = caretAt(item, at);
      if (!caret) return { at };
      const x = goal ?? caret.x;
      const next = item.lines[caret.line + (motion === 'up' ? -1 : 1)];
      if (!next) return { at: motion === 'up' ? 0 : text.length, goal: x };
      return { at: offsetOnLine(next, x), goal: x };
    }
  }
}

/** The plain text of a selection for the clipboard: line breaks as new lines. */
export function selectedText(book: SlidesBook, editing: Editing): string {
  const [from, to] = ordered(editing);
  return plainText(book, editing.id).slice(from, to).replaceAll('\u000b', '\n');
}

/** PowerPoint's font sizes. */
export const SIZES = [
  8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96,
];

/** The next size up or down the list, as Increase and Decrease Font Size step. */
export function stepSize(size: number | undefined, by: 1 | -1): number {
  const now = size ?? 18;
  if (by > 0) return SIZES.find((s) => s > now) ?? now + 10;
  return SIZES.toReversed().find((s) => s < now) ?? Math.max(1, now - 1);
}

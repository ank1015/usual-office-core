// Where text is on the slide while it is edited (SLIDES-EDIT-007): carets, hits and selections
// from the engine's laid-out lines (SLIDES-RENDER-001), each run's clusters measured with the
// measurer the engine used, scaled to the run's width.
import type { DisplayList, GlyphRun, Item, TextItem, TextLine } from '@usual-office/core/slides';

import type { Point } from './geometry.ts';
import { measure } from './measure.ts';

type M = [number, number, number, number, number, number];

/** The text item of an object in a display list, without prompts. */
export function textItemOf(list: DisplayList | undefined, id: string): TextItem | undefined {
  const find = (items: readonly Item[]): TextItem | undefined => {
    for (const item of items) {
      if (item.type === 'text' && item.id === id && !item.prompt) return item;
      if (item.type === 'group') {
        const found = find(item.items);
        if (found) return found;
      }
    }
    return undefined;
  };
  return list ? find(list.items) : undefined;
}

/** A caret stop: an offset and its x on the line, in the item's own px. */
type Stop = { at: number; x: number };

function runStops(run: GlyphRun): Stop[] {
  const units = run.text.length;
  // A field is one unit, whatever it shows.
  if (run.to - run.from !== units) {
    return [
      { at: run.from, x: run.x },
      { at: run.to, x: run.x + run.width },
    ];
  }
  const measured = measure(run.text, run.font);
  const total = measured.clusters.reduce((sum, [, advance]) => sum + advance, 0);
  const scale = total > 0 ? run.width / total : 1;
  const stops: Stop[] = [{ at: run.from, x: run.x }];
  let at = run.from;
  let x = run.x;
  for (const [length, advance] of measured.clusters) {
    at += length;
    x += advance * scale;
    stops.push({ at, x });
  }
  return stops;
}

// Shared by every editor on the page: kept by the laid-out line, which is content.
const lineCache = new WeakMap<TextLine, Stop[]>();

/** Every caret stop on a line, the trailing spaces past its last run included. */
export function lineStops(line: TextLine): Stop[] {
  const known = lineCache.get(line);
  if (known) return known;
  const stops: Stop[] = [];
  for (const run of line.runs) {
    for (const stop of runStops(run)) {
      const last = stops.at(-1);
      if (last && last.at === stop.at) last.x = Math.max(last.x, stop.x);
      else stops.push(stop);
    }
  }
  if (!stops.length) stops.push({ at: line.from, x: line.x });
  const last = stops.at(-1);
  const run = line.runs.at(-1);
  if (last && last.at < line.to && run) {
    // Spaces hang past the line's width.
    const space = measure(' ', run.font).clusters[0]?.[1] ?? run.font.size / 4;
    for (let at = last.at + 1, x = last.x + space; at <= line.to; at++, x += space)
      stops.push({ at, x });
  }
  lineCache.set(line, stops);
  return stops;
}

/** The line a caret at `offset` is on: the first that holds it, or the next where a wrapped
 * line ends where the next begins and `after` says so. */
export function lineOf(item: TextItem, offset: number, after = true): number {
  const { lines } = item;
  for (const [i, line] of lines.entries()) {
    if (offset >= line.from && offset <= line.to) {
      const next = lines[i + 1];
      if (after && next && offset === line.to && next.from === offset) return i + 1;
      return i;
    }
  }
  // Between lines (a paragraph's end): the line before.
  let best = 0;
  for (const [i, line] of lines.entries()) if (line.from <= offset) best = i;
  return best;
}

export function xOf(line: TextLine, offset: number): number {
  const stops = lineStops(line);
  let x = stops[0]?.x ?? line.x;
  for (const stop of stops) {
    if (stop.at > offset) break;
    x = stop.x;
  }
  return x;
}

/** The caret's top and bottom in the item's own px. */
export function caretAt(
  item: TextItem,
  offset: number,
): { x: number; top: number; bottom: number; line: number } | undefined {
  const i = lineOf(item, offset);
  const line = item.lines[i];
  if (!line) return undefined;
  return { x: xOf(line, offset), top: line.y, bottom: line.y + line.height, line: i };
}

/** The offset nearest a point on a line. */
export function offsetOnLine(line: TextLine, x: number): number {
  let best = line.from;
  let distance = Infinity;
  for (const stop of lineStops(line)) {
    const d = Math.abs(stop.x - x);
    if (d < distance) {
      distance = d;
      best = stop.at;
    }
  }
  return best;
}

/** The offset nearest a point in the item's own px. */
export function hitText(item: TextItem, p: Point): number {
  const { lines } = item;
  if (!lines.length) return 0;
  const line = lines.find((l) => p.y < l.y + l.height) ?? lines.at(-1);
  return line ? offsetOnLine(line, p.x) : 0;
}

export function invert(m: M): M {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c || 1;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function apply(m: M, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** A slide point in the item's own px. */
export function toItem(item: TextItem, p: Point): Point {
  return apply(invert(item.transform as M), p);
}

/** The selection between two offsets, as rectangles in the item's own px. */
export function selectionRects(
  item: TextItem,
  from: number,
  to: number,
): { x: number; y: number; width: number; height: number }[] {
  const [a, b] = from <= to ? [from, to] : [to, from];
  if (a === b) return [];
  const out = [];
  for (const [i, line] of item.lines.entries()) {
    const next = item.lines[i + 1];
    // A line's end goes on to where the next begins: its paragraph mark or break.
    const end = next ? next.from : line.to;
    if (b <= line.from || a > end || (a === end && next)) continue;
    const x0 = xOf(line, Math.max(a, line.from));
    let x1 = xOf(line, Math.min(b, line.to));
    if (b > line.to && next) x1 += Math.max(4, line.height / 4);
    if (x1 > x0) out.push({ x: x0, y: line.y, width: x1 - x0, height: line.height });
  }
  return out;
}

const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The next grapheme boundary after or before an offset. */
export function nextCluster(text: string, at: number, forward: boolean): number {
  if (forward) {
    if (at >= text.length) return text.length;
    const s = graphemes.segment(text).containing(at);
    return s ? s.index + s.segment.length : at + 1;
  }
  if (at <= 0) return 0;
  const s = graphemes.segment(text).containing(at - 1);
  return s ? s.index : at - 1;
}

/** The next word boundary, as Ctrl or Option with an arrow moves. */
export function nextWord(text: string, at: number, forward: boolean): number {
  const segments = Array.from(words.segment(text));
  if (forward) {
    let seen = false;
    for (const s of segments) {
      const end = s.index + s.segment.length;
      if (end <= at) continue;
      if (s.isWordLike) seen = true;
      if (seen && end > at) return end;
    }
    return text.length;
  }
  for (const s of segments.toReversed()) {
    if (s.index >= at) continue;
    if (s.isWordLike) return s.index;
  }
  return 0;
}

/** The word around an offset, for a double-click. */
export function wordAt(text: string, at: number): [number, number] {
  for (const s of words.segment(text)) {
    const end = s.index + s.segment.length;
    if (at >= s.index && at < end) return [s.index, end];
  }
  return [at, at];
}

/** The paragraph around an offset, for a triple-click. */
export function paragraphAt(text: string, at: number): [number, number] {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const end = text.indexOf('\n', at);
  return [start, end < 0 ? text.length : end];
}

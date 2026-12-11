// The measurer the slides engine lays text out with (SLIDES-RENDER-002): the browser measures,
// with the fonts and stand-ins the documents use (`editor/fonts.ts`), and the engine breaks
// lines. Measures are cached by font and text, and forgotten when a font face loads.
import type { Font, Measured, Measurer } from '@usual-office/core/slides';

import { fontStack, wordFontWeight } from '../editor/fonts.ts';

/** The CSS font a run is drawn and measured with. */
export function cssFont(font: Pick<Font, 'family' | 'size' | 'bold' | 'italic'>): string {
  const weight = wordFontWeight(font.family, font.bold);
  return `${font.italic ? 'italic ' : ''}${weight} ${font.size}px ${fontStack(font.family)}`;
}

// Shared by every editor on the page: text measured in a font is the same in every one.
let context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
function measuring() {
  context ??=
    typeof OffscreenCanvas === 'undefined'
      ? document.createElement('canvas').getContext('2d')
      : new OffscreenCanvas(1, 1).getContext('2d');
  return context;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
// Shared by every editor on the page: text measured in a font is the same in every one.
const runs = new Map<string, Measured>();
const clusters = new Map<string, number>();
const metrics = new Map<string, [number, number]>();
let revision = 0;
const listeners = new Set<() => void>();

/** Bumped when a face loads and what was measured before is forgotten. */
export const measureRevision = () => revision;

export function subscribeMeasures(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Forgets every measure: a face finished loading, and text measured before it is wrong. */
export function forgetMeasures(): void {
  runs.clear();
  clusters.clear();
  metrics.clear();
  revision++;
  for (const listener of listeners) listener();
}

if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener('loadingdone', forgetMeasures);
}

// Shared by every editor on the page: the faces asked of `document.fonts`.
const requested = new Set<string>();
/** Asks for a face the page has not loaded yet; when it loads, measures are forgotten. */
function load(css: string): void {
  if (requested.has(css) || typeof document === 'undefined' || !document.fonts) return;
  requested.add(css);
  if (!document.fonts.check(css)) void document.fonts.load(css).catch(() => undefined);
}

/** The font's ascent and descent at its size, from its own tables (the canvas's font box). */
function ascentDescent(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  css: string,
  size: number,
): [number, number] {
  const known = metrics.get(css);
  if (known) return known;
  const m = ctx.measureText('Mg');
  const ascent = m.fontBoundingBoxAscent || size * 0.9;
  const descent = m.fontBoundingBoxDescent || size * 0.25;
  const found: [number, number] = [ascent, descent];
  metrics.set(css, found);
  return found;
}

/**
 * Each grapheme cluster's advance: measured alone (cached), then scaled so that together they
 * are the whole run's width, which keeps the run's kerning.
 */
export const measure: Measurer = (text, font) => {
  const css = cssFont(font);
  const key = css + '\u0000' + font.spacing + '\u0000' + text;
  const known = runs.get(key);
  if (known) return known;
  load(css);
  const ctx = measuring();
  if (!ctx) return { clusters: [], ascent: font.size * 0.9, descent: font.size * 0.25 };
  ctx.font = css;
  const [ascent, descent] = ascentDescent(ctx, css, font.size);
  const parts = Array.from(segmenter.segment(text), (s) => s.segment);
  const alone = parts.map((part) => {
    const k = css + '\u0000' + part;
    let width = clusters.get(k);
    if (width === undefined) {
      width = ctx.measureText(part).width;
      clusters.set(k, width);
    }
    return width;
  });
  const sum = alone.reduce((a, b) => a + b, 0);
  const whole = parts.length > 1 ? ctx.measureText(text).width : sum;
  const scale = sum > 0 ? whole / sum : 1;
  const measured: Measured = {
    clusters: parts.map((part, i) => [part.length, (alone[i] ?? 0) * scale + font.spacing]),
    ascent,
    descent,
  };
  if (runs.size > 20_000) runs.clear();
  runs.set(key, measured);
  return measured;
};

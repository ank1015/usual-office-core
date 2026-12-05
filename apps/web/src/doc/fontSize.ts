// A document's font and size boxes, as Word's (DOCS-FONT-001): the theme's fonts named as Word
// names them, the list of sizes Increase Font Size and Decrease Font Size step through, and any
// size typed, clamped to 1–1638 points.

import { BODY_FONT, HEADINGS_FONT } from '../editor/ribbon/home/fonts.tsx';
import { MIN_SIZE, type SizeScale, stepSize } from '../editor/ribbon/home/format.ts';

/** What the Font box shows: the theme's fonts as "Calibri (Body)", blank when mixed. */
export function fontBoxText(font: string | undefined): string {
  if (font === undefined) return '';
  if (font === BODY_FONT) return `${font} (Body)`;
  if (font === HEADINGS_FONT) return `${font} (Headings)`;
  return font;
}

export const DOC_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

/** Word's largest size. */
export const MAX_DOC_SIZE = 1638;

const WORD: SizeScale = { sizes: DOC_SIZES, max: MAX_DOC_SIZE };

/** The size after `size`: the next in the list, past it by tens, under it by ones. */
export function stepDocSize(size: number, direction: 1 | -1): number {
  return stepSize(size, direction, WORD);
}

/** A size typed in the Font Size box, when it is one. */
export function parseDocSize(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) return undefined;
  return clampDocSize(Number(trimmed));
}

export function clampDocSize(size: number): number {
  return Math.max(MIN_SIZE, Math.min(MAX_DOC_SIZE, size));
}

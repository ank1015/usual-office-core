// Fitting columns to what their cells show, as the app does (apps/web/src/sheet/gridFit.ts), by
// its rules (inset, slack, least and most widths, the default font), with the text's width
// estimated from its characters: the Worker has no canvas to measure it with.

import type { CellFormat } from '@usual-office/core';

/** A cell's text is inset 4 pixels each side, and its right border takes one more. */
const TEXT_INSET = 9;
/** Room for the rounding between measuring text and laying it out. */
const SLACK = 2;
const MIN_WIDTH = 2;
const MAX_WIDTH = 2000;
export const DEFAULT_COLUMN_WIDTH = 64;
const DEFAULT_FONT_SIZE = 11;

/** About how wide a character is, in ems, in a sans-serif font such as Calibri. */
function em(c: string): number {
  if (/[iljtfI.,:;'|!()[\]\s]/.test(c)) return 0.3;
  if (/[mwMW@%]/.test(c)) return 0.85;
  if (/[A-Z]/.test(c)) return 0.62;
  if (/[0-9$#]/.test(c)) return 0.51;
  // Wide scripts (CJK and the like) take a whole em.
  if (c.codePointAt(0) !== undefined && (c.codePointAt(0) ?? 0) > 0x2e80) return 1;
  return 0.5;
}

/** About how wide `text` is in pixels, in the format's font. */
export function textWidth(text: string, format: CellFormat | undefined): number {
  const pixels = ((format?.fontSize ?? DEFAULT_FONT_SIZE) * 4) / 3;
  let width = 0;
  for (const c of text) width += em(c);
  return width * pixels * (format?.bold === true ? 1.08 : 1);
}

/** The width that fits a column's cells' texts: the widest, as the app fits it. */
export function fitWidth(cells: { text: string; format: CellFormat | undefined }[]): number {
  let fit: number | undefined;
  for (const { text, format } of cells) {
    if (text === '') continue;
    const widest = Math.max(...text.split('\n').map((line) => textWidth(line, format)));
    fit = Math.max(fit ?? 0, Math.ceil(widest) + TEXT_INSET + SLACK);
  }
  if (fit === undefined) return DEFAULT_COLUMN_WIDTH;
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, fit));
}

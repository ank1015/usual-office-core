// How a cell's format shows: its box and its text, as CSS. Every format attribute the engine
// keeps is drawn here, so that a feature that sets one (the toolbar, paste, paint format)
// needs nothing more to show it.

import type { CellFormat, Value } from '@usual-office/core/sheets';
import type { CSSProperties } from 'react';

/** The default font, Excel's: "Calibri (Body)" in the Font box for a cell with none set. */
export const DEFAULT_FONT = 'Calibri';
/** The default size in points. */
export const DEFAULT_FONT_SIZE = 11;

export const GRID_FALLBACK_FONT = '"Helvetica Neue", Arial, sans-serif';

const FALLBACK: Record<string, string> = {
  // Carlito has Calibri's metrics, where Calibri is not installed (src/fonts.css).
  Calibri: `Calibri, Carlito, ${GRID_FALLBACK_FONT}`,
  'Calibri Light': '"Calibri Light", Calibri, Carlito, "Helvetica Neue", Arial, sans-serif',
  Inter: 'Inter, system-ui, sans-serif',
  Georgia: 'Georgia, serif',
  'Times New Roman': '"Times New Roman", Times, serif',
  'Courier New': '"Courier New", Courier, monospace',
};

export function fontStack(family: string) {
  return FALLBACK[family] ?? `"${family}", ${FALLBACK['Calibri']}`;
}

export type CellLook = {
  /** For the cell's box: its fill and how its text sits. */
  box: CSSProperties;
  /** For the text. */
  text: CSSProperties;
  /** The horizontal alignment used, given or by the value's kind. */
  align: 'left' | 'center' | 'right';
  /** How the text fits the cell. Rotated text never overflows into the next cells. */
  wrap: 'overflow' | 'wrap' | 'clip';
};

/** Numbers right, booleans and errors centred, text left: as Sheets aligns by default. */
function naturalAlign(value: Value | undefined): CellLook['align'] {
  if (value === undefined) return 'left';
  if (value.type === 'number') return 'right';
  if (value.type === 'bool' || value.type === 'error') return 'center';
  return 'left';
}

/** The text's padding on each side, in pixels. */
export const TEXT_PADDING = 4;

/** The font size in pixels. */
export function fontPixels(format: CellFormat) {
  return ((format.fontSize ?? DEFAULT_FONT_SIZE) * 4) / 3;
}

/** The height of a line of wrapped or rotated text, in pixels. */
export function lineHeight(format: CellFormat) {
  return Math.round(fontPixels(format) * 1.25);
}

let measure: CanvasRenderingContext2D | null | undefined;
/** The font `measure` was last given: setting one is slow, and the grid measures in one font. */
let measuring = '';

/** How wide the text is drawn in the format's font, in pixels. */
export function textWidth(
  text: string,
  format: CellFormat,
  family = fontStack(format.fontFamily ?? DEFAULT_FONT),
) {
  if (measure === undefined) {
    measure = document.createElement('canvas').getContext('2d');
    // A font that loads is given again, as it was each time before.
    document.fonts?.addEventListener('loadingdone', () => {
      measuring = '';
    });
  }
  if (!measure) return text.length * fontPixels(format) * 0.6;
  const font = `${format.italic === true ? 'italic ' : ''}${format.bold === true ? 600 : 400} ${fontPixels(format)}px ${family}`;
  if (measuring !== font) {
    measure.font = font;
    measuring = font;
  }
  return measure.measureText(text).width;
}

/** The box rotated text takes up: its own size, and the size of its bounding box turned. */
export function rotatedBox(text: string, format: CellFormat, degrees: number) {
  const width = Math.ceil(textWidth(text, format)) + 2 * TEXT_PADDING;
  const height = lineHeight(format);
  const turn = (Math.abs(degrees) * Math.PI) / 180;
  return {
    width,
    height,
    outerWidth: width * Math.cos(turn) + height * Math.sin(turn),
    outerHeight: width * Math.sin(turn) + height * Math.cos(turn),
  };
}

const FLEX = { left: 'flex-start', center: 'center', right: 'flex-end' } as const;

/** `text` is what the cell shows: rotated text is measured to lay out its turned box. */
export function cellLook(
  format: CellFormat | undefined,
  value: Value | undefined,
  text?: string,
  width?: number,
): CellLook {
  const f = format ?? {};
  const align = f.horizontalAlign ?? naturalAlign(value);
  let wrap: CellLook['wrap'] = f.wrap === 'shrink' ? 'clip' : (f.wrap ?? 'overflow');
  const box: CSSProperties = {};
  const style: CSSProperties = {};
  if (f.fillColor !== undefined) box.background = f.fillColor;
  if (f.textColor !== undefined) style.color = f.textColor;
  if (f.fontFamily !== undefined) style.fontFamily = fontStack(f.fontFamily);
  if (f.fontSize !== undefined) style.fontSize = `${f.fontSize}pt`;
  if (f.bold === true) style.fontWeight = 600;
  if (f.italic === true) style.fontStyle = 'italic';
  const lines = [
    f.underline === true || f.doubleUnderline === true ? 'underline' : '',
    f.strikethrough === true ? 'line-through' : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (lines !== '') style.textDecorationLine = lines;
  if (f.doubleUnderline === true) style.textDecorationStyle = 'double';
  if (f.baseline) {
    style.fontSize = `${fontPixels(f) * 0.72}px`;
    style.translate = f.baseline === 'superscript' ? '0 -0.28em' : '0 0.22em';
  }
  if (f.indent && align !== 'center') {
    const inset = TEXT_PADDING + f.indent * 8;
    if (align === 'left') style.paddingLeft = inset;
    else style.paddingRight = inset;
  }
  style.textAlign = align;
  // Vertical alignment: the box is a column; bottom is the default, as in Sheets.
  box.justifyContent =
    f.verticalAlign === 'top' ? 'flex-start' : f.verticalAlign === 'middle' ? 'center' : 'flex-end';
  if (wrap === 'clip') style.textOverflow = 'clip';
  const rotation = f.rotation ?? 0;
  if (rotation === 'vertical') {
    wrap = 'clip';
    box.alignItems = FLEX[align];
    style.writingMode = 'vertical-rl';
    style.textOrientation = 'upright';
    style.letterSpacing = '-0.1em';
    style.lineHeight = `${lineHeight(f)}px`;
    style.paddingBlock = TEXT_PADDING;
  } else if (rotation !== 0) {
    // The text is laid out flat, then turned. Its margins make the box it is laid out in the
    // size of its turned bounding box, so that the cell aligns what is seen.
    wrap = 'clip';
    const turned = rotatedBox(text ?? '', f, rotation);
    box.alignItems = FLEX[align];
    style.width = turned.width;
    style.maxWidth = 'none';
    style.height = turned.height;
    style.lineHeight = `${turned.height}px`;
    style.overflow = 'visible';
    style.textOverflow = 'clip';
    style.marginInline = (turned.outerWidth - turned.width) / 2;
    style.marginBlock = (turned.outerHeight - turned.height) / 2;
    style.transform = `rotate(${-rotation}deg)`;
    style.transformOrigin = 'center';
  } else if (f.wrap === 'shrink' && text && width !== undefined) {
    const available = Math.max(1, width - 2 * TEXT_PADDING - (f.indent ?? 0) * 8);
    const measured = textWidth(text, f);
    if (measured > available) {
      style.fontSize = `${Math.max(1, (fontPixels(f) * (f.baseline ? 0.72 : 1) * available) / measured)}px`;
    }
  } else if (wrap === 'wrap') {
    style.whiteSpace = 'normal';
    style.overflowWrap = 'anywhere';
    style.height = 'auto';
    style.maxHeight = '100%';
    style.lineHeight = `${lineHeight(f)}px`;
  }
  return { box, text: style, align, wrap };
}

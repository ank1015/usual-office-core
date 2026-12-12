// How a cell's format shows: its box and its text, as CSS. Every format attribute the engine
// keeps is drawn here, so that a feature that sets one (the toolbar, paste, paint format)
// needs nothing more to show it.

import type { CellFormat, GradientFill, PatternStyle, Value } from '@usual-office/core/sheets';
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
  /** Where text placed over the cells to its right (a label) sits in the cell's height. */
  label: CSSProperties;
  /** The horizontal alignment used, given or by the value's kind. */
  align: 'left' | 'center' | 'right';
  /** How the text fits the cell. Rotated text never overflows into the next cells. */
  wrap: 'overflow' | 'wrap' | 'clip';
  /** The text as drawn, when not as given: repeated across the cell by fill alignment. */
  shown?: string;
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

// Shared by every editor on the page: measurements of fonts, which are the same in every one.
let measure: CanvasRenderingContext2D | null | undefined;
/** The font `measure` was last given: setting one is slow, and the grid measures in one font. */
let measuring = '';
/** The height of a line in each font, measured once. */
const lineHeights = new Map<string, number>();
/** Whether `document.fonts` is listened to, once for the page. */
let watching = false;

/** A font that loads is measured again, as it was each time before. */
function watchFonts() {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  document.fonts?.addEventListener('loadingdone', () => {
    measuring = '';
    lineHeights.clear();
  });
}

function cssFont(format: CellFormat, family = fontStack(format.fontFamily ?? DEFAULT_FONT)) {
  return `${format.italic === true ? 'italic ' : ''}${format.bold === true ? 600 : 400} ${fontPixels(format)}px ${family}`;
}

/**
 * The height of a line of the format's font, in pixels, as Excel sizes rows: its ascent,
 * descent and line gap (Calibri 11 is 18 pixels, its row 20).
 */
export function fontHeight(format: CellFormat) {
  const font = cssFont(format);
  let height = lineHeights.get(font);
  if (height === undefined) {
    height = Math.ceil(fontPixels(format) * 1.22);
    watchFonts();
    if (typeof document !== 'undefined' && document.body) {
      const probe = document.createElement('div');
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;line-height:normal;font:${font}`;
      probe.textContent = 'Hg';
      document.body.append(probe);
      const measured = probe.getBoundingClientRect().height;
      probe.remove();
      if (measured > 0) height = Math.ceil(measured - 0.01);
    }
    lineHeights.set(font, height);
  }
  return height;
}

/** The height Excel gives a row of a single line in the format: 20 pixels for Calibri 11. */
export function rowHeightFor(format: CellFormat) {
  const raised = format.baseline !== undefined || format.accountingUnderline === true;
  return fontHeight(format) + 2 + (raised ? 2 : 0);
}

/** The height of a line of wrapped or rotated text, in pixels: Excel's row height. */
export function lineHeight(format: CellFormat) {
  return fontHeight(format) + 2;
}

/** How wide the text is drawn in the format's font, in pixels. */
export function textWidth(
  text: string,
  format: CellFormat,
  family = fontStack(format.fontFamily ?? DEFAULT_FONT),
) {
  if (measure === undefined) {
    measure = document.createElement('canvas').getContext('2d');
    watchFonts();
  }
  if (!measure) return text.length * fontPixels(format) * 0.6;
  const font = cssFont(format, family);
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

/**
 * Excel's fill patterns, a tile of them each: a row of pixels a string, `1` drawn in the
 * pattern's colour and `0` in the fill's. Each pattern pixel is a pixel of the sheet.
 */
export const PATTERN_TILES: Record<PatternStyle, string[]> = {
  darkGray: ['0111', '1101'],
  mediumGray: ['10', '01'],
  lightGray: ['1000', '0010'],
  gray125: ['1000', '0000', '0010', '0000'],
  gray0625: ['10000000', '00000000', '00001000', '00000000'],
  darkHorizontal: ['1111', '1111', '0000', '0000'],
  darkVertical: ['1100'],
  darkDown: ['1100', '0110', '0011', '1001'],
  darkUp: ['0011', '0110', '1100', '1001'],
  darkGrid: ['1100', '1100', '0011', '0011'],
  darkTrellis: ['1111', '1100', '1111', '0011'],
  lightHorizontal: ['1111', '0000', '0000', '0000'],
  lightVertical: ['1000'],
  lightDown: ['1000', '0100', '0010', '0001'],
  lightUp: ['0001', '0010', '0100', '1000'],
  lightGrid: ['1111', '1000', '1000', '1000'],
  lightTrellis: ['1000', '0101', '0010', '0101'],
};

// Shared by every editor on the page: kept by the pattern and its colours.
const patternImages = new Map<string, string>();

/** A pattern's tile as an image, drawn in its two colours. */
export function patternImage(style: PatternStyle, color: string, background: string) {
  const key = `${style} ${color} ${background}`;
  let image = patternImages.get(key);
  if (image === undefined) {
    const rows = PATTERN_TILES[style];
    const width = rows[0]?.length ?? 1;
    let dots = '';
    rows.forEach((bits, y) => {
      for (let x = 0; x < bits.length; x++) if (bits[x] === '1') dots += `M${x} ${y}h1v1h-1z`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${rows.length}" shape-rendering="crispEdges"><rect width="${width}" height="${rows.length}" fill="${background}"/><path fill="${color}" d="${dots}"/></svg>`;
    image = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    patternImages.set(key, image);
  }
  return image;
}

/** A gradient fill as CSS: Excel's 0 degrees runs left to right, CSS's bottom to top. */
export function gradientCss(gradient: GradientFill) {
  const stops = gradient.stops
    .map(({ color, position }) => `${color} ${Math.round(position * 1000) / 10}%`)
    .join(', ');
  if (gradient.kind === 'path') {
    const x = (((gradient.left ?? 0) + (gradient.right ?? 0)) / 2) * 100;
    const y = (((gradient.top ?? 0) + (gradient.bottom ?? 0)) / 2) * 100;
    return `radial-gradient(farthest-corner at ${x}% ${y}%, ${stops})`;
  }
  return `linear-gradient(${(gradient.degree ?? 0) + 90}deg, ${stops})`;
}

/**
 * The cell's fill, and the colour that covers the gridlines around it: Excel draws no
 * gridlines on a filled cell's edges.
 */
export function cellFill(format: CellFormat): { box: CSSProperties; edge: string } | undefined {
  const { fillGradient: gradient, fillPattern: pattern, fillColor: color } = format;
  if (gradient) {
    return {
      box: { background: gradientCss(gradient) },
      edge: gradient.stops[0]?.color ?? 'white',
    };
  }
  if (pattern) {
    const background = color ?? '#ffffff';
    const rows = PATTERN_TILES[pattern.style];
    return {
      box: {
        background: `${patternImage(pattern.style, pattern.color, background)} 0 0 / ${rows[0]?.length ?? 1}px ${rows.length}px repeat ${background}`,
        imageRendering: 'pixelated',
      },
      edge: background,
    };
  }
  if (color !== undefined) return { box: { background: color }, edge: color };
}

/** The box's fill over the gridlines around it, in `edge`'s colour. */
export function hideGridlines(box: CSSProperties, edge: string) {
  box.borderRightColor = 'transparent';
  box.borderBottomColor = 'transparent';
  box.boxShadow = `-1px -1px 0 0 ${edge}`;
}

/** The text repeated to fill the cell, in whole copies, as Excel's Fill alignment draws it. */
function filled(text: string, format: CellFormat, width: number) {
  const one = textWidth(text, format);
  if (one <= 0 || text === '') return text;
  const room = width - 2 * TEXT_PADDING - 1;
  return text.repeat(Math.max(1, Math.min(500, Math.floor(room / one))));
}

/** `text` is what the cell shows: rotated text is measured to lay out its turned box. */
export function cellLook(
  format: CellFormat | undefined,
  value: Value | undefined,
  text?: string,
  width?: number,
): CellLook {
  const f = format ?? {};
  const horizontal = f.horizontalAlign;
  const align: CellLook['align'] =
    horizontal === 'left' || horizontal === 'center' || horizontal === 'right'
      ? horizontal
      : horizontal === undefined
        ? naturalAlign(value)
        : 'left';
  const vertical = f.verticalAlign;
  // Justified and distributed text wraps, as in Excel.
  const spread =
    horizontal === 'justify' ||
    horizontal === 'distributed' ||
    vertical === 'justify' ||
    vertical === 'distributed';
  let wrap: CellLook['wrap'] =
    f.wrap === 'shrink' || horizontal === 'fill'
      ? 'clip'
      : spread
        ? 'wrap'
        : f.wrap === 'clip' || f.wrap === 'wrap'
          ? f.wrap
          : 'overflow';
  const box: CSSProperties = {};
  const style: CSSProperties = {};
  const fill = cellFill(f);
  if (fill) {
    Object.assign(box, fill.box);
    hideGridlines(box, fill.edge);
  }
  if (f.textColor !== undefined) style.color = f.textColor;
  if (f.fontFamily !== undefined) style.fontFamily = fontStack(f.fontFamily);
  if (f.fontSize !== undefined) style.fontSize = `${f.fontSize}pt`;
  if (f.bold === true) style.fontWeight = 600;
  if (f.italic === true) style.fontStyle = 'italic';
  // A larger or other font has its own line, so that it is not cut off.
  if (f.fontSize !== undefined || f.fontFamily !== undefined) {
    style.lineHeight = `${Math.max(19, fontHeight(f) + 1)}px`;
  }
  const accounting = f.accountingUnderline === true;
  const lines = [
    !accounting && (f.underline === true || f.doubleUnderline === true) ? 'underline' : '',
    f.strikethrough === true ? 'line-through' : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (lines !== '') style.textDecorationLine = lines;
  if (f.doubleUnderline === true && !accounting) style.textDecorationStyle = 'double';
  if (accounting && (f.underline === true || f.doubleUnderline === true)) {
    // An accounting underline runs under the whole cell, below the text's descenders.
    const line = 'linear-gradient(currentColor, currentColor)';
    const double = f.doubleUnderline === true;
    style.backgroundImage = double ? `${line}, ${line}` : line;
    style.backgroundRepeat = 'no-repeat';
    style.backgroundSize = double
      ? 'calc(100% - 4px) 1px, calc(100% - 4px) 1px'
      : 'calc(100% - 4px) 1px';
    style.backgroundPosition = double
      ? '2px calc(100% - 3px), 2px calc(100% - 1px)'
      : '2px calc(100% - 1px)';
    if (width !== undefined) style.minWidth = width;
  }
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
  if (horizontal === 'justify') style.textAlign = 'justify';
  if (horizontal === 'distributed') {
    // Its words spread across the cell; a single word is centred.
    const words = (text ?? '').trim().split(/\s+/).length;
    style.textAlign = words > 1 ? 'justify' : 'center';
    style.textAlignLast = words > 1 ? 'justify' : 'center';
  }
  // Vertical alignment: the box is a column; bottom is the default, as in Excel.
  box.justifyContent =
    vertical === 'middle'
      ? 'center'
      : vertical === undefined || vertical === 'bottom'
        ? 'flex-end'
        : 'flex-start';
  const label: CSSProperties =
    vertical === 'middle'
      ? {
          top: '50%',
          bottom: 'auto',
          translate: `0 calc(-50%${f.baseline === 'superscript' ? ' - 0.28em' : f.baseline === 'subscript' ? ' + 0.22em' : ''})`,
        }
      : vertical === undefined || vertical === 'bottom'
        ? { top: 'auto', bottom: 0 }
        : { top: 0, bottom: 'auto' };
  if (wrap === 'clip') style.textOverflow = 'clip';
  let shown: string | undefined;
  const rotation = f.rotation ?? 0;
  if (rotation === 'vertical') {
    // Stacked letters, a row's height apart; what does not fit is cut off at the far end.
    wrap = 'clip';
    box.alignItems = FLEX[align];
    box.overflow = 'clip';
    box.overflowClipMargin = 2;
    style.writingMode = 'vertical-rl';
    style.textOrientation = 'upright';
    style.letterSpacing = `${lineHeight(f) - fontPixels(f)}px`;
    style.lineHeight = `${lineHeight(f)}px`;
    style.paddingBlock = TEXT_PADDING / 2;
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
  } else if (f.wrap === 'shrink' && text && width !== undefined && !spread) {
    const available = Math.max(1, width - 2 * TEXT_PADDING - (f.indent ?? 0) * 8);
    const measured = textWidth(text, f);
    if (measured > available) {
      style.fontSize = `${Math.max(1, (fontPixels(f) * (f.baseline ? 0.72 : 1) * available) / measured)}px`;
    }
  } else if (horizontal === 'fill' && text && width !== undefined) {
    shown = filled(text, f, width);
  } else if (wrap === 'wrap') {
    style.whiteSpace = 'normal';
    style.overflowWrap = 'anywhere';
    style.height = 'auto';
    style.maxHeight = '100%';
    style.lineHeight = `${lineHeight(f)}px`;
  }
  return shown === undefined
    ? { box, text: style, label, align, wrap }
    : { box, text: style, label, align, wrap, shown };
}

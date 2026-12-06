// CSS values the Design pane reads and writes (CANVAS-EDIT-013 to -018): size modes, lengths,
// spacing, auto layout alignment, colours, shadows and blurs. Pure: no DOM.

export type Styles = Record<string, string | null>;
export type Axis = 'width' | 'height';
export type SizeMode = 'fixed' | 'fill' | 'hug' | 'auto';

export function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

// ---------------------------------------------------------------------------------------------
// Lengths

/**
 * A typed length: `''` clears (null), a bare number is pixels, a number with a unit, `auto`
 * (when allowed) and `var(--x)` stay. `undefined` when it is not a length.
 */
export function lengthValue(
  typed: string,
  options: { negative?: boolean; auto?: boolean; min?: number } = {},
): string | null | undefined {
  const text = typed.trim();
  if (text === '') return null;
  if (/^var\(--[\w-]+\)$/.test(text)) return text;
  if (text === 'auto') return options.auto ? 'auto' : undefined;
  const m = /^(-?\d*\.?\d+)\s*(px|%|em|rem|vw|vh|pt|ch)?$/i.exec(text);
  if (!m) return undefined;
  let n = Number.parseFloat(m[1] ?? '');
  if (!Number.isFinite(n)) return undefined;
  if (n < 0 && !options.negative) n = 0;
  if (options.min !== undefined && n < options.min) n = options.min;
  return `${round2(n)}${(m[2] ?? 'px').toLowerCase()}`;
}

/** A pixel length's number, or null when the value is not in pixels. */
export function pxOf(value: string | null | undefined): number | null {
  const m = /^(-?\d*\.?\d+)px$/.exec((value ?? '').trim());
  return m ? Number.parseFloat(m[1] ?? '') : null;
}

// ---------------------------------------------------------------------------------------------
// Size (CANVAS-EDIT-013)

const FILL = /^(100%|calc\(100% - \d*\.?\d+px\))$/;

/** The mode an axis's specified value shows. On the flex main axis, a grow above 0 is fill. */
export function sizeMode(value: string | undefined, flexMain = false, flexGrow = 0): SizeMode {
  if (flexMain && flexGrow > 0) return 'fill';
  const v = (value ?? '').trim();
  if (v === '' || v === 'auto') return 'auto';
  if (/^(fit-content|max-content|min-content)$/.test(v)) return 'hug';
  if (FILL.test(v)) return 'fill';
  return 'fixed';
}

const FIXED_ON_MAIN: Styles = { 'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto' };

/**
 * The styles a mode writes on an axis. `px` is the fixed size; `edges` the content box's padding
 * and border along the axis, for fill.
 */
export function sizeStyles(
  axis: Axis,
  mode: SizeMode,
  options: { px?: number; flexMain?: boolean; edges?: number; contentBox?: boolean } = {},
): Styles {
  const main = options.flexMain === true;
  switch (mode) {
    case 'fixed':
      return {
        [axis]: `${round2(Math.max(0, options.px ?? 0))}px`,
        ...(main ? FIXED_ON_MAIN : {}),
      };
    case 'fill': {
      if (main)
        return {
          [axis]: 'auto',
          'flex-grow': '1',
          'flex-shrink': '1',
          'flex-basis': '0px',
          [`min-${axis}`]: '0px',
        };
      const edges = options.contentBox ? round2(options.edges ?? 0) : 0;
      return { [axis]: edges > 0 ? `calc(100% - ${edges}px)` : '100%' };
    }
    case 'hug':
      return { [axis]: 'fit-content' };
    case 'auto':
      return { [axis]: 'auto', ...(main ? FIXED_ON_MAIN : {}) };
  }
}

/** Keep ratio turned on: `aspect-ratio: W / H`, and `auto` on each axis that is not fill. */
export function ratioOn(
  width: number,
  height: number,
  modes: { width: SizeMode; height: SizeMode },
): Styles {
  const out: Styles = { 'aspect-ratio': `${round2(width)} / ${round2(height)}` };
  // One axis stays the size: the height follows unless the width fills.
  if (modes.height !== 'fill') out['height'] = 'auto';
  else if (modes.width !== 'fill') out['width'] = 'auto';
  return out;
}

/** Keep ratio turned off: `aspect-ratio: auto`, and auto or hug axes fixed at their size. */
export function ratioOff(
  size: { width: number; height: number },
  modes: { width: SizeMode; height: SizeMode },
): Styles {
  const out: Styles = { 'aspect-ratio': 'auto' };
  for (const axis of ['width', 'height'] as const) {
    if (modes[axis] === 'auto' || modes[axis] === 'hug') out[axis] = `${round2(size[axis])}px`;
  }
  return out;
}

/** The ratio an `aspect-ratio` value gives, the natural one for `auto N / M` when there is one. */
export function ratioOf(value: string, natural: number | null = null): number | null {
  const v = value.trim();
  if (v === 'auto') return natural;
  const auto = v.startsWith('auto');
  if (auto && natural) return natural;
  const m = /(\d*\.?\d+)\s*(?:\/\s*(\d*\.?\d+))?/.exec(v);
  if (!m) return null;
  const w = Number.parseFloat(m[1] ?? '');
  const h = m[2] === undefined ? 1 : Number.parseFloat(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}

/** A typed size with Keep ratio on: the other axis follows (fixed) or is `auto`. */
export function ratioSize(axis: Axis, px: number, ratio: number, otherMode: SizeMode): Styles {
  const other: Axis = axis === 'width' ? 'height' : 'width';
  const size = `${round2(Math.max(0, px))}px`;
  if (otherMode === 'fixed') {
    const follow = axis === 'width' ? px / ratio : px * ratio;
    return { [axis]: size, [other]: `${round2(Math.max(0, follow))}px` };
  }
  return { [axis]: size, [other]: 'auto' };
}

// ---------------------------------------------------------------------------------------------
// Spacing (CANVAS-EDIT-015)

export type Sides = [number, number, number, number];
export type SidePart = 'all' | 'vertical' | 'horizontal' | 'top' | 'right' | 'bottom' | 'left';

/** The shortest form that holds four sides: one, two (vertical, horizontal) or four values. */
export function spacingForm(sides: Sides): number[] {
  const [t, r, b, l] = sides;
  if (t === r && r === b && b === l) return [t];
  if (t === b && r === l) return [t, r];
  return [...sides];
}

/** The longhands a spacing part writes. */
export function spacingStyles(
  property: 'padding' | 'margin',
  part: SidePart,
  value: string | null,
): Styles {
  const sides =
    part === 'all'
      ? ['top', 'right', 'bottom', 'left']
      : part === 'vertical'
        ? ['top', 'bottom']
        : part === 'horizontal'
          ? ['left', 'right']
          : [part];
  const out: Styles = {};
  for (const side of sides) out[`${property}-${side}`] = value;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Auto layout (CANVAS-EDIT-014)

export interface FlexAxes {
  /** Whether the main axis runs across the screen. */
  horizontal: boolean;
  /** Whether the main axis's start is at the right (or bottom). */
  mainReversed: boolean;
  /** Whether the cross axis's start is at the right (or bottom). */
  crossReversed: boolean;
}

/** How a flex box's axes lie on screen, from its direction, writing mode and `direction`. */
export function flexAxes(
  flexDirection: string,
  writingMode = 'horizontal-tb',
  direction = 'ltr',
): FlexAxes {
  const row = flexDirection.startsWith('row');
  const reverse = flexDirection.endsWith('-reverse');
  const verticalWriting = writingMode.startsWith('vertical') || writingMode.startsWith('sideways');
  const rtl = direction === 'rtl';
  // The inline axis: across for horizontal writing, down for vertical.
  const inlineReversed = verticalWriting ? false : rtl;
  const blockReversed = verticalWriting ? writingMode.endsWith('-rl') : false;
  if (row) {
    return {
      horizontal: !verticalWriting,
      mainReversed: inlineReversed !== reverse,
      crossReversed: blockReversed,
    };
  }
  return {
    horizontal: verticalWriting,
    mainReversed: blockReversed !== reverse,
    crossReversed: inlineReversed,
  };
}

const EDGE = ['flex-start', 'center', 'flex-end'] as const;

/** The 3 × 3 cell (column, row on screen, 0–2) as `justify-content` and `align-items`. */
export function alignmentStyles(
  column: number,
  row: number,
  axes: FlexAxes,
  justify?: string,
): Styles {
  const mainCell = axes.horizontal ? column : row;
  const crossCell = axes.horizontal ? row : column;
  const main = axes.mainReversed ? 2 - mainCell : mainCell;
  const cross = axes.crossReversed ? 2 - crossCell : crossCell;
  const out: Styles = { 'align-items': EDGE[cross] ?? 'flex-start' };
  // A space-* distribution is left alone.
  if (!justify?.startsWith('space-')) out['justify-content'] = EDGE[main] ?? 'flex-start';
  return out;
}

function edgeIndex(value: string): number {
  if (value === 'center') return 1;
  if (/^(flex-end|end|right)$/.test(value)) return 2;
  return 0;
}

/** The cell a box's `justify-content` and `align-items` show, as [column, row]. */
export function alignmentCell(
  justify: string,
  alignItems: string,
  axes: FlexAxes,
): [number, number] {
  let main = edgeIndex(justify);
  let cross = edgeIndex(alignItems);
  if (axes.mainReversed) main = 2 - main;
  if (axes.crossReversed) cross = 2 - cross;
  return axes.horizontal ? [main, cross] : [cross, main];
}

// ---------------------------------------------------------------------------------------------
// Colours (CANVAS-EDIT-017)

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** `#rgb`, `#rrggbb(aa)`, `rgb()` and `rgba()`; null for anything else. */
export function parseColor(value: string): Rgba | null {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (hex) {
    let h = hex[1] ?? '';
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? round2(n(6) / 255) : 1 };
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
    v,
  );
  if (fn) {
    const alpha = fn[4];
    const a =
      alpha === undefined
        ? 1
        : alpha.endsWith('%')
          ? Number.parseFloat(alpha) / 100
          : Number.parseFloat(alpha);
    return {
      r: Math.round(Number.parseFloat(fn[1] ?? '0')),
      g: Math.round(Number.parseFloat(fn[2] ?? '0')),
      b: Math.round(Number.parseFloat(fn[3] ?? '0')),
      a: round2(a),
    };
  }
  if (v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  return null;
}

const hex2 = (n: number) =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');

/** `#rrggbb`, or `#rrggbbaa` when there is alpha. */
export function hexOf(c: Rgba): string {
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${c.a < 1 ? hex2(c.a * 255) : ''}`;
}

/** A fill as written: hex, or `rgba(…)` with alpha. */
export function writeColor(c: Rgba): string {
  return c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${round2(c.a)})` : hexOf(c);
}

/** A colour in another space keeps it: only its alpha changes. */
export function withAlpha(colour: string, alpha: number): string {
  const parsed = parseColor(colour);
  if (parsed) return writeColor({ ...parsed, a: round2(alpha) });
  return `rgb(from ${colour} r g b / ${round2(alpha)})`;
}

// ---------------------------------------------------------------------------------------------
// Effects (CANVAS-EDIT-018)

export interface Shadow {
  inset: boolean;
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: string;
}

export const NEW_SHADOW: Shadow = {
  inset: false,
  x: 0,
  y: 4,
  blur: 4,
  spread: 0,
  color: '#00000040',
};

/** Splits a list at top-level commas. */
function splitList(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = value.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/** A `box-shadow` (computed or written) as its entries. */
export function parseShadows(value: string): Shadow[] {
  if (!value || value.trim() === 'none') return [];
  return splitList(value).map((part) => {
    const colorMatch =
      /(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b|hsla?\([^)]*\)|oklch\([^)]*\)|var\([^)]*\))/i.exec(part);
    const color = colorMatch ? (colorMatch[1] ?? '') : 'currentcolor';
    const rest = colorMatch ? part.replace(colorMatch[0], ' ') : part;
    const inset = /\binset\b/.test(rest);
    const lengths = rest
      .replace(/\binset\b/, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => Number.parseFloat(n) || 0);
    const parsed = parseColor(color);
    return {
      inset,
      x: lengths[0] ?? 0,
      y: lengths[1] ?? 0,
      blur: lengths[2] ?? 0,
      spread: lengths[3] ?? 0,
      color: parsed ? hexOf(parsed) : color,
    };
  });
}

export function writeShadows(shadows: readonly Shadow[]): string | null {
  if (shadows.length === 0) return null;
  return shadows
    .map(
      (s) =>
        `${s.inset ? 'inset ' : ''}${round2(s.x)}px ${round2(s.y)}px ${round2(Math.max(0, s.blur))}px ${round2(s.spread)}px ${s.color}`,
    )
    .join(', ');
}

/** The `blur()` of a `filter` or `backdrop-filter`, in px, or null. */
export function blurOf(value: string): number | null {
  const m = /\bblur\(\s*(-?\d*\.?\d+)px\s*\)/.exec(value);
  return m ? Number.parseFloat(m[1] ?? '0') : null;
}

/** Sets or removes the `blur()` of a filter list, keeping its other functions. */
export function withBlur(value: string, px: number | null): string | null {
  const rest = value.trim() === 'none' ? '' : value.replace(/\s*\bblur\([^)]*\)/g, '').trim();
  const out = px === null ? rest : `${rest} blur(${round2(Math.max(0, px))}px)`.trim();
  return out === '' ? null : out;
}

/**
 * A colour as a colour field shows it: the hex without alpha and the opacity in percent; none
 * for a transparent colour. Colours this module does not parse show as they are.
 */
export function colorParts(value: string | undefined | 'mixed'): {
  color: string | undefined | 'mixed';
  opacity: number | 'mixed' | undefined;
} {
  if (value === 'mixed') return { color: 'mixed', opacity: 'mixed' };
  if (value === undefined || value.trim() === '' || value === 'none')
    return { color: undefined, opacity: undefined };
  const c = parseColor(value);
  if (!c) return { color: value, opacity: undefined };
  if (c.a === 0) return { color: undefined, opacity: undefined };
  return { color: hexOf({ ...c, a: 1 }), opacity: Math.round(c.a * 100) };
}

/** A picked colour, keeping the alpha the old one had. */
export function pickedColor(picked: string, old: string | undefined | 'mixed'): string {
  const c = old === undefined || old === 'mixed' ? null : parseColor(old);
  return c && c.a > 0 && c.a < 1 ? withAlpha(picked, c.a) : picked;
}

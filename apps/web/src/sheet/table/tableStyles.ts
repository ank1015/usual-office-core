import type { TableStylePreset } from '@usual-office/core/sheets';

/** The six Office theme accents used by the workbook, in gallery order. */
const ACCENTS = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'];
const WHITE = '#ffffff',
  BLACK = '#000000';

export function presetColor({ family, index }: TableStylePreset) {
  // The last three Dark styles pair two successive accents.
  const slot = family === 'dark' && index > 8 ? 1 + 2 * (index - 9) : (index - 1) % 7;
  return slot === 0 ? BLACK : (ACCENTS[slot - 1] ?? BLACK);
}

export function presetName(preset: TableStylePreset) {
  return `${preset.family[0]?.toUpperCase()}${preset.family.slice(1)} ${preset.index}`;
}

/** OOXML theme tints scale HSL luminance towards white or black. */
function tint(color: string, percent: number) {
  return `hsl(from ${color} h s calc(l * ${1 - Math.abs(percent) / 100} + ${Math.max(0, percent)}))`;
}

export function tablePalette(preset: TableStylePreset | undefined, accent: string, clear = false) {
  const p = {
    header: accent,
    headerText: WHITE,
    headerBold: true,
    headerRule: '',
    body: WHITE,
    text: BLACK,
    band: `color-mix(in srgb, ${accent} 12%, white)`,
    total: WHITE,
    totalText: BLACK,
    totalRule: '3px double ' + accent,
    column: '',
    columnText: '',
    grid: '',
    horizontal: '',
    stripeRule: '',
    outline: '',
    outlineSides: false,
    edgeRule: '',
  };
  if (clear)
    return {
      ...p,
      header: WHITE,
      headerText: BLACK,
      headerBold: false,
      band: WHITE,
      totalRule: '',
    };
  if (!preset) return p;
  const group = Math.floor((preset.index - 1) / 7);
  const neutral = (preset.index - 1) % 7 === 0;
  const pale = neutral ? '#d9d9d9' : tint(accent, 80);
  const stripe = neutral ? '#a6a6a6' : tint(accent, 60);
  const edge = neutral ? BLACK : tint(accent, 40);
  p.band = pale;
  if (preset.family === 'light') {
    p.outline = accent;
    p.outlineSides = group !== 0;
    if (group === 1) {
      p.band = WHITE;
      p.stripeRule = accent;
    } else {
      p.header = WHITE;
      p.headerText = p.text = group === 0 && !neutral ? tint(accent, -25) : BLACK;
      p.totalText = p.text;
      p.headerRule = `${group === 0 ? 1 : 2}px solid ${accent}`;
      if (group === 0) p.totalRule = '1px solid ' + accent;
      else p.grid = accent;
    }
  } else if (preset.family === 'medium') {
    if (group === 0) {
      p.horizontal = p.outline = edge;
      p.outlineSides = true;
    }
    if (group === 1) {
      p.body = pale;
      p.band = stripe;
      p.grid = WHITE;
      p.total = p.column = accent;
      p.totalText = p.columnText = WHITE;
      p.headerRule = p.totalRule = '3px solid white';
    }
    if (group === 2) {
      p.band = '#d9d9d9';
      p.column = accent;
      p.columnText = WHITE;
      p.outline = BLACK;
      p.headerRule = '2px solid black';
      p.totalRule = '3px double black';
      if (neutral) {
        p.grid = BLACK;
        p.outlineSides = true;
      }
    }
    if (group === 3) {
      p.header = p.body = p.total = pale;
      p.band = stripe;
      p.headerText = BLACK;
      p.outline = p.grid = edge;
      p.outlineSides = true;
      p.totalRule = '2px solid ' + accent;
    }
  } else if (group === 0) {
    p.header = BLACK;
    p.body = neutral ? '#737373' : accent;
    p.text = p.totalText = p.columnText = WHITE;
    p.total = neutral ? '#262626' : tint(accent, -50);
    p.band = p.column = neutral ? '#404040' : tint(accent, -25);
    p.headerRule = p.totalRule = p.edgeRule = '2px solid white';
  } else {
    p.header = preset.index === 8 ? BLACK : (ACCENTS[(preset.index - 9) * 2 + 1] ?? BLACK);
    p.headerBold = false;
    p.body = p.total = pale;
    p.band = stripe;
    p.totalRule = '3px double black';
  }
  return p;
}

// The Bullet Library and the Numbering Library (DOCS-PARA-001): what their menus offer, and how
// a number is shown in a format, for the Numbering Library's tiles. A paragraph's own label is
// the engine's (`label`, DOCS-MODEL-002).

import type {
  ListNumbering,
  ListLevel,
  NumberingFormat,
  ParagraphList,
} from '@usual-office/core/docs';

/** The Bullet Library's bullets, in Word for the web's order (rows of six). */
export const BULLETS = [
  '•',
  '○',
  '▪',
  '▫',
  '★',
  '→',
  '+',
  '−',
  '♦',
  '◊',
  '❖',
  '➢',
  '☺',
  '☹',
  '✓',
  '✗',
  '❑',
];

/** The Numbering Library's formats, in its order. */
export const NUMBER_FORMATS: NumberingFormat[] = [
  'I.',
  'A.',
  '1.',
  'a.',
  'i.',
  'I)',
  'A)',
  '1)',
  'a)',
  'i)',
  '(I)',
  '(A)',
  '(1)',
  '(a)',
  '(i)',
];

const ROMAN: [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];

function roman(n: number): string {
  let left = n;
  let text = '';
  for (const [value, digits] of ROMAN) {
    while (left >= value) {
      text += digits;
      left -= value;
    }
  }
  return text;
}

/** a to z, then aa to zz, as Word counts in letters. */
function letters(n: number): string {
  const letter = String.fromCharCode(97 + ((n - 1) % 26));
  return letter.repeat(Math.floor((n - 1) / 26) + 1);
}

/** The number `n` (from 1) as a format shows it: `3` in `(a)` is `(c)`, in `I.` is `III.`. */
export function numberLabel(format: string, n: number): string {
  return format.replace(/[1aAiI]/, (kind) => {
    if (kind === '1') return String(n);
    if (kind === 'a') return letters(n);
    if (kind === 'A') return letters(n).toUpperCase();
    if (kind === 'i') return roman(n);
    return roman(n).toUpperCase();
  });
}

export type ListPreset = 'outline' | 'alternating' | 'bullets';

export function listDefinition(
  id: string,
  preset: ListPreset,
  initial?: ParagraphList,
  start = 1,
): ListNumbering {
  const levels = Array.from({ length: 9 }, (_, level): ListLevel => {
    const indentLeft = 36 * (level + 1);
    const indentFirst = -18;
    const list: ParagraphList =
      initial?.level === level
        ? initial
        : preset === 'bullets'
          ? { kind: 'bullet', level }
          : {
              kind: 'number',
              level,
              format:
                preset === 'outline' ? '1.' : ((['1)', 'a)', 'i)'] as const)[level % 3] ?? '1)'),
            };
    const format =
      list.kind === 'number'
        ? (list.format ?? (['1.', 'a.', 'i.'] as const)[level % 3] ?? '1.')
        : undefined;
    const pattern =
      list.kind === 'bullet'
        ? (list.bullet ?? ['•', '○', '▪'][level % 3] ?? '•')
        : preset === 'outline' && !initial
          ? Array.from({ length: level + 1 }, (unused, i) => '%' + (i + 1)).join('.') + '.'
          : (format ?? '1.').replace(/[1aAiI]/, '%' + (level + 1));
    return {
      list,
      pattern,
      start: level === (initial?.level ?? 0) ? start : 1,
      indentLeft,
      indentFirst,
    };
  });
  return { id, levels };
}

import { DEFAULT_FONT, fontStack } from '../../fonts.ts';
import type { MenuEntry } from '../menu.tsx';

export const BODY_FONT = DEFAULT_FONT;
export const HEADINGS_FONT = 'Calibri Light';

const BUNDLED_FONTS = ['Calibri', 'Carlito', 'Inter', 'Segoe UI', 'Selawik'];
const COMMON_FONTS = [
  'American Typewriter',
  'Andale Mono',
  'Aptos',
  'Aptos Display',
  'Aptos Mono',
  'Aptos Narrow',
  'Aptos Serif',
  'Arial',
  'Arial Black',
  'Arial Narrow',
  'Arial Rounded MT Bold',
  'Avenir',
  'Avenir Next',
  'Baskerville',
  'Book Antiqua',
  'Bookman Old Style',
  'Bradley Hand',
  'Calibri Light',
  'Cambria',
  'Candara',
  'Century Gothic',
  'Charter',
  'Cochin',
  'Comic Sans MS',
  'Consolas',
  'Constantia',
  'Copperplate',
  'Corbel',
  'Courier',
  'Courier New',
  'Didot',
  'Futura',
  'Garamond',
  'Geneva',
  'Georgia',
  'Gill Sans',
  'Helvetica',
  'Helvetica Neue',
  'Hoefler Text',
  'Impact',
  'Liberation Mono',
  'Liberation Sans',
  'Liberation Serif',
  'Lucida Grande',
  'Lucida Sans Unicode',
  'Menlo',
  'Monaco',
  'Montserrat',
  'Noto Sans',
  'Noto Serif',
  'Optima',
  'Palatino',
  'Palatino Linotype',
  'Papyrus',
  'Roboto',
  'Rockwell',
  'Segoe Print',
  'Tahoma',
  'Times',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
];

let available: string[] | undefined;
let recent: string[] = [];

export function rememberFont(font: string) {
  recent = [font, ...recent.filter((name) => name !== font)].slice(0, 6);
}

function installedFonts(): string[] {
  if (available) return available;
  const canvas = document.createElement('canvas').getContext('2d');
  const sample = 'Wmwii0123569@%&';
  const widths = (family: string) => {
    if (!canvas) return 0;
    canvas.font = `48px ${family}`;
    return canvas.measureText(sample).width;
  };
  const fallbacks = ['monospace', 'serif', 'sans-serif'];
  const base = fallbacks.map(widths);
  const local = COMMON_FONTS.filter((font) => {
    const name = JSON.stringify(font);
    // check() can also be true for a missing font. Test whether it changes fallback metrics.
    return (
      document.fonts.check(`48px ${name}`, sample) &&
      fallbacks.some((fallback, i) => widths(`${name}, ${fallback}`) !== base[i])
    );
  });
  return (available = [...BUNDLED_FONTS, ...local].toSorted((a, b) => a.localeCompare(b)));
}

export function fontListEntries(
  isCurrent: (family: string) => boolean,
  onPick: (family: string) => void,
  query = '',
): MenuEntry[] {
  function section(title: string, fonts: readonly (readonly [string, string?])[]): MenuEntry[] {
    const items = fonts.filter(([name, note]) =>
      [name, note].some((value) => value?.toLowerCase().includes(query.toLowerCase().trim())),
    );
    if (items.length === 0) return [];
    return [
      { type: 'heading', label: title },
      ...items.map(([name, note]) => ({
        label: name,
        ariaLabel: note ? `${name} (${note})` : name,
        note,
        checked: isCurrent(name),
        style: { fontFamily: fontStack(name) },
        run: () => onPick(name),
      })),
    ];
  }
  const entries = [
    ...section('Theme Fonts', [
      [HEADINGS_FONT, 'Headings'],
      [BODY_FONT, 'Body'],
    ]),
    ...section(
      'Most Recently Used',
      recent.map((name) => [name]),
    ),
    ...section(
      'All Fonts',
      installedFonts().map((name) => [name]),
    ),
  ];
  return entries.length ? entries : [{ type: 'heading', label: 'No matching fonts' }];
}

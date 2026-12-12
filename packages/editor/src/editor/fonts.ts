import { cssFontName } from '../doc/font.ts';

export const DEFAULT_FONT = 'Calibri';
/** The default size in points. */
export const DEFAULT_FONT_SIZE = 11;

const substitutes: Record<string, [string, string]> = {
  cambria: ['Caladea', 'Georgia, serif'],
  calibri: ['Carlito', 'sans-serif'],
  'calibri light': ['Carlito', 'sans-serif'],
  arial: ['Arimo', '"Liberation Sans", sans-serif'],
  'arial black': ['Arimo', 'Arial, sans-serif'],
  'times new roman': ['Tinos', '"Liberation Serif", Times, serif'],
  'courier new': ['Cousine', '"Liberation Mono", Courier, monospace'],
  georgia: ['Gelasio', 'serif'],
  aptos: ['Carlito', 'sans-serif'],
  'aptos display': ['Carlito', 'sans-serif'],
  'segoe ui': ['Selawik', 'sans-serif'],
};

export function fontStack(family: string) {
  const fallback = substitutes[family.toLowerCase()];
  return cssFontName(family) + ', ' + (fallback ? fallback.join(', ') : 'sans-serif');
}

export function documentFontRequests(families: Iterable<string>) {
  scheduleFontProbe();
  return Array.from(families, (family) => {
    const key = family.toLowerCase();
    return isFontInstalled(family) ? family : (substitutes[key]?.[0] ?? family);
  });
}

export function wordFontWeight(family: string, bold?: boolean) {
  return family.toLowerCase() === 'arial black' ? 900 : bold ? 700 : 400;
}

const BUNDLED_FONTS = ['Calibri', 'Carlito', 'Inter', 'Segoe UI', 'Selawik'];
const BUNDLED_LOWER = new Set(BUNDLED_FONTS.map((f) => f.toLowerCase()));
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

const SAMPLE = 'Wmwii0123569@%&';
const FALLBACKS = ['monospace', 'serif', 'sans-serif'] as const;

// Shared by every editor on the page: which fonts this device has, measured once.
let probeCtx: CanvasRenderingContext2D | null | undefined;
let baseWidths: number[] | undefined;
const probed = new Map<string, boolean>();
let available: string[] | undefined;
let probeScheduled = false;

function measureWidth(family: string): number {
  if (probeCtx === undefined) {
    probeCtx =
      typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  }
  if (!probeCtx) return 0;
  probeCtx.font = `48px ${family}`;
  return probeCtx.measureText(SAMPLE).width;
}

function fallbackBaseWidths(): number[] {
  return (baseWidths ??= FALLBACKS.map(measureWidth));
}

/** Fast, cached single-family availability check (avoids probing all 68 fonts on document open). */
export function isFontInstalled(family: string): boolean {
  const key = family.toLowerCase();
  if (BUNDLED_LOWER.has(key)) return true;
  const cached = probed.get(key);
  if (cached !== undefined) return cached;
  if (typeof document === 'undefined') return false;
  const name = JSON.stringify(family);
  const base = fallbackBaseWidths();
  const present =
    document.fonts.check(`48px ${name}`, SAMPLE) &&
    FALLBACKS.some((fallback, i) => measureWidth(`${name}, ${fallback}`) !== base[i]);
  probed.set(key, present);
  return present;
}

function warmInstalledFonts(): void {
  void installedFonts();
}

/** Schedules the full 68-family font scan during browser idle so initial document open never stalls. */
export function scheduleFontProbe(): void {
  if (available || probeScheduled || typeof window === 'undefined') return;
  probeScheduled = true;
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(warmInstalledFonts, { timeout: 2000 });
  } else {
    setTimeout(warmInstalledFonts, 200);
  }
}

export function installedFonts(): string[] {
  if (available) return available;
  const local = COMMON_FONTS.filter((font) => isFontInstalled(font));
  return (available = [...BUNDLED_FONTS, ...local].toSorted((a, b) => a.localeCompare(b)));
}

export function isBundledFont(family: string) {
  return family === 'calibri light' || BUNDLED_LOWER.has(family);
}

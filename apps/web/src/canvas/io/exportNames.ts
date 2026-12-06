// The export's arithmetic and names (CANVAS-IO-003, -004): scales as typed, the limits an image
// is fitted to, and the files' names. Adapted from doop `shared/exportScale.ts`.

export type ExportFormat = 'png' | 'jpg' | 'svg' | 'pdf' | 'html';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['png', 'jpg', 'svg', 'pdf', 'html'];

export const SCALE_PRESETS = [0.5, 1, 2, 3, 4] as const;
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
export const DEFAULT_SCALE = 2;
export const MAX_SIDE = 16_384;
export const MAX_PIXELS = 64_000_000;
/** The most frames one PDF holds (CANVAS-IO-003, -006). */
export const MAX_PDF_FRAMES = 40;
/** A PDF page's longest side, in CSS px (CANVAS-IO-006). */
export const MAX_PDF_SIDE = 19_200;

/**
 * A scale as typed: `2`, `"1.5"`, `"1.5x"`, `"3×"`, `"0,5"`; kept to two decimals, or null when
 * it is not a number from 0.1 to 4.
 */
export function parseScale(raw: unknown): number | null {
  const text =
    typeof raw === 'number'
      ? String(raw)
      : typeof raw === 'string'
        ? raw.trim().replace(',', '.')
        : '';
  const match = /^(\d*\.?\d+)\s*[x×]?$/i.exec(text);
  if (!match) return null;
  const scale = Math.round(Number(match[1]) * 100) / 100;
  if (!Number.isFinite(scale) || scale < MIN_SCALE || scale > MAX_SCALE) return null;
  return scale;
}

/** How a scale is shown: `2x`, `1.5x`. */
export const scaleLabel = (scale: number) => `${scale}x`;

export type Fitted = { scale: number; lowered: boolean } | { refused: true };

/**
 * The scale an image of this size is drawn at: the one asked, else lowered (to two decimals,
 * rounding down) until it is at most 16,384 px a side and 64,000,000 pixels; refused when that
 * would be below 0.1.
 */
export function fitScale(size: { width: number; height: number }, wanted: number): Fitted {
  const width = Math.max(1, size.width);
  const height = Math.max(1, size.height);
  const fits = (scale: number) =>
    Math.round(width * scale) <= MAX_SIDE &&
    Math.round(height * scale) <= MAX_SIDE &&
    Math.round(width * scale) * Math.round(height * scale) <= MAX_PIXELS;
  if (fits(wanted)) return { scale: wanted, lowered: false };
  const largest = Math.min(
    MAX_SIDE / Math.max(width, height),
    Math.sqrt(MAX_PIXELS / (width * height)),
  );
  let scale = Math.floor(Math.min(wanted, largest) * 100) / 100;
  // Rounding each side may still pass a limit at the boundary: step down a hundredth.
  while (scale >= MIN_SCALE && !fits(scale)) scale = Math.round((scale - 0.01) * 100) / 100;
  if (scale < MIN_SCALE) return { refused: true };
  return { scale, lowered: true };
}

/** The pixel size of a box drawn at `scale`, as the canvas rounds it. */
export function pixelSize(size: { width: number; height: number }, scale: number) {
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

const EXTENSION: Record<ExportFormat, string> = {
  png: 'png',
  jpg: 'jpg',
  svg: 'svg',
  pdf: 'pdf',
  html: 'html',
};

/** A name with only letters, digits, `_`, `-` and spaces, trimmed; "Frame" when nothing is left. */
export function cleanName(name: string): string {
  return name.replaceAll(/[^\p{L}\p{N}_\- ]/gu, '').trim() || 'Frame';
}

/**
 * An export's file name: the clean name, `@<scale>x` unless the scale is 1 (or the format has no
 * scale), then the extension.
 */
export function exportFileName(name: string, format: ExportFormat, scale = 1): string {
  const scaled = format === 'png' || format === 'jpg';
  const suffix = scaled && scale !== 1 ? `@${scale}x` : '';
  return `${cleanName(name)}${suffix}.${EXTENSION[format]}`;
}

/** Names made unique as a zip needs them: a repeat gets " (2)", " (3)", … before its extension. */
export function uniqueNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    if (!taken.has(name)) {
      taken.add(name);
      return name;
    }
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : '';
    for (let n = 2; ; n++) {
      const next = `${stem} (${n})${extension}`;
      if (!taken.has(next)) {
        taken.add(next);
        return next;
      }
    }
  });
}

/** The zip of several files: "<tab> - <page>.zip", made safe for a file system. */
export function zipName(tab: string, page: string): string {
  return `${`${tab} - ${page}`.replaceAll(/[\\/:*?"<>|]/g, '_').trim()}.zip`;
}

/** A PDF page's size for a frame: scaled down to fit 19,200 px, or null below 0.1. */
export function pdfPageSize(size: { width: number; height: number }) {
  const longest = Math.max(size.width, size.height, 1);
  const scale = Math.min(1, MAX_PDF_SIDE / longest);
  if (scale < MIN_SCALE) return null;
  return {
    scale,
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

export type Box = { x: number; y: number; width: number; height: number; rotation?: number };

/** A box's axis-aligned bounds after its turn about its centre, in degrees. */
export function turnedBounds(box: Box): { x: number; y: number; width: number; height: number } {
  const angle = ((box.rotation ?? 0) * Math.PI) / 180;
  if (!angle) return { x: box.x, y: box.y, width: box.width, height: box.height };
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const width = box.width * cos + box.height * sin;
  const height = box.width * sin + box.height * cos;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

/** The combined box of One Image: the union of the frames' turned bounds. */
export function unionBounds(boxes: readonly Box[]) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    const b = turnedBounds(box);
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  if (!Number.isFinite(left)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** An element's box cut to its frame, rounded outward to whole px; null when wholly outside. */
export function clipToFrame(rect: Box, frame: { width: number; height: number }) {
  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(frame.width, Math.ceil(rect.x + rect.width));
  const bottom = Math.min(frame.height, Math.ceil(rect.y + rect.height));
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** "Exported. 2 pictures from other sites couldn't be included." and the like (CANVAS-IO-009). */
export function unreadMessage(counts: { pictures: number; stylesheets: number; fonts: number }) {
  const parts: string[] = [];
  const say = (n: number, one: string, many: string) => {
    if (n > 0) parts.push(`${n} ${n === 1 ? one : many}`);
  };
  say(counts.pictures, 'picture', 'pictures');
  say(counts.stylesheets, 'stylesheet', 'stylesheets');
  say(counts.fonts, 'font', 'fonts');
  if (parts.length === 0) return undefined;
  const list =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `Exported. ${list} from other sites couldn't be included.`;
}

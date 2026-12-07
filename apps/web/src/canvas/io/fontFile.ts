// Font files added by hand (CANVAS-IO-012, -013): their type from the bytes, their face read by
// the engine (crates/canvas/src/fontfile.rs), a WOFF2 file's through the browser's Brotli, and a
// face guessed from the file's name for the dialog that asks for one the file does not give.

import { Canvas } from '@usual-office/core/canvas';

export type FontFace = {
  family: string;
  weight: string;
  style: 'normal' | 'italic';
  /** `font-variation-settings` for the face (`"opsz" 36`), as the engine keeps it. */
  variationSettings?: string;
};

/** Variation settings as the engine takes them: `"tag" number`, comma-separated, 1 to 16. */
export function validVariationSettings(text: string): boolean {
  const axes = text.split(',').map((a) => a.trim());
  return (
    text.length <= 400 &&
    axes.length >= 1 &&
    axes.length <= 16 &&
    axes.every((a) =>
      /^"[\x20-\x21\x23-\x5b\x5d-\x7e]{4}"\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(a),
    )
  );
}

/** The most bytes a font file may have (CANVAS-MODEL-016). */
export const MAX_FONT_BYTES = 10 * 1024 * 1024;

export const FONT_TYPES: Record<string, string> = {
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

/** A font file's MIME type by its signature; `collection` for a `ttcf`, null for no font. */
export function fontMime(bytes: Uint8Array): string | 'collection' | null {
  const tag = String.fromCharCode(...bytes.subarray(0, 4));
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'wOFF') return 'font/woff';
  if (tag === '\0\x01\0\0' || tag === 'true') return 'font/ttf';
  if (tag === 'OTTO') return 'font/otf';
  if (tag === 'ttcf') return 'collection';
  return null;
}

/** Whether a face is one the engine keeps (CANVAS-MODEL-017). */
export function validFace(face: FontFace): boolean {
  const family = face.family.trim();
  if (family.length < 1 || family.length > 100) return false;
  const parts = face.weight.split(' ').map((w) => (/^[1-9]\d{0,3}$/.test(w) ? Number(w) : NaN));
  if (parts.some((w) => !(w >= 1 && w <= 1000))) return false;
  const [a = 0, b = 0] = parts;
  if (face.variationSettings !== undefined && !validVariationSettings(face.variationSettings))
    return false;
  return parts.length === 1 || (parts.length === 2 && a < b);
}

/**
 * What the file's tables give of its face: the engine reads a TrueType, OpenType or WOFF file; a
 * WOFF2 file's tables are opened here first. A family with no letter or digit (a name table
 * blanked to ".") is not read.
 */
export async function readFontFace(mime: string, bytes: Uint8Array): Promise<Partial<FontFace>> {
  if (mime === 'font/woff2') {
    const sfnt = await woff2Tables(bytes);
    return sfnt ? engineFace('font/ttf', sfnt) : {};
  }
  return engineFace(mime, bytes);
}

/**
 * The engine's read of a face: the file added to a scratch canvas with no `font`, else with a
 * family given (the weight and style still read).
 */
function engineFace(mime: string, bytes: Uint8Array): Partial<FontFace> {
  const read = (font?: { family: string }) => {
    const scratch = Canvas.create();
    try {
      scratch.apply(
        [{ type: 'addAsset', id: 'f', name: 'font', mime, bytes, ...(font && { font }) }],
        {
          author: { kind: 'person', id: 'import', name: 'Import' },
          at: Date.now(),
        },
      );
      const family = scratch.fonts()[0];
      const face = family?.faces[0];
      return family && face
        ? { family: family.family, weight: face.weight, style: face.style }
        : undefined;
    } catch {
      return undefined;
    } finally {
      scratch.free();
    }
  };
  const whole = read();
  if (whole && /[\p{L}\p{N}]/u.test(whole.family)) return whole;
  const rest = whole ?? read({ family: 'x' });
  return rest ? { weight: rest.weight, style: rest.style } : {};
}

// --- WOFF2 --------------------------------------------------------------------------------

/** The WOFF2 known-table tags, by index (W3C WOFF2 §5.1). */
const KNOWN_TAGS = (
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp ' +
  'hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL ' +
  'SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx ' +
  'opbd prop trak Zapf Silf Glat Gloc Feat Sill'
)
  .split(/(.{4}) ?/)
  .filter(Boolean);

/** The tables a face is read from (fontfile.rs `WANTED`); none of them is transformed. */
const WANTED = new Set(['name', 'OS/2', 'head', 'fvar']);

/**
 * A WOFF2 file's face tables as a TrueType file the engine reads, null when the browser has no
 * Brotli `DecompressionStream` or the file is not read.
 */
async function woff2Tables(bytes: Uint8Array): Promise<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 48 || view.getUint32(4) === 0x74746366) return null;
  const count = view.getUint16(12);
  const compressed = view.getUint32(20);
  let at = 48;
  const base128 = (): number => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const b = bytes[at++];
      if (b === undefined || (i === 0 && b === 0x80) || value > 0x1ffffff) throw new Error();
      value = value * 128 + (b & 0x7f);
      if (!(b & 0x80)) return value;
    }
    throw new Error();
  };
  const tables: { tag: string; offset: number; length: number }[] = [];
  let offset = 0;
  try {
    for (let i = 0; i < count; i++) {
      const flags = bytes[at++] ?? 0;
      const index = flags & 0x3f;
      let tag = KNOWN_TAGS[index];
      if (index === 63) {
        tag = String.fromCharCode(...bytes.subarray(at, at + 4));
        at += 4;
      }
      const version = flags >> 6;
      const length = base128();
      // glyf and loca are transformed unless version 3; every other table unless version 0.
      const transformed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
      const stored = transformed ? base128() : length;
      if (tag && WANTED.has(tag) && !transformed) tables.push({ tag, offset, length });
      offset += stored;
    }
  } catch {
    return null;
  }
  if (tables.length === 0 || at + compressed > bytes.length) return null;
  const need = Math.max(...tables.map((t) => t.offset + t.length));
  const data = await brotli(bytes.subarray(at, at + compressed), need);
  if (!data) return null;
  // An sfnt of only those tables: its header, the table records, the tables 4-byte aligned.
  const head = 12 + 16 * tables.length;
  const size = tables.reduce((sum, t) => sum + Math.ceil(t.length / 4) * 4, head);
  const out = new Uint8Array(size);
  const w = new DataView(out.buffer);
  w.setUint32(0, 0x00010000);
  w.setUint16(4, tables.length);
  let to = head;
  tables.forEach((t, i) => {
    const r = 12 + 16 * i;
    for (let k = 0; k < 4; k++) out[r + k] = t.tag.charCodeAt(k);
    w.setUint32(r + 8, to);
    w.setUint32(r + 12, t.length);
    out.set(data.subarray(t.offset, t.offset + t.length), to);
    to += Math.ceil(t.length / 4) * 4;
  });
  return out;
}

/** The first `need` bytes Brotli `data` opens to, null when the browser cannot open it. */
async function brotli(data: Uint8Array, need: number): Promise<Uint8Array | null> {
  let stream: DecompressionStream;
  try {
    stream = new DecompressionStream('brotli' as CompressionFormat);
  } catch {
    return null;
  }
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length < need) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.length;
    }
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => {});
  }
  if (length < need) return null;
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// --- A face from a file name --------------------------------------------------------------

const WEIGHTS: Record<string, number> = {
  thin: 100,
  hairline: 100,
  light: 300,
  regular: 400,
  normal: 400,
  book: 400,
  roman: 400,
  medium: 500,
  bold: 700,
  black: 900,
  heavy: 900,
};

/**
 * The face a font file's name suggests: "themes_dist_assets_Segoe-sans-CpJSTQv1.woff2" gives
 * Segoe Sans 400 normal, "Inter-SemiBoldItalic.ttf" Inter 600 italic, "Inter-Variable.woff2"
 * Inter 100 900. Folder parts flattened with `_` before the name and a build hash are dropped.
 */
export function faceFromFileName(name: string): FontFace {
  let stem = (name.split(/[\\/]/).pop() ?? '').replace(/\.[^.]+$/, '');
  // Lowercase parts before an underscore are folders ("themes_wp-base-theme_dist_assets_").
  const parts = stem.split('_');
  const first = parts.findIndex((p) => /^[A-Z]/.test(p));
  if (first > 0) stem = parts.slice(first).join('_');
  // A build hash: a last part of letters and digits, both, in both cases or hexadecimal.
  const hash = /[-.]([A-Za-z0-9_]{6,})$/.exec(stem)?.[1] ?? '';
  if (
    /\d/.test(hash) &&
    /[a-z]/i.test(hash) &&
    ((/[a-z]/.test(hash) && /[A-Z]/.test(hash)) || /^[0-9a-f]{8,}$/i.test(hash))
  )
    stem = stem.slice(0, -hash.length - 1);
  const words = stem
    .split(/[-_\s.,]+|(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)
    .filter(Boolean);
  let weight: string | undefined;
  let style: FontFace['style'] = 'normal';
  while (words.length > 1) {
    const word = (words.at(-1) ?? '').toLowerCase();
    const numbered = /^([1-9]00)(italic)?$/.exec(word);
    if (/^(webfont|web|subset|font|v\d+|latin|ext|cyrillic|greek|vietnamese|all)$/.test(word)) {
      // Not part of the family: a build's words, a version or a subset (google-webfonts-helper).
    } else if (numbered) {
      weight ??= numbered[1];
      if (numbered[2]) style = 'italic';
    } else if (word === 'italic' || word === 'oblique' || word === 'it') {
      style = 'italic';
    } else if (/^(variable|var|vf|wght|slnt|variablefont)$/.test(word)) {
      weight ??= '100 900';
    } else if (WEIGHTS[word] !== undefined) {
      let w = WEIGHTS[word];
      const before = words.at(-2)?.toLowerCase();
      if (words.length > 2 && (before === 'extra' || before === 'ultra')) {
        w = w === 300 ? 200 : w === 700 ? 800 : w;
        words.pop();
      } else if (words.length > 2 && (before === 'semi' || before === 'demi') && w === 700) {
        w = 600;
        words.pop();
      }
      weight ??= String(w);
    } else {
      break;
    }
    words.pop();
  }
  const family = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 100);
  return { family: family || 'Font', weight: weight ?? '400', style };
}

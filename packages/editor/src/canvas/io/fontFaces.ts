// The Google Fonts faces a frame's export carries (CANVAS-IO-007): for each family the frame names
// that the app holds, its faces inlined as `data:` sources, only those whose unicode-range covers a
// character the frame has. Exports and prints read no font from the network.

import { heldGoogleFontFaces } from '../../fonts/googleFonts.ts';

const GENERIC = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
  'inherit',
  'initial',
  'unset',
  'revert',
]);

/** The font families a frame's markup names in `font-family` and the `font` shorthand. */
export function familiesIn(html: string): string[] {
  const out = new Map<string, string>();
  // A value runs to the end of the declaration, or of the attribute it is written in.
  for (const m of html.matchAll(
    /font(-family)?\s*:\s*((?:"[^"]*"|'[^']*'|&#?\w+;|[^;{}<>"'])+)/gi,
  )) {
    const value = (m[2] ?? '').replaceAll(/&quot;|&#34;/g, '"').replaceAll(/&#39;|&apos;/g, "'");
    for (const [i, part] of value.split(',').entries()) {
      let name = part.trim();
      // The `font` shorthand puts the first family after the size.
      if (!m[1] && i === 0) name = name.replace(/^.*\d(?:px|pt|em|rem|%)?(?:\s*\/\s*\S+)?\s+/, '');
      name = name
        .replace(/\s*!important$/i, '')
        .replace(/^(["'])(.*)\1$/, '$2')
        .trim();
      if (!name || name.startsWith('var(') || GENERIC.has(name.toLowerCase())) continue;
      out.set(name.toLowerCase(), name);
    }
  }
  return [...out.values()];
}

/** Whether a unicode-range (`U+0-FF, U+131, U+4??`) covers one of `points`. */
export function rangeCovers(range: string, points: ReadonlySet<number>): boolean {
  for (const part of range.split(',')) {
    const m = /^\s*U\+([0-9A-F?]+)(?:-([0-9A-F]+))?\s*$/i.exec(part);
    if (!m) return true;
    const from = parseInt((m[1] ?? '').replaceAll('?', '0'), 16);
    const to = m[2] ? parseInt(m[2], 16) : parseInt((m[1] ?? '').replaceAll('?', 'F'), 16);
    for (const p of points) if (p >= from && p <= to) return true;
  }
  return false;
}

// Shared by every editor on the page: kept by the font's bytes.
const encoded = new WeakMap<ArrayBuffer, string>();

function base64(bytes: ArrayBuffer): string {
  let out = encoded.get(bytes);
  if (out === undefined) {
    const view = new Uint8Array(bytes);
    let binary = '';
    for (let i = 0; i < view.length; i += 0x8000)
      binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
    out = btoa(binary);
    encoded.set(bytes, out);
  }
  return out;
}

const cssString = (s: string) =>
  `"${s.replaceAll(/["\\\n]/g, (c) => `\\${c === '\n' ? 'a ' : c}`)}"`;

/** `@font-face` rules for the Google families `html` names that the app holds, or undefined. */
export async function heldFontFaces(html: string): Promise<string | undefined> {
  const families = familiesIn(html);
  if (families.length === 0) return undefined;
  const points = new Set<number>();
  for (const ch of html) points.add(ch.codePointAt(0) ?? 0);
  const rules: string[] = [];
  for (const family of families) {
    for (const { bytes, descriptors } of await heldGoogleFontFaces(family)) {
      const range = descriptors.unicodeRange ?? 'U+0-10FFFF';
      if (!rangeCovers(range, points)) continue;
      rules.push(
        `@font-face{font-family:${cssString(family)};src:url(data:font/woff2;base64,${base64(bytes)}) format("woff2");` +
          `font-style:${descriptors.style ?? 'normal'};font-weight:${descriptors.weight ?? 'normal'};` +
          `font-stretch:${descriptors.stretch ?? 'normal'};unicode-range:${range}}`,
      );
    }
  }
  return rules.length ? rules.join('\n') : undefined;
}

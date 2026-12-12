// Google Fonts as a font provider (`googleFonts()`): its catalogue, bundled as JSON; a family's
// faces read from Google's stylesheet and files, kept in the browser's Cache Storage so a family
// loads again without asking Google.

import type { ProvidedFace, ProvidedFont } from '../host.tsx';
import { fontCategories, fontKey } from './provided.ts';

const CACHE = 'usual-office-google-fonts-v1';
const CSS_ENDPOINT = 'https://fonts.googleapis.com/css2';
const FONT_ORIGIN = 'https://fonts.gstatic.com';

export async function catalogue(): Promise<ProvidedFont[]> {
  const { default: rows } = await import('./google-fonts.json');
  // The compact rows store family, category index, weights, italic, and Latin coverage.
  return (rows as [string, number, number[], boolean, boolean][]).map(
    ([family, categoryIndex, weights, italic, latin]) => {
      const category = fontCategories[categoryIndex];
      if (category === undefined) throw new Error('Invalid Google Fonts category');
      return { family, category, weights, italic, latin };
    },
  );
}

function stylesheetURL(font: ProvidedFont) {
  const url = new URL(CSS_ENDPOINT);
  const weights = font.weights ?? [400];
  const variants = font.italic
    ? `ital,wght@${weights.map((weight) => `0,${weight}`).join(';')};${weights.map((weight) => `1,${weight}`).join(';')}`
    : `wght@${weights.join(';')}`;
  url.searchParams.set('family', `${font.family}:${variants}`);
  url.searchParams.set('display', 'swap');
  return url.href;
}

function request(url: string, signal: AbortSignal) {
  return fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    signal,
  });
}

function fontRules(css: string, family: string) {
  // Parse descriptors without installing the external stylesheet or letting it make requests.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const rules = [];
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSFontFaceRule)) continue;
    const get = (name: string) => rule.style.getPropertyValue(name);
    if (fontKey(get('font-family').replace(/^["']|["']$/g, '')) !== fontKey(family)) continue;
    const source =
      /url\(\s*["']?(https:\/\/[^\s"'()]+)["']?\s*\)\s*format\(\s*["']?woff2["']?\s*\)/i.exec(
        get('src'),
      )?.[1];
    if (!source) continue;
    const url = new URL(source);
    if (url.origin !== FONT_ORIGIN || url.username || url.password) continue;
    rules.push({
      url: url.href,
      descriptors: {
        style: get('font-style') || 'normal',
        weight: get('font-weight') || 'normal',
        stretch: get('font-stretch') || 'normal',
        unicodeRange: get('unicode-range') || 'U+0-10FFFF',
      } satisfies FontFaceDescriptors,
    });
  }
  if (rules.length === 0) throw new Error('No Google font faces found');
  return rules;
}

async function readFaces(
  css: string,
  family: string,
  read: (url: string) => Promise<ArrayBuffer>,
): Promise<ProvidedFace[]> {
  const files = new Map<string, Promise<ArrayBuffer>>();
  return Promise.all(
    fontRules(css, family).map(async ({ url, descriptors }) => {
      let bytes = files.get(url);
      if (bytes === undefined) {
        bytes = read(url);
        files.set(url, bytes);
      }
      return { bytes: await bytes, descriptors };
    }),
  );
}

const openCache = () => globalThis.caches?.open(CACHE).catch(() => undefined);

/** A family's faces as the browser's cache holds them, never downloaded; empty when it does not. */
export async function held(font: ProvidedFont): Promise<ProvidedFace[]> {
  const cache = await openCache();
  if (!cache) return [];
  try {
    const css = await cache.match(stylesheetURL(font));
    if (!css) return [];
    return await readFaces(await css.text(), font.family, async (src) => {
      const stored = await cache.match(src);
      if (!stored) throw new Error('Missing cached font file');
      return stored.arrayBuffer();
    });
  } catch {
    // Incomplete or invalid cache entries can be replaced by a fresh download.
    return [];
  }
}

/** A family's faces downloaded from Google, and kept in the cache. */
export async function faces(font: ProvidedFont, signal: AbortSignal): Promise<ProvidedFace[]> {
  const url = stylesheetURL(font);
  let response = await request(url, signal);
  const fallback = new URL(url);
  if (response.status === 400 && font.italic) {
    // Some families only offer italic in a subset of the weights listed in the catalogue.
    fallback.searchParams.set('family', `${font.family}:ital@0;1`);
    response = await request(fallback.href, signal);
  }
  if (response.status === 400) {
    fallback.searchParams.set('family', font.family);
    response = await request(fallback.href, signal);
  }
  if (!response.ok) throw new Error('Google Fonts stylesheet unavailable');
  const css = await response.text();
  const files = new Map<string, ArrayBuffer>();
  const read = await readFaces(css, font.family, async (src) => {
    const resource = await request(src, signal);
    if (!resource.ok) throw new Error('Google Fonts file unavailable');
    const bytes = await resource.arrayBuffer();
    files.set(src, bytes);
    return bytes;
  });
  signal.throwIfAborted();
  const cache = await openCache();
  if (cache) {
    try {
      // The stylesheet marks a complete family. Write it only after its files are valid and saved.
      await Promise.all(
        Array.from(files, ([src, bytes]) =>
          cache.put(src, new Response(bytes, { headers: { 'Content-Type': 'font/woff2' } })),
        ),
      );
      await cache.put(url, new Response(css, { headers: { 'Content-Type': 'text/css' } }));
    } catch {
      // A full or unavailable cache does not prevent using the font in this session.
    }
  }
  return read;
}

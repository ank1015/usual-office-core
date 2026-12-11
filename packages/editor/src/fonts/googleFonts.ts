import { isBundledFont, isFontInstalled } from '../editor/fonts.ts';

export const googleFontCategories = [
  'Serif',
  'Sans Serif',
  'Display',
  'Handwriting',
  'Monospace',
] as const;
export type GoogleFontCategory = (typeof googleFontCategories)[number];
export type GoogleFont = {
  family: string;
  category: GoogleFontCategory;
  weights: readonly number[];
  italic: boolean;
  latin: boolean;
};

export const fontKey = (family: string) => family.trim().toLowerCase();

let catalogue: Promise<ReadonlyMap<string, GoogleFont>> | undefined;
export function googleFontCatalogue() {
  catalogue ??= import('./google-fonts.json')
    .then(({ default: rows }) => {
      // The compact rows store family, category index, weights, italic, and Latin coverage.
      const fonts = new Map<string, GoogleFont>();
      for (const [family, categoryIndex, weights, italic, latin] of rows as [
        string,
        number,
        number[],
        boolean,
        boolean,
      ][]) {
        const category = googleFontCategories[categoryIndex];
        if (category === undefined) throw new Error('Invalid Google Fonts category');
        fonts.set(fontKey(family), {
          family,
          category,
          weights,
          italic,
          latin,
        });
      }
      return fonts;
    })
    .catch((error: unknown) => {
      catalogue = undefined;
      throw error;
    });
  return catalogue;
}

const CACHE = 'usual-office-google-fonts-v1';
const PREFERENCE = 'usual-office-download-google-fonts';
const CSS_ENDPOINT = 'https://fonts.googleapis.com/css2';
const FONT_ORIGIN = 'https://fonts.gstatic.com';

export type GoogleFontStatus = 'unloaded' | 'loading' | 'loaded' | 'disabled' | 'failed';
const statuses = new Map<string, GoogleFontStatus>();
const pending = new Map<string, AbortController>();
const changes = new EventTarget();
export const googleFontsLoaded = new EventTarget();
let revision = 0;

export const googleFontsRevision = () => revision;
export const googleFontStatus = (family: string) => statuses.get(fontKey(family)) ?? 'unloaded';
export function subscribeGoogleFonts(listener: () => void) {
  changes.addEventListener('change', listener);
  return () => changes.removeEventListener('change', listener);
}

/** Fires only when a family finishes loading (not on `'loading'` transitions) or download pref enables. */
export function subscribeGoogleFontsLoaded(listener: () => void) {
  googleFontsLoaded.addEventListener('load', listener);
  return () => googleFontsLoaded.removeEventListener('load', listener);
}

function changed() {
  revision++;
  changes.dispatchEvent(new Event('change'));
}

// How many mounted editors' hosts offer Google Fonts (`googleFonts()`). With none, nothing is
// downloaded from Google: a family already in the font cache still loads from it. Faces go into
// `document.fonts`, which the page shares, so one editor offering them loads them for all.
let offers = 0;

/** Offers Google Fonts until the returned function withdraws the offer. */
export function offerGoogleFonts(): () => void {
  offers++;
  if (offers === 1) updatePreference(downloadGoogleFontsWhenUsed(true));
  let withdrawn = false;
  return () => {
    if (withdrawn) return;
    withdrawn = true;
    offers--;
    if (offers === 0) updatePreference(false, false);
  };
}

let preference: boolean | undefined;
/** Whether a family in use is downloaded: the person's choice, while a host offers them. */
export function downloadGoogleFontsWhenUsed(offered = offers > 0) {
  if (!offered) return false;
  if (preference === undefined) {
    try {
      preference = localStorage.getItem(PREFERENCE) !== 'false';
    } catch {
      preference = true;
    }
  }
  return preference;
}

export function setDownloadGoogleFontsWhenUsed(enabled: boolean) {
  try {
    localStorage.setItem(PREFERENCE, String(enabled));
  } catch {
    // The preference still applies to this session.
  }
  updatePreference(enabled);
}

function updatePreference(enabled: boolean, keep = true) {
  if (keep) preference = enabled;
  if (!enabled) for (const task of pending.values()) task.abort();
  else googleFontsLoaded.dispatchEvent(new Event('load'));
  changed();
}

globalThis.window?.addEventListener('storage', (event) => {
  if (event.key === PREFERENCE) updatePreference(event.newValue !== 'false');
});

function stylesheetURL(font: GoogleFont) {
  const url = new URL(CSS_ENDPOINT);
  const weights = font.weights.join(';');
  const variants = font.italic
    ? `ital,wght@${font.weights.map((weight) => `0,${weight}`).join(';')};${font.weights.map((weight) => `1,${weight}`).join(';')}`
    : `wght@${weights}`;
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

// The faces of each loaded family, for documents that cannot share this one's `document.fonts`
// (a canvas frame's iframe): `@font-face` rules with the files inline.
const loadedFaces = new Map<string, { descriptors: FontFaceDescriptors; bytes: ArrayBuffer }[]>();
const faceCss = new Map<string, string>();

function base64(bytes: ArrayBuffer) {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000)
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The loaded family's `@font-face` rules with `data:` sources, or undefined before it loads. */
export function googleFontFaceCss(family: string) {
  const key = fontKey(family);
  const known = faceCss.get(key);
  if (known !== undefined) return known;
  const faces = loadedFaces.get(key);
  if (!faces) return undefined;
  const name = JSON.stringify(family.trim());
  const css = faces
    .map(
      ({ descriptors: d, bytes }) =>
        `@font-face{font-family:${name};font-style:${d.style ?? 'normal'};font-weight:${d.weight ?? 'normal'};font-stretch:${d.stretch ?? 'normal'};unicode-range:${d.unicodeRange ?? 'U+0-10FFFF'};font-display:swap;src:url(data:font/woff2;base64,${base64(bytes)}) format("woff2")}`,
    )
    .join('\n');
  faceCss.set(key, css);
  return css;
}

async function readFaces(css: string, family: string, read: (url: string) => Promise<ArrayBuffer>) {
  const files = new Map<string, Promise<ArrayBuffer>>();
  const kept: { descriptors: FontFaceDescriptors; bytes: ArrayBuffer }[] = [];
  const faces = await Promise.all(
    fontRules(css, family).map(async ({ url, descriptors }) => {
      let bytes = files.get(url);
      if (bytes === undefined) {
        bytes = read(url);
        files.set(url, bytes);
      }
      const data = await bytes;
      kept.push({ descriptors, bytes: data });
      return new FontFace(family, data, descriptors).load();
    }),
  );
  loadedFaces.set(fontKey(family), kept);
  faceCss.delete(fontKey(family));
  return faces;
}

async function installFont(font: GoogleFont, signal: AbortSignal): Promise<GoogleFontStatus> {
  const url = stylesheetURL(font);
  const cache = await globalThis.caches?.open(CACHE).catch(() => undefined);
  try {
    const css = await cache?.match(url);
    if (css && cache) {
      const faces = await readFaces(await css.text(), font.family, async (src) => {
        const stored = await cache.match(src);
        if (!stored) throw new Error('Missing cached font file');
        return stored.arrayBuffer();
      });
      for (const face of faces) document.fonts.add(face);
      return 'loaded';
    }
  } catch {
    // Incomplete or invalid cache entries can be replaced by a fresh download.
  }

  if (!downloadGoogleFontsWhenUsed()) return 'disabled';
  if (!navigator.onLine) return 'failed';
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
  const faces = await readFaces(css, font.family, async (src) => {
    const resource = await request(src, signal);
    if (!resource.ok) throw new Error('Google Fonts file unavailable');
    const bytes = await resource.arrayBuffer();
    files.set(src, bytes);
    return bytes;
  });
  signal.throwIfAborted();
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
  for (const face of faces) document.fonts.add(face);
  return 'loaded';
}

function loadGoogleFont(font: GoogleFont, retry: boolean) {
  const key = fontKey(font.family);
  const status = googleFontStatus(key);
  if (status !== 'unloaded' && !(retry && (status === 'failed' || status === 'disabled'))) return;
  const task = new AbortController();
  pending.set(key, task);
  statuses.set(key, 'loading');
  changed();
  void installFont(font, task.signal)
    .catch((): GoogleFontStatus => (downloadGoogleFontsWhenUsed() ? 'failed' : 'disabled'))
    .then((result) => {
      pending.delete(key);
      statuses.set(key, result);
      if (result === 'loaded') googleFontsLoaded.dispatchEvent(new Event('load'));
      changed();
    });
}

export function requestGoogleFonts(families: Iterable<string>, retry = false) {
  const names = Array.from(families, fontKey).filter((name) => {
    const status = googleFontStatus(name);
    return (
      name &&
      !isBundledFont(name) &&
      (status === 'unloaded' || (retry && (status === 'failed' || status === 'disabled')))
    );
  });
  if (names.length === 0) return;
  void googleFontCatalogue().then(
    (fonts) => {
      for (const name of names) {
        const font = fonts.get(name);
        if (font && !isFontInstalled(font.family)) {
          loadGoogleFont(font, retry);
        }
      }
    },
    () => undefined,
  );
}

/**
 * A Google family's faces as the app holds them, read from the font cache and never downloaded:
 * each file's bytes with its descriptors. Empty for a family the app does not hold. Canvas exports
 * inline these (CANVAS-IO-007).
 */
export async function heldGoogleFontFaces(
  family: string,
): Promise<{ bytes: ArrayBuffer; descriptors: FontFaceDescriptors }[]> {
  if (isBundledFont(fontKey(family))) return [];
  const font = (await googleFontCatalogue().catch(() => undefined))?.get(fontKey(family));
  const cache = await globalThis.caches?.open(CACHE).catch(() => undefined);
  if (!font || !cache) return [];
  try {
    const css = await cache.match(stylesheetURL(font));
    if (!css) return [];
    const files = new Map<string, Promise<ArrayBuffer>>();
    return await Promise.all(
      fontRules(await css.text(), font.family).map(async ({ url, descriptors }) => {
        let bytes = files.get(url);
        if (!bytes) {
          bytes = cache.match(url).then((stored) => {
            if (!stored) throw new Error('Missing cached font file');
            return stored.arrayBuffer();
          });
          files.set(url, bytes);
        }
        return { bytes: await bytes, descriptors };
      }),
    );
  } catch {
    return [];
  }
}

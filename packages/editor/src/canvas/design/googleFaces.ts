// Fonts the app draws, in frames (CANVAS-EDIT-016, CANVAS-MODEL-017): a frame's iframe does not
// share the app's `document.fonts`, so the render form carries, inline, the faces of each family
// the frame names that the app has: a Google family (asked for when not loaded yet) or one the
// app bundles. They go in as the `fontFaces` of `renderFrame`, and frames render again once a
// family's faces are ready.
import type { Canvas } from '@usual-office/core/canvas';

import {
  googleFontFaceCss,
  requestGoogleFonts,
  subscribeGoogleFontsLoaded,
} from '../../fonts/googleFonts.ts';

// Shared by every editor on the page: the app's faces, loaded once into `document.fonts`.
const ready = new EventTarget();

/** The app's own faces by family (lower case): their CSS, `null` for none, or a load. */
const appFaces = new Map<string, string | null | Promise<void>>();

function base64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000)
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The `@font-face` rules of the app's own style sheets for a family. */
function appRules(family: string): CSSFontFaceRule[] {
  const key = family.toLowerCase();
  const rules: CSSFontFaceRule[] = [];
  for (const sheet of document.styleSheets) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of list) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const name = rule.style.getPropertyValue('font-family').replace(/^["']|["']$/g, '');
      if (name.toLowerCase() === key) rules.push(rule);
    }
  }
  return rules;
}

async function inline(family: string, rules: readonly CSSFontFaceRule[]): Promise<string> {
  const faces = await Promise.all(
    rules.map(async (rule) => {
      const src = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(rule.style.getPropertyValue('src'))?.[1];
      if (!src) return '';
      // Only the document's own origin's fonts: another's would need its permission.
      const base = document.baseURI;
      const url = new URL(src, rule.parentStyleSheet?.href ?? base);
      if (url.origin !== new URL(base).origin) return '';
      const response = await fetch(url);
      if (!response.ok) return '';
      const mime = response.headers.get('content-type') ?? 'font/woff2';
      const data = `data:${mime};base64,${base64(await response.arrayBuffer())}`;
      const get = (name: string, fallback: string) => rule.style.getPropertyValue(name) || fallback;
      return `@font-face{font-family:${JSON.stringify(family)};font-style:${get('font-style', 'normal')};font-weight:${get('font-weight', 'normal')};unicode-range:${get('unicode-range', 'U+0-10FFFF')};font-display:swap;src:url(${data})}`;
    }),
  );
  return faces.filter(Boolean).join('\n');
}

/** The app's own faces of a family, inline; undefined while they load or when it has none. */
function appFaceCss(family: string): string | undefined {
  const key = family.toLowerCase();
  const known = appFaces.get(key);
  if (typeof known === 'string') return known === '' ? undefined : known;
  if (known !== undefined) return undefined;
  const rules = appRules(family);
  if (rules.length === 0) {
    appFaces.set(key, null);
    return undefined;
  }
  appFaces.set(
    key,
    inline(family, rules)
      .catch(() => '')
      .then((css) => {
        appFaces.set(key, css);
        if (css) ready.dispatchEvent(new Event('ready'));
      }),
  );
  return undefined;
}

/** The `@font-face` rules of the app's fonts for a known list of non-canvas families; undefined for none. */
export function googleFacesForFamilies(families: readonly string[]): string | undefined {
  if (families.length === 0) return undefined;
  requestGoogleFonts(families);
  const css = families
    .flatMap((family) => googleFontFaceCss(family) ?? appFaceCss(family) ?? [])
    .join('\n');
  return css === '' ? undefined : css;
}

/** The `@font-face` rules of the app's fonts the frame names; undefined for none. */
export function googleFaces(canvas: Canvas, frame: string): string | undefined {
  let families: string[];
  try {
    families = canvas
      .fontFamilies({ frame })
      .filter((f) => !f.canvasFont)
      .map((f) => f.family);
  } catch {
    return undefined;
  }
  return googleFacesForFamilies(families);
}

/** Calls `refresh` whenever a family's faces finish loading (or the download preference enables). */
export function onGoogleFaces(refresh: () => void): () => void {
  const off = subscribeGoogleFontsLoaded(refresh);
  ready.addEventListener('ready', refresh);
  return () => {
    off();
    ready.removeEventListener('ready', refresh);
  };
}

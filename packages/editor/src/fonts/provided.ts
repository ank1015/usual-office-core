// The fonts a host's font provider offers (`EditorServices.fonts`: `googleFonts()`,
// `fontFiles(…)`, or its own): families the editor neither bundles nor finds on the device, loaded
// when a document uses them. Their faces go into the page's `document.fonts`, which every editor
// on the page shares, so this module is shared by the page too: the provider offered last is the
// one asked, by the choice kept in its editor's preferences.

import { isBundledFont, isFontInstalled } from '../editor/fonts.ts';
import type { FontCategory, FontProvider, ProvidedFace, ProvidedFont } from '../host.tsx';
import { definePreference, type Preferences } from '../preferences.ts';

export type { FontCategory, ProvidedFont };

export const fontCategories: readonly FontCategory[] = [
  'Serif',
  'Sans Serif',
  'Display',
  'Handwriting',
  'Monospace',
];

export const fontKey = (family: string) => family.trim().toLowerCase();

export type FontStatus = 'unloaded' | 'loading' | 'loaded' | 'disabled' | 'failed';

// The providers offered by the editors shown, latest last, with each editor's preferences.
const offered: { provider: FontProvider; preferences: Preferences }[] = [];
const DOWNLOAD = definePreference<boolean>('download-fonts', (kept) => kept !== false);

const statuses = new Map<string, FontStatus>();
const pending = new Map<string, AbortController>();
const changes = new EventTarget();
export const fontsLoaded = new EventTarget();
let revision = 0;
const catalogues = new WeakMap<FontProvider, Promise<ReadonlyMap<string, ProvidedFont>>>();

/** The provider asked now: the one offered last. */
export const currentProvider = (): FontProvider | undefined => offered.at(-1)?.provider;

/** Offers a provider's fonts, by the choice kept in `preferences`, until the returned function
 * withdraws the offer. */
export function offerFonts(provider: FontProvider, preferences: Preferences): () => void {
  const offer = { provider, preferences };
  offered.push(offer);
  update();
  let withdrawn = false;
  return () => {
    if (withdrawn) return;
    withdrawn = true;
    offered.splice(offered.lastIndexOf(offer), 1);
    update();
  };
}

/** The families a provider offers (default: the current one), by `fontKey`; empty for none. */
export function fontCatalogue(
  provider = currentProvider(),
): Promise<ReadonlyMap<string, ProvidedFont>> {
  if (!provider) return Promise.resolve(new Map());
  let catalogue = catalogues.get(provider);
  if (!catalogue) {
    catalogue = provider.catalogue().then(
      (fonts) => new Map(fonts.map((font) => [fontKey(font.family), font])),
      (error: unknown) => {
        catalogues.delete(provider);
        throw error;
      },
    );
    catalogues.set(provider, catalogue);
  }
  return catalogue;
}

export const fontsRevision = () => revision;
export const fontStatus = (family: string) => statuses.get(fontKey(family)) ?? 'unloaded';
export function subscribeFonts(listener: () => void) {
  changes.addEventListener('change', listener);
  return () => changes.removeEventListener('change', listener);
}

/** Fires only when a family finishes loading, or downloads are turned on. */
export function subscribeFontsLoaded(listener: () => void) {
  fontsLoaded.addEventListener('load', listener);
  return () => fontsLoaded.removeEventListener('load', listener);
}

function changed() {
  revision++;
  changes.dispatchEvent(new Event('change'));
}

/** Whether a family in use is loaded: always, from a provider that downloads from nowhere else;
 * by the person's choice from one that does. */
export function downloadFontsWhenUsed(): boolean {
  const offer = offered.at(-1);
  if (!offer) return false;
  return !offer.provider.downloads || DOWNLOAD.get(offer.preferences);
}

export function setDownloadFontsWhenUsed(enabled: boolean) {
  const offer = offered.at(-1);
  if (!offer) return;
  DOWNLOAD.set(offer.preferences, enabled);
  update();
}

function update() {
  if (!downloadFontsWhenUsed()) for (const task of pending.values()) task.abort();
  else fontsLoaded.dispatchEvent(new Event('load'));
  changed();
}

// The faces of each loaded family, for documents that cannot share this one's `document.fonts`
// (a canvas frame's iframe): `@font-face` rules with the files inline.
const loadedFaces = new Map<string, ProvidedFace[]>();
const faceCss = new Map<string, string>();

function base64(bytes: ArrayBuffer) {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 0x8000)
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The loaded family's `@font-face` rules with `data:` sources, or undefined before it loads. */
export function providedFaceCss(family: string) {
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

async function installFont(
  provider: FontProvider,
  font: ProvidedFont,
  signal: AbortSignal,
): Promise<FontStatus> {
  // What the provider holds already loads whether or not downloads are on.
  let faces = (await provider.held?.(font).catch(() => [])) ?? [];
  if (faces.length === 0) {
    if (!downloadFontsWhenUsed()) return 'disabled';
    if (provider.downloads && !navigator.onLine) return 'failed';
    faces = await provider.faces(font, signal);
    signal.throwIfAborted();
  }
  if (faces.length === 0) return 'failed';
  const loaded = await Promise.all(
    faces.map(({ bytes, descriptors }) => new FontFace(font.family, bytes, descriptors).load()),
  );
  loadedFaces.set(fontKey(font.family), faces);
  faceCss.delete(fontKey(font.family));
  for (const face of loaded) document.fonts.add(face);
  return 'loaded';
}

function loadFont(provider: FontProvider, font: ProvidedFont, retry: boolean) {
  const key = fontKey(font.family);
  const status = fontStatus(key);
  if (status !== 'unloaded' && !(retry && (status === 'failed' || status === 'disabled'))) return;
  const task = new AbortController();
  pending.set(key, task);
  statuses.set(key, 'loading');
  changed();
  void installFont(provider, font, task.signal)
    .catch((): FontStatus => (downloadFontsWhenUsed() ? 'failed' : 'disabled'))
    .then((result) => {
      pending.delete(key);
      statuses.set(key, result);
      if (result === 'loaded') fontsLoaded.dispatchEvent(new Event('load'));
      changed();
    });
}

/** Loads the families a document uses that the current provider offers. */
export function requestFonts(families: Iterable<string>, retry = false) {
  const provider = currentProvider();
  if (!provider) return;
  const names = Array.from(families, fontKey).filter((name) => {
    const status = fontStatus(name);
    return (
      name &&
      !isBundledFont(name) &&
      (status === 'unloaded' || (retry && (status === 'failed' || status === 'disabled')))
    );
  });
  if (names.length === 0) return;
  void fontCatalogue().then(
    (fonts) => {
      for (const name of names) {
        const font = fonts.get(name);
        if (font && !isFontInstalled(font.family)) loadFont(provider, font, retry);
      }
    },
    () => undefined,
  );
}

/**
 * A provided family's faces as the page holds them, never downloaded: each file's bytes with its
 * descriptors. Empty for a family no provider holds. Canvas exports inline these (CANVAS-IO-007).
 */
export async function heldFaces(family: string): Promise<ProvidedFace[]> {
  const key = fontKey(family);
  if (isBundledFont(key)) return [];
  const loaded = loadedFaces.get(key);
  if (loaded) return loaded;
  const provider = currentProvider();
  const font = (await fontCatalogue().catch(() => undefined))?.get(key);
  if (!provider?.held || !font) return [];
  return provider.held(font).catch(() => []);
}

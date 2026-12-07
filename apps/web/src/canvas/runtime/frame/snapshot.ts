// The export image's document (CANVAS-IO-004 step 2): once the frame has settled, the live
// document serialized so it draws the same with no scripts and nothing to fetch.

import type { Reply } from '../protocol.ts';
import { frameHeight, frameWidth } from './bleed.ts';
import { byId, ID, RT_PREFIX } from './dom.ts';
import { designRect } from './geometry.ts';
import { ownSheets } from './sheets.ts';
import { setTimeout } from './timers.ts';

const SETTLE_LIMIT = 10_000;
const VIEWPORT_UNIT = /(-?\d*\.?\d+(?:e[+-]?\d+)?)(s|l|d)?(vw|vh|vmin|vmax)\b/gi;

function frames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) =>
      left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1));
    step(n);
  });
}

/** The load event, fonts and two animation frames, at most 10 s in all. */
async function settled(): Promise<void> {
  const loaded =
    document.readyState === 'complete'
      ? Promise.resolve()
      : new Promise<void>((resolve) =>
          window.addEventListener('load', () => resolve(), { once: true }),
        );
  const ready = loaded.then(() => document.fonts.ready).then(() => frames(2));
  await Promise.race([ready, new Promise<void>((resolve) => setTimeout(resolve, SETTLE_LIMIT))]);
}

/** Viewport units become pixels at the frame's size. */
function settleUnits(css: string, width: number, height: number): string {
  return css.replace(VIEWPORT_UNIT, (_all, value: string, _kind, unit: string) => {
    const n = Number.parseFloat(value);
    const u = unit.toLowerCase();
    const base =
      u === 'vw'
        ? width
        : u === 'vh'
          ? height
          : u === 'vmin'
            ? Math.min(width, height)
            : Math.max(width, height);
    return `${Math.round(((n * base) / 100) * 1000) / 1000}px`;
  });
}

/** A sheet's rules as text: media queries settled, imports inlined. */
function rulesText(rules: CSSRuleList): string {
  let out = '';
  for (const rule of rules) {
    if (rule instanceof CSSMediaRule) {
      if (matchMedia(rule.media.mediaText).matches) out += rulesText(rule.cssRules);
      continue;
    }
    if (rule instanceof CSSImportRule) {
      try {
        if (rule.styleSheet) out += rulesText(rule.styleSheet.cssRules);
      } catch {
        // A cross-origin import stays out.
      }
      continue;
    }
    out += rule.cssText + '\n';
  }
  return out;
}

function sheetText(sheet: CSSStyleSheet): string | null {
  try {
    return rulesText(sheet.cssRules);
  } catch {
    return null;
  }
}

const cache = new Map<string, Promise<string | null>>();

/** A resource as a `data:` URL, or null when it cannot be read (no CORS, say). */
function dataUrl(url: string): Promise<string | null> {
  if (url.startsWith('data:')) return Promise.resolve(url);
  let made = cache.get(url);
  if (!made) {
    made = fetch(url)
      .then((response) => (response.ok ? response.blob() : null))
      .then(
        (blob) =>
          blob &&
          new Promise<string | null>((resolve) => {
            const reader = new FileReader();
            reader.addEventListener('load', () =>
              resolve(typeof reader.result === 'string' ? reader.result : null),
            );
            reader.addEventListener('error', () => resolve(null));
            reader.readAsDataURL(blob);
          }),
      )
      .catch(() => null);
    cache.set(url, made);
  }
  return made;
}

/** Every `url()` in CSS text, inlined where it can be read. */
async function inlineUrls(css: string, base: string): Promise<string> {
  const pattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/g;
  const urls = new Set<string>();
  for (const m of css.matchAll(pattern)) {
    const raw = m[1] ?? m[2] ?? m[3] ?? '';
    if (raw && !raw.startsWith('data:') && !raw.startsWith('#')) urls.add(raw);
  }
  const found = new Map<string, string>();
  await Promise.all(
    [...urls].map(async (raw) => {
      let absolute: string;
      try {
        absolute = new URL(raw, base).href;
      } catch {
        return;
      }
      const data = await dataUrl(absolute);
      if (data) found.set(raw, data);
    }),
  );
  return css.replace(pattern, (all, a?: string, b?: string, c?: string) => {
    const data = found.get(a ?? b ?? c ?? '');
    return data ? `url("${data}")` : all;
  });
}

/** Form values, canvases and pictures of the live document carried onto its copy. */
async function carryLive(live: Element, copy: Element): Promise<void> {
  const from = [live, ...live.querySelectorAll('*')];
  const to = [copy, ...copy.querySelectorAll('*')];
  const waits: Promise<void>[] = [];
  from.forEach((element, i) => {
    const twin = to[i];
    if (!twin) return;
    if (element instanceof HTMLCanvasElement) {
      try {
        const image = document.createElement('img');
        for (const attribute of element.attributes)
          image.setAttribute(attribute.name, attribute.value);
        image.setAttribute('src', element.toDataURL());
        twin.replaceWith(image);
      } catch {
        // A tainted canvas draws as nothing.
      }
    } else if (element instanceof HTMLInputElement) {
      if (element.type === 'checkbox' || element.type === 'radio') {
        if (element.checked) twin.setAttribute('checked', '');
        else twin.removeAttribute('checked');
      } else twin.setAttribute('value', element.value);
    } else if (element instanceof HTMLTextAreaElement) {
      twin.textContent = element.value;
    } else if (element instanceof HTMLOptionElement) {
      if (element.selected) twin.setAttribute('selected', '');
      else twin.removeAttribute('selected');
    } else if (element instanceof HTMLImageElement) {
      const src = element.currentSrc || element.src;
      twin.removeAttribute('srcset');
      twin.removeAttribute('sizes');
      if (src)
        waits.push(
          dataUrl(src).then((data) => {
            if (data) twin.setAttribute('src', data);
          }),
        );
      return;
    }
    // A picture this frame holds as a Blob URL (a large one, or one added after it loaded) is
    // only readable here: a poster, an SVG image or an image input's goes as data.
    for (const name of ['poster', 'href', 'xlink:href', 'src']) {
      const value = twin.getAttribute(name);
      if (!value?.startsWith('blob:')) continue;
      if (name === 'src' && !(element instanceof HTMLInputElement)) continue;
      waits.push(
        dataUrl(value).then((data) => {
          if (data) twin.setAttribute(name, data);
        }),
      );
    }
  });
  await Promise.all(waits);
}

/** `uo:snapshot`: the export image's document, and for an element its box. */
export async function snapshot(m: { element?: string }): Promise<Reply<'uo:snapshot'>> {
  await settled();
  const element = typeof m.element === 'string' ? byId(m.element) : null;
  if (typeof m.element === 'string' && !element) return null;
  const width = frameWidth();
  const height = frameHeight();
  const root = document.documentElement.cloneNode(true) as HTMLElement;
  await carryLive(document.documentElement, root);
  for (const script of root.querySelectorAll('script, [data-uo-runtime]')) script.remove();
  // Stylesheets as text, settled at the frame's size, their resources inlined.
  const live = [...document.querySelectorAll('style, link[rel~="stylesheet"]')];
  const copies = [...root.querySelectorAll('style, link[rel~="stylesheet"]')];
  await Promise.all(
    live.map(async (node, i) => {
      const twin = copies[i];
      const sheet = (node as HTMLStyleElement | HTMLLinkElement).sheet;
      if (!twin) return;
      const text = sheet ? sheetText(sheet) : null;
      if (text === null) {
        if (node instanceof HTMLLinkElement) twin.remove();
        return;
      }
      const style = document.createElement('style');
      style.textContent = await inlineUrls(
        settleUnits(text, width, height),
        sheet?.href ?? document.baseURI,
      );
      twin.replaceWith(style);
    }),
  );
  for (const sheet of document.adoptedStyleSheets) {
    if (ownSheets.has(sheet)) continue;
    const text = sheetText(sheet);
    if (text === null) continue;
    const style = document.createElement('style');
    style.textContent = await inlineUrls(settleUnits(text, width, height), document.baseURI);
    root.querySelector('head')?.append(style);
  }
  for (const node of [root, ...root.querySelectorAll('*')]) {
    for (const name of node.getAttributeNames()) {
      if (name === ID || name.startsWith(RT_PREFIX)) node.removeAttribute(name);
    }
    const inline = node.getAttribute('style');
    if (inline && /url\(|v(w|h|min|max)\b/.test(inline)) {
      node.setAttribute(
        'style',
        await inlineUrls(settleUnits(inline, width, height), document.baseURI),
      );
    }
  }
  const out: NonNullable<Reply<'uo:snapshot'>> = {
    html: '<!DOCTYPE html>' + root.outerHTML,
    width,
    height,
  };
  if (element) out.rect = designRect(element);
  return out;
}

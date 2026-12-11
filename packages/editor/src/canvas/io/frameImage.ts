// A frame's export image (CANVAS-IO-004, -005, -007, -009): its render form, run in an off-screen
// sandboxed frame and serialized there, then every resource inlined here, put in an SVG
// `<foreignObject>` and, for PNG and JPG, drawn onto a canvas. Adapted from doop
// `src/lib/frameRaster.ts`, without its server fallback: a resource that cannot be read is left
// out and counted instead.

import type { Canvas } from '@usual-office/core/canvas';

import { exportRuntimeSlot } from './exportRuntime.ts';
import { heldFontFaces } from './fontFaces.ts';
import { type Box, pixelSize, unionBounds } from './exportNames.ts';

/** What an export reads from the canvas: the handle and the faces of fonts it does not hold. */
export type ExportSource = {
  canvas: Canvas;
  /** `@font-face` rules for families the browser draws (Google Fonts), for `renderFrame`. */
  fontFaces?: string | undefined;
  /**
   * The frame's snapshot from its live document on the stage, or null when it is not mounted
   * (or did not answer): then it is drawn off-screen.
   */
  live?: ((frame: string, element?: string) => Promise<Snapshot | null>) | undefined;
};

export type Unread = { pictures: string[]; stylesheets: string[]; fonts: string[] };
export const noneUnread = (): Unread => ({ pictures: [], stylesheets: [], fonts: [] });

const RESOURCE_MS = 15_000;
const SNAPSHOT_MS = 15_000;
const TRANSPARENT_GIF =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
export const ASSET_REF = /asset:([A-Za-z0-9_-]{1,64})/g;

function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(reader.result as string));
    reader.addEventListener('error', () => reject(reader.error ?? new Error('could not read')));
    reader.readAsDataURL(blob);
  });
}

/** Each canvas's assets as `data:` URLs, made once (an asset's bytes never change under its id). */
// By canvas: kept by content, whichever editor reads it.
const encoded = new WeakMap<Canvas, Map<string, Promise<string>>>();

/** A `data:` URL of each asset the frame's render form names (its fonts and components too). */
export async function assetDataUrls(canvas: Canvas, html: string): Promise<Record<string, string>> {
  const ids = new Set(Array.from(html.matchAll(ASSET_REF), (m) => m[1] ?? ''));
  const known = new Map(canvas.assets().map((a) => [a.id, a]));
  let cache = encoded.get(canvas);
  if (!cache) {
    cache = new Map();
    encoded.set(canvas, cache);
  }
  const urls: Record<string, string> = {};
  await Promise.all(
    [...ids].map(async (id) => {
      const asset = known.get(id);
      if (!asset) return;
      // An id taken away and added again with other bytes has another size or type.
      const key = `${id}\n${asset.mime}\n${asset.size}`;
      let url = cache.get(key);
      if (!url) {
        url = blobDataUrl(new Blob([canvas.assetBytes(id) as BlobPart], { type: asset.mime }));
        cache.set(key, url);
        url.catch(() => cache.delete(key));
      }
      urls[id] = await url;
    }),
  );
  return urls;
}

const EXPORT_SENTINEL = '__UO_EXP_A_';
const EXPORT_RUNTIME_SLOT = '<script data-uo-runtime></script>';

/**
 * The frame's render form with its assets as `data:` URLs and the given runtime slot. Without the
 * source's own `fontFaces`, the Google Fonts faces the app holds for the families it names.
 */
export async function renderWithData(source: ExportSource, frame: string, runtime?: string) {
  const { canvas } = source;
  // The families the frame names, from its form without assets or runtime; then the form with
  // those faces where the engine puts them (first in its font sheet), assets and runtime as
  // short sentinels the engine passes through, and the data put in here.
  const bare = canvas.renderFrame(frame, source.fontFaces ? { fontFaces: source.fontFaces } : {});
  const fontFaces = source.fontFaces ?? (await heldFontFaces(bare.html));
  const assets = canvas.assets();
  const sentinelMap: Record<string, string> | undefined =
    assets.length > 0
      ? Object.fromEntries(assets.map((a) => [a.id, `${EXPORT_SENTINEL}${a.id}__`]))
      : undefined;
  const rendered = canvas.renderFrame(frame, {
    ...(sentinelMap !== undefined && { assetUrls: sentinelMap }),
    ...(runtime !== undefined && { runtime: EXPORT_RUNTIME_SLOT }),
    ...(fontFaces ? { fontFaces } : {}),
  });
  let html = rendered.html;
  if (sentinelMap !== undefined && html.includes(EXPORT_SENTINEL)) {
    const used = assets
      .filter((a) => html.includes(`${EXPORT_SENTINEL}${a.id}__`))
      .map((a) => a.id);
    if (used.length > 0) {
      const assetUrls = await assetDataUrls(canvas, used.map((id) => `asset:${id}`).join(' '));
      const ids = used
        .toSorted((a, b) => b.length - a.length)
        .map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const pattern = new RegExp(`${EXPORT_SENTINEL}(${ids.join('|')})__`, 'g');
      html = html.replace(pattern, (whole, id: string) => assetUrls[id] ?? whole);
    }
  }
  if (runtime !== undefined) html = html.replace(EXPORT_RUNTIME_SLOT, () => runtime);
  return { ...rendered, html };
}

export type Snapshot = {
  html: string;
  width: number;
  height: number;
  /** The element's box in frame px, when one was asked for and is there. */
  rect: { x: number; y: number; width: number; height: number } | null;
  /** The document's content height in px, as laid out at the frame's size. */
  contentHeight: number | null;
};

/**
 * The frame's live document, serialized after it settled: its render form in an off-screen
 * `<iframe sandbox="allow-scripts">` at the frame's size, run with the export runtime.
 */
export async function snapshotFrame(
  source: ExportSource,
  frame: string,
  options: { element?: string | undefined; signal?: AbortSignal | undefined } = {},
): Promise<Snapshot> {
  const entry = source.canvas.frame(frame);
  if (source.live) {
    const live = await source.live(frame, options.element);
    if (live) return { ...live, width: entry.width, height: entry.height };
  }
  const rendered = await renderWithData(source, frame, exportRuntimeSlot());
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  // In the viewport, unseen: Chromium gives a frame out of view no animation frames.
  iframe.style.cssText = `position:fixed;left:0;top:0;border:0;width:${entry.width}px;height:${entry.height}px;opacity:0;pointer-events:none;z-index:-2147483647`;
  const signal = options.signal;
  try {
    const result = await new Promise<{
      html: string | null;
      rect: Snapshot['rect'];
      contentHeight: number | null;
    }>((resolve, reject) => {
      let port: MessagePort | undefined;
      const timer = setTimeout(
        () => reject(new Error('The frame took too long to draw.')),
        SNAPSHOT_MS,
      );
      const abort = () => reject(signal?.reason ?? new DOMException('Stopped', 'AbortError'));
      signal?.addEventListener('abort', abort, { once: true });
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        removeEventListener('message', onReady);
        port?.close();
      };
      const onResult = (event: MessageEvent) => {
        const data = event.data as {
          type?: string;
          html?: unknown;
          rect?: unknown;
          contentHeight?: unknown;
        };
        if (data?.type !== 'uo:snapshot-result') return;
        done();
        resolve({
          html: typeof data.html === 'string' ? data.html : null,
          rect: validRect(data.rect),
          contentHeight: finite(data.contentHeight),
        });
      };
      let sent = false;
      // The runtime's `uo:ready` comes first, with its port; a later one is from a document a
      // design script put there (CANVAS-EDIT-002).
      const onReady = (event: MessageEvent) => {
        if (sent || event.source !== iframe.contentWindow) return;
        if ((event.data as { type?: unknown } | null)?.type !== 'uo:ready') return;
        sent = true;
        port = event.ports[0];
        if (!port) return;
        port.addEventListener('message', onResult);
        port.start();
        port.postMessage({ type: 'uo:port', unmarked: rendered.unmarked, basis: 0 }, []);
        port.postMessage({ type: 'uo:snapshot', reqId: 1, element: options.element }, []);
      };
      addEventListener('message', onReady);
      iframe.srcdoc = rendered.html;
      document.body.append(iframe);
    });
    if (result.html === null) throw new Error('The frame could not be drawn.');
    return {
      html: result.html,
      width: entry.width,
      height: entry.height,
      rect: result.rect,
      contentHeight: result.contentHeight,
    };
  } finally {
    iframe.remove();
  }
}

const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function validRect(value: unknown): Snapshot['rect'] {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const x = finite(r['x']);
  const y = finite(r['y']);
  const width = finite(r['width']);
  const height = finite(r['height']);
  if (x === null || y === null || width === null || height === null) return null;
  return { x, y, width, height };
}

// --- Inlining ------------------------------------------------------------------------------

type Kind = keyof Unread;

/** Fetches, one per URL, with what could not be read noted by kind. */
class Resources {
  private readonly pending = new Map<string, Promise<Blob | null>>();
  readonly unread = noneUnread();
  private readonly signal: AbortSignal | undefined;

  constructor(signal: AbortSignal | undefined) {
    this.signal = signal;
  }

  blob(url: string, kind: Kind): Promise<Blob | null> {
    let pending = this.pending.get(url);
    if (!pending) {
      const signals = [AbortSignal.timeout(RESOURCE_MS)];
      if (this.signal) signals.push(this.signal);
      pending = fetch(url, { mode: 'cors', credentials: 'omit', signal: AbortSignal.any(signals) })
        .then((res) => (res.ok ? res.blob() : null))
        .catch(() => null);
      this.pending.set(url, pending);
    }
    return pending.then((blob) => {
      this.signal?.throwIfAborted();
      if (blob === null && !this.unread[kind].includes(url)) this.unread[kind].push(url);
      return blob;
    });
  }
}

const CSS_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const CSS_IMPORT_STRING = /@import\s+(['"])([^'"]+)\1/gi;
const FONT_FACE = /@font-face\s*\{[^}]*\}/gi;
const isInline = (ref: string) => /^(data:|#|about:|blob:)/i.test(ref);

function absolute(ref: string, base: string): string | null {
  try {
    const url = new URL(ref, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Every `url()` of `css` as a `data:` URL; an unreadable one becomes empty and is counted. */
async function inlineCss(
  css: string,
  base: string,
  resources: Resources,
  chain: ReadonlySet<string> = new Set(),
): Promise<string> {
  css = css.replace(CSS_IMPORT_STRING, '@import url("$2")');
  const fonts = new Set<string>();
  for (const face of css.match(FONT_FACE) ?? []) {
    for (const m of face.matchAll(CSS_URL)) fonts.add((m[2] ?? '').trim());
  }
  const imports = new Set<string>();
  for (const m of css.matchAll(/@import\s+url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
    imports.add((m[2] ?? '').trim());
  }
  const refs = new Set(
    Array.from(css.matchAll(CSS_URL), (m) => (m[2] ?? '').trim()).filter(
      (ref) => ref && !isInline(ref),
    ),
  );
  const replacements = new Map<string, string>();
  await Promise.all(
    Array.from(refs, async (ref) => {
      const url = absolute(ref, base);
      const kind: Kind = imports.has(ref) ? 'stylesheets' : fonts.has(ref) ? 'fonts' : 'pictures';
      if (url === null) {
        replacements.set(ref, 'data:,');
        return;
      }
      if (kind === 'stylesheets') {
        if (chain.has(url)) {
          replacements.set(ref, 'data:text/css,');
          return;
        }
        const blob = await resources.blob(url, kind);
        const text = blob
          ? await inlineCss(await blob.text(), url, resources, new Set(chain).add(url))
          : '';
        replacements.set(ref, `data:text/css;base64,${btoa(unescape(encodeURIComponent(text)))}`);
        return;
      }
      const blob = await resources.blob(url, kind);
      replacements.set(ref, blob ? await blobDataUrl(blob) : 'data:,');
    }),
  );
  return css.replace(CSS_URL, (whole, _q: string, ref: string) => {
    const replacement = replacements.get(ref.trim());
    return replacement === undefined ? whole : `url("${replacement}")`;
  });
}

const VIEWPORT_UNIT = /(?<![\w+/=.-])(-?\d*\.?\d+)(s|l|d)?(vh|vw|vmin|vmax)(?![\w+/=])/gi;

/** `100vh` as the frame's px, `50vw` as half its width, and so on. */
export function pinViewportUnits(css: string, size: { width: number; height: number }): string {
  return css.replace(VIEWPORT_UNIT, (_w, amount: string, _k: string | undefined, unit: string) => {
    const lower = unit.toLowerCase();
    const side =
      lower === 'vh'
        ? size.height
        : lower === 'vw'
          ? size.width
          : lower === 'vmin'
            ? Math.min(size.width, size.height)
            : Math.max(size.width, size.height);
    return `${Math.round(Number(amount) * side * 100) / 10_000}px`;
  });
}

const MEDIA_RULE = 4;

/** Media queries judged by a window of the frame's size: kept unwrapped, or dropped. */
class FrameViewport {
  private frame: HTMLIFrameElement | null = null;
  private readonly size: { width: number; height: number };

  constructor(size: { width: number; height: number }) {
    this.size = size;
  }

  matches(query: string): boolean {
    return !query.trim() || this.window().matchMedia(query).matches;
  }

  media(css: string): string {
    if (!/@media/i.test(css)) return css;
    const doc = this.window().document;
    const style = doc.createElement('style');
    style.textContent = css;
    doc.head.append(style);
    try {
      const rules = style.sheet?.cssRules;
      return rules ? this.serialize(rules) : css;
    } finally {
      style.remove();
    }
  }

  dispose() {
    this.frame?.remove();
    this.frame = null;
  }

  private serialize(rules: CSSRuleList): string {
    return Array.from(rules, (rule) => {
      if (rule.type !== MEDIA_RULE) return rule.cssText;
      const media = rule as CSSMediaRule;
      return this.matches(media.media.mediaText) ? this.serialize(media.cssRules) : '';
    }).join('\n');
  }

  private window(): Window {
    if (!this.frame) {
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = `position:fixed;left:-200000px;top:0;border:0;visibility:hidden;width:${this.size.width}px;height:${this.size.height}px`;
      document.body.append(frame);
      void frame.offsetWidth;
      this.frame = frame;
    }
    const win = this.frame.contentWindow;
    if (!win) throw new Error('no viewport');
    return win;
  }
}

/** A script URL, read as the browser reads it: white space and control characters taken out. */
// oxlint-disable-next-line no-control-regex
const CONTROL_OR_SPACE = /[\u0000-\u0020\u007f]/g;
const isScriptUrl = (value: string) =>
  /^(javascript|vbscript):/i.test(value.replaceAll(CONTROL_OR_SPACE, ''));
/** SMIL elements, which set another attribute over time. */
const ANIMATIONS = new Set(['set', 'animate', 'animatetransform', 'animatemotion']);
const URL_ATTRS = ['href', 'xlink:href', 'src', 'action', 'formaction'] as const;
const NAME_START =
  'A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D' +
  '\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const NAME_REST = `${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040`;
const XML_ATTR_NAME = new RegExp(`^(xml:)?[${NAME_START}][${NAME_REST}]*$`, 'u');

/** What would run once the SVG is opened, and what no XML parser reads back. */
function clean(root: Document | DocumentFragment) {
  const doc = root.ownerDocument ?? (root as Document);
  const comments = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const found: Node[] = [];
  while (comments.nextNode()) found.push(comments.currentNode);
  for (const comment of found) comment.parentNode?.removeChild(comment);
  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || (attr.namespaceURI === null && !XML_ATTR_NAME.test(attr.name))) {
        el.removeAttributeNode(attr);
      }
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.localName.toLowerCase();
      if ((URL_ATTRS as readonly string[]).includes(name) && isScriptUrl(attr.value))
        el.removeAttributeNode(attr);
    }
    // An animation that sets a URL or a handler, or animates to a script URL, would run it.
    if (ANIMATIONS.has(el.localName.toLowerCase())) {
      // SVG attribute names keep their case: `attributeName`.
      const target = (el.getAttribute('attributeName') ?? el.getAttribute('attributename') ?? '')
        .trim()
        .toLowerCase();
      const values = ['to', 'from', 'by', 'values'].map((n) => el.getAttribute(n) ?? '');
      if (
        /(^|:)(href|src|action|formaction)$/.test(target) ||
        target.startsWith('on') ||
        values.some((v) => v.split(';').some(isScriptUrl))
      ) {
        el.remove();
        continue;
      }
    }
    if (el instanceof HTMLTemplateElement) clean(el.content);
  }
}

export type Inlined = { svg: string; unread: Unread };

/**
 * One self-contained SVG of the frame's size holding the document, every resource inlined, and
 * viewport units and media queries settled at the frame's size (CANVAS-IO-005).
 */
export async function inlineDocument(
  snapshot: Snapshot,
  options: { signal?: AbortSignal | undefined; background?: string | undefined } = {},
): Promise<Inlined> {
  const doc = new DOMParser().parseFromString(snapshot.html, 'text/html');
  const size = { width: snapshot.width, height: snapshot.height };
  const base = 'about:blank';
  const resources = new Resources(options.signal);
  const viewport = new FrameViewport(size);
  try {
    for (const el of doc.querySelectorAll('script, noscript, base, iframe, object, embed')) {
      el.remove();
    }
    for (const el of doc.querySelectorAll('link:not([rel~="stylesheet"])')) el.remove();
    clean(doc);
    const settle = async (css: string, at: string) =>
      viewport.media(await inlineCss(pinViewportUnits(css, size), at, resources));
    const work: Promise<void>[] = [];
    for (const link of doc.querySelectorAll('link[rel~="stylesheet"]')) {
      work.push(
        (async () => {
          const href = absolute(link.getAttribute('href') ?? '', base);
          const blob = href ? await resources.blob(href, 'stylesheets') : null;
          if (!blob || !href) {
            link.remove();
            return;
          }
          const style = doc.createElement('style');
          const media = link.getAttribute('media');
          if (media) style.setAttribute('media', media);
          style.textContent = await settle(await blob.text(), href);
          link.replaceWith(style);
        })(),
      );
    }
    for (const style of doc.querySelectorAll('style')) {
      work.push(
        (async () => {
          const at = style.getAttribute('data-uo-export-href') ?? base;
          style.removeAttribute('data-uo-export-href');
          style.textContent = await settle(style.textContent ?? '', at);
        })(),
      );
    }
    for (const el of doc.querySelectorAll('[style]')) {
      const inline = pinViewportUnits(el.getAttribute('style') ?? '', size);
      el.setAttribute('style', inline);
      if (!/url\(/i.test(inline)) continue;
      work.push(
        (async () => {
          el.setAttribute('style', await inlineCss(inline, base, resources));
        })(),
      );
    }
    for (const img of doc.querySelectorAll('img, input[type="image"], video[poster]')) {
      const attr = img.tagName === 'VIDEO' ? 'poster' : 'src';
      const kept = img.getAttribute('data-uo-export-size');
      img.removeAttribute('data-uo-export-size');
      const raw = img.getAttribute(attr);
      if (!raw || isInline(raw)) continue;
      work.push(
        (async () => {
          const url = absolute(raw, base);
          const blob = url ? await resources.blob(url, 'pictures') : null;
          if (blob) {
            img.setAttribute(attr, await blobDataUrl(blob));
            return;
          }
          // Left out, its box kept: what is behind shows (CANVAS-IO-009).
          img.setAttribute(attr, TRANSPARENT_GIF);
          const [w, h] = (kept ?? '').split(' ').map(Number);
          const el = img as HTMLElement;
          if (w !== undefined && h !== undefined && Number.isFinite(w) && Number.isFinite(h)) {
            el.style.width = `${w}px`;
            el.style.height = `${h}px`;
          }
        })(),
      );
    }
    for (const image of doc.querySelectorAll('image')) {
      const attr = image.hasAttribute('href') ? 'href' : 'xlink:href';
      const raw = image.getAttribute(attr);
      if (!raw || isInline(raw)) continue;
      work.push(
        (async () => {
          const url = absolute(raw, base);
          const blob = url ? await resources.blob(url, 'pictures') : null;
          image.setAttribute(attr, blob ? await blobDataUrl(blob) : TRANSPARENT_GIF);
        })(),
      );
    }
    await Promise.all(work);
    options.signal?.throwIfAborted();
    for (const style of doc.querySelectorAll('style[media]')) {
      if (viewport.matches(style.getAttribute('media') ?? '')) style.removeAttribute('media');
      else style.remove();
    }
  } finally {
    viewport.dispose();
  }
  // The canvas's background (the root's, else the body's) fills the frame, as on the stage.
  const root = doc.documentElement;
  const canvasGround = root.getAttribute('data-uo-export-ground');
  root.removeAttribute('data-uo-export-ground');
  const body = new XMLSerializer().serializeToString(root);
  const { width, height } = size;
  const fills = [options.background, canvasGround].filter((fill): fill is string => !!fill);
  const ground = fills
    .map((fill) => `<rect width="${width}" height="${height}" fill="${escapeAttr(fill)}"/>`)
    .join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `${ground}<foreignObject x="0" y="0" width="${width}" height="${height}">${body}</foreignObject></svg>`;
  return { svg, unread: resources.unread };
}

const escapeAttr = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

// --- Drawing -------------------------------------------------------------------------------

export type ImageType = 'png' | 'jpg';

function loadImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const abort = () => reject(signal?.reason ?? new DOMException('Stopped', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
    image.addEventListener('load', () => {
      signal?.removeEventListener('abort', abort);
      resolve(image);
    });
    image.addEventListener('error', () => {
      signal?.removeEventListener('abort', abort);
      reject(new Error('The frame could not be drawn.'));
    });
    image.src = url;
  });
}

/** An SVG as an image the canvas can draw and still encode (a `data:` URL, not a blob). */
export const svgImage = (svg: string, signal?: AbortSignal) =>
  loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, signal);

export function encodeCanvas(canvas: HTMLCanvasElement, type: ImageType): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be made.'))),
        type === 'jpg' ? 'image/jpeg' : 'image/png',
        type === 'jpg' ? 0.9 : undefined,
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function newCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The image could not be made.');
  return { canvas, ctx };
}

/** A frame (or the `clip` of it) drawn at `scale`, over white for JPG. */
export async function drawFrame(
  inlined: Inlined,
  size: { width: number; height: number },
  options: {
    scale: number;
    type: ImageType;
    clip?: { x: number; y: number; width: number; height: number } | undefined;
    signal?: AbortSignal | undefined;
  },
): Promise<Blob> {
  const image = await svgImage(inlined.svg, options.signal);
  const clip = options.clip ?? { x: 0, y: 0, width: size.width, height: size.height };
  const out = pixelSize(clip, options.scale);
  const { canvas, ctx } = newCanvas(out.width, out.height);
  if (options.type === 'jpg') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
  }
  ctx.drawImage(
    image,
    -Math.round(clip.x * options.scale),
    -Math.round(clip.y * options.scale),
    Math.round(size.width * options.scale),
    Math.round(size.height * options.scale),
  );
  return encodeCanvas(canvas, options.type);
}

export type Placed = { inlined: Inlined; box: Box };

/**
 * One Image (CANVAS-IO-004): each frame drawn at its place on the page, turned by its rotation,
 * in the order given (stack order), over the page's background, cropped to their combined box.
 */
export async function drawOneImage(
  frames: readonly Placed[],
  options: {
    scale: number;
    type: ImageType;
    background?: string | undefined;
    signal?: AbortSignal | undefined;
  },
): Promise<Blob> {
  const bounds = unionBounds(frames.map((f) => f.box));
  const out = pixelSize(bounds, options.scale);
  const { canvas, ctx } = newCanvas(out.width, out.height);
  if (options.type === 'jpg') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
  }
  if (options.background) {
    ctx.fillStyle = options.background;
    ctx.fillRect(0, 0, out.width, out.height);
  }
  for (const { inlined, box } of frames) {
    const image = await svgImage(inlined.svg, options.signal);
    ctx.save();
    ctx.scale(options.scale, options.scale);
    ctx.translate(box.x - bounds.x + box.width / 2, box.y - bounds.y + box.height / 2);
    ctx.rotate(((box.rotation ?? 0) * Math.PI) / 180);
    ctx.drawImage(image, -box.width / 2, -box.height / 2, box.width, box.height);
    ctx.restore();
  }
  return encodeCanvas(canvas, options.type);
}

/** One Image as an SVG: a `<foreignObject>` per frame, placed and turned, over the background. */
export function oneImageSvg(frames: readonly Placed[], background?: string): string {
  const bounds = unionBounds(frames.map((f) => f.box));
  const w = Math.max(1, Math.ceil(bounds.width));
  const h = Math.max(1, Math.ceil(bounds.height));
  const parts = frames.map(({ inlined, box }) => {
    const x = box.x - bounds.x;
    const y = box.y - bounds.y;
    const turn = box.rotation
      ? ` transform="rotate(${box.rotation} ${x + box.width / 2} ${y + box.height / 2})"`
      : '';
    // The frame's own SVG, placed: an inner <svg> takes x and y.
    const inner = inlined.svg.replace(/^<svg /, `<svg x="${x}" y="${y}" `);
    return `<g${turn}>${inner}</g>`;
  });
  const ground = background ? `<rect width="${w}" height="${h}" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${ground}${parts.join('')}</svg>`;
}

/**
 * The frame as one `.html` file (CANVAS-IO-007): the render form without ids or a runtime slot,
 * every asset a `data:` URL, and the font faces given inlined the same way.
 */
export async function frameHtmlFile(
  source: ExportSource,
  frame: string,
  signal?: AbortSignal,
): Promise<{ html: string; unread: Unread }> {
  const rendered = await renderWithData(source, frame);
  let html = rendered.html.replaceAll(/(<[A-Za-z][^<>]*?)\s+data-uo-id="[^"]*"/g, '$1');
  const resources = new Resources(signal);
  // Font faces the browser would fetch (Google Fonts) are inlined, so the file needs no network.
  const block = /(<style data-uo-fonts[^>]*>)([\s\S]*?)(<\/style>)/i.exec(html);
  if (block && /url\(/i.test(block[2] ?? '')) {
    const inlined = await inlineCss(block[2] ?? '', 'about:blank', resources);
    html = html.replace(block[0], `${block[1]}${inlined}${block[3]}`);
  }
  // A page that reads the workbook (HTML-DATA-002) finds `usual.links` in the file, whose reads
  // fail as `unavailable`: there is no workbook beside the file.
  if (/\busual\s*\.\s*links\b/.test(html)) {
    const head = /<head\b[^>]*>/i.exec(html);
    html = head ? html.replace(head[0], `${head[0]}${OFFLINE_LINKS}`) : `${OFFLINE_LINKS}${html}`;
  }
  return { html, unread: resources.unread };
}

/** `usual.links` in an exported file (HTML-IO-001). */
const OFFLINE_LINKS =
  '<script>(()=>{const e=()=>Object.assign(new Error("This page was exported: it has no workbook to read."),{code:"unavailable"});' +
  'Object.defineProperty(window,"usual",{value:Object.freeze({links:Object.freeze({get:()=>Promise.reject(e()),' +
  'watch:(r,f)=>{queueMicrotask(()=>f(null,e()));return()=>{}}})})})})();</script>';

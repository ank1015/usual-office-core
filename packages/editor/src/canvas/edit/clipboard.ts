// The canvas clipboard: Copy, Cut, Paste, Paste Over and Paste to Replace for picked elements
// (CANVAS-EDIT-039) and selected frames (CANVAS-IO-017), and pasted elements onto the bare page
// (CANVAS-STAGE-035). One command per key, whatever is selected.
import type { Op } from '@usual-office/core/canvas';

import { showToast } from '../../editor/toast.tsx';
import { preferencesOf } from '../../host.tsx';
import { readPreference, writePreference } from '../../preferences.ts';
import type { ActionContext, CanvasAction } from '../actions.ts';
import { fastBytesHash, type CanvasMirror } from '../mirror.ts';
import { pageFrameOf } from '../page/pageView.ts';
import type { CanvasSession } from '../session.ts';
import { toDesign } from '../stage/camera.ts';
import { stageOf } from '../stage/controller.ts';
import { drawingMarkup, FRAME_SOURCE, shellHtml } from '../stage/drawing.ts';
import { newId, selectedFrames } from '../stage/frames.ts';
import {
  carriedBlock,
  carryCss,
  mergeCarried,
  predictRenames,
  renameIds,
  stylesOf,
  type Subtree,
} from './carry.ts';
import { editOf, outermostIds, toLocal } from './controller.ts';
import { bodyOf, isLocked, treeOrder } from './model.ts';
import { remapTargets } from './remap.ts';
import { clipboardImport } from '../io/importCommands.ts';
import {
  MAX_PICTURE_BYTES,
  MAX_VIDEO_BYTES,
  pictureMime,
  VIDEO_FALLBACK,
  videoMime,
  videoSize,
} from '../io/importFiles.ts';
import { cleanSvgMarkup, looksLikeSvg, svgSize, withSvgNamespace } from '../io/svgImport.ts';

// What Copy keeps for another canvas (in this page or, with a host that keeps preferences across
// pages, another): among the host's preferences.
const STORE = 'canvas-frame-clipboard';
const META = /^\s*<meta\s+name="uo-clipboard"\s+content="([^"]*)"\s*\/?>/i;

type StoredFrames = {
  token: string;
  frames: {
    /** The frame's id when copied, for CANVAS-PROTO-010 (absent in older stores). */
    id?: string;
    name: string;
    dx: number;
    dy: number;
    width: number;
    height: number;
    rotation: number;
    hidden: boolean;
    standalone: boolean;
    html: string;
  }[];
  assets: StoredAsset[];
};

type StoredAsset = { id: string; name: string; mime: string; bytes: string };

/** The assets of the last copied elements, under the copy's token. */
const ELEMENT_ASSETS = 'canvas-element-clipboard';

// One for the page, as the system's clipboard is: elements copied in one editor paste in another.
// Where they came from (`copiedFrom`) is a frame ID, which only its own canvas has.
/** What was last copied here, when the system clipboard cannot be read back. */
let fallback: { html: string; text: string } | null = null;
/**
 * Where copied elements came from, for Paste Over, with their floating bounds in that frame
 * (design px) and the copy's shape, so a paste of the same copy can land where they were.
 */
let copiedFrom: {
  frame: string;
  after: string;
  shape: string;
  bounds: { x: number; y: number; width: number; height: number } | null;
} | null = null;

function scope(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) =>
    b.toString(36).padStart(2, '0'),
  )
    .join('')
    .slice(0, 8);
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function unbase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/**
 * The canvas's own clipboard format: the copy as written, with its `uo-clipboard` marker.
 * Chromium sanitizes `text/html` read through the async clipboard, dropping the marker, but
 * leaves a custom `web ` format as it was.
 */
const OWN = 'web application/x-uo-canvas';

function ownFormat(): boolean {
  const supports = (ClipboardItem as unknown as { supports?: (type: string) => boolean }).supports;
  return typeof supports === 'function' && supports.call(ClipboardItem, OWN);
}

/** The copy being written: a paste waits for it, so it reads what was just copied. */
let writing: Promise<void> = Promise.resolve();

function write(html: string, text: string): Promise<void> {
  fallback = { html, text };
  writing = writeNow(html, text);
  return writing;
}

async function writeNow(html: string, text: string): Promise<void> {
  const item = (own: boolean) =>
    new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
      ...(own && { [OWN]: new Blob([html], { type: OWN.slice(4) }) }),
    });
  try {
    await navigator.clipboard.write([item(ownFormat())]);
  } catch {
    try {
      await navigator.clipboard.write([item(false)]);
    } catch {
      /* The fallback keeps it for this tab. */
    }
  }
}

async function read(): Promise<{ html: string | null; text: string | null; files: File[] }> {
  await writing;
  try {
    const items = await navigator.clipboard.read();
    let html: string | null = null;
    let own: string | null = null;
    let text: string | null = null;
    const files: File[] = [];
    for (const item of items) {
      if (own === null && item.types.includes(OWN)) own = await (await item.getType(OWN)).text();
      if (html === null && item.types.includes('text/html'))
        html = await (await item.getType('text/html')).text();
      if (text === null && item.types.includes('text/plain'))
        text = await (await item.getType('text/plain')).text();
      const image = item.types.find((t) => t.startsWith('image/') && t !== 'image/svg+xml');
      if (image) {
        const blob = await item.getType(image);
        files.push(new File([blob], `image.${image.slice(6)}`, { type: image }));
      }
    }
    if (own !== null) return { html: own, text, files };
    // The marker was sanitized away, but the clipboard still holds this tab's copy.
    if (fallback && html !== null && !META.test(html) && text === fallback.text)
      return { html: fallback.html, text, files };
    return { html, text, files };
  } catch {
    return { html: null, text: null, files: [], ...fallback };
  }
}

// Copying.

/**
 * Elements with their carried CSS (CANVAS-EDIT-039): each root's source form marked with a fresh
 * scope, and the frame's rules that reach them, scoped.
 */
export function carriedOf(session: CanvasSession, frame: string, ids: readonly string[]) {
  const canvas = session.canvas;
  const parts: string[] = [];
  const scopes: string[] = [];
  for (const id of ids) {
    const s = scope();
    scopes.push(s);
    const html = canvas.elementHtml(frame, id, { form: 'source' });
    parts.push(html.replace(/^<([a-zA-Z][\w:-]*)/, `<$1 data-uo-carried-scope="${s}"`));
  }
  // The elements of each copied subtree, for matching the frame's rules.
  const tree = canvas.elementTree(frame);
  const subtree = (root: string) => {
    const at = tree.findIndex((e) => e.id === root);
    const depth = tree[at]?.depth ?? 0;
    const out: string[] = [];
    for (let i = at; i >= 0 && i < tree.length; i++) {
      const e = tree[i];
      if (!e || (i > at && e.depth <= depth)) break;
      out.push(e.id);
    }
    return out;
  };
  const { sheets } = stylesOf(canvas.frameHtml(frame, { form: 'source' }));
  const css = ids
    .map((id, i) => carryCss(sheets, subtreeOf(canvas, frame, subtree(id)), scopes[i] ?? scope()))
    .filter(Boolean)
    .join('\n');
  return { parts, scopes, css };
}

/**
 * A copied subtree for the carried CSS (CANVAS-EDIT-039): matched in the frame by the engine, and
 * alone in a detached copy of its source. When the copy's elements do not line up with the
 * frame's, the copy is taken to match as the frame does.
 */
function subtreeOf(
  canvas: CanvasSession['canvas'],
  frame: string,
  members: readonly string[],
): Subtree {
  const indexes = (test: (i: number) => boolean) => {
    const out = new Set<number>();
    members.forEach((_, i) => {
      if (test(i)) out.add(i);
    });
    return out;
  };
  const cache = new Map<string, Set<number>>();
  const matched = (selector: string) => {
    const cached = cache.get(selector);
    if (cached) return cached;
    let hits: number[];
    try {
      hits = canvas.matchSelectors(frame, members, [selector])[0] ?? [];
    } catch {
      hits = [];
    }
    const set = new Set(hits);
    cache.set(selector, set);
    return set;
  };
  const template = document.createElement('template');
  template.innerHTML = members[0] ? canvas.elementHtml(frame, members[0], { form: 'source' }) : '';
  const root = template.content.firstElementChild;
  const detached = root ? [root, ...root.querySelectorAll('*')] : [];
  const aligned = detached.length === members.length;
  return {
    matched,
    local: (selector) =>
      aligned
        ? indexes((i) => {
            try {
              return detached[i]?.matches(selector) ?? false;
            } catch {
              return false;
            }
          })
        : matched(selector),
    path: (index) => {
      const steps: string[] = [];
      for (let el = detached[index]; el && el !== root; el = el.parentElement ?? undefined) {
        const parent = el.parentElement;
        if (!parent) break;
        steps.unshift(`:nth-child(${[...parent.children].indexOf(el) + 1})`);
      }
      return steps;
    },
    rootMatches: (selector) => matched(selector).has(0),
  };
}

/** The stored assets that `html` names (`asset:<id>`), with their bytes. */
function assetsOf(canvas: CanvasSession['canvas'], html: string): StoredAsset[] {
  const entries = canvas.assets();
  const out: StoredAsset[] = [];
  for (const id of new Set([...html.matchAll(/asset:([\w-]+)/g)].map((m) => m[1] ?? ''))) {
    const entry = entries.find((a) => a.id === id);
    if (entry)
      out.push({
        id,
        name: entry.name,
        mime: entry.mime,
        bytes: base64(canvas.assetBytes(id)),
      });
  }
  return out;
}

/**
 * The picked elements' clipboard: marked roots, their carried CSS, then their HTML. The assets
 * they name go with the copy, stored under its token as copied frames' are (CANVAS-EDIT-039).
 */
function elementsClip(session: CanvasSession, frame: string, ids: readonly string[]) {
  const { parts, css } = carriedOf(session, frame, ids);
  const assets = assetsOf(session.canvas, parts.join(''));
  const token = assets.length > 0 ? ` ${scope()}${scope()}` : '';
  if (token) store(session, ELEMENT_ASSETS, { token: token.trim(), frames: [], assets });
  const html = `<meta name="uo-clipboard" content="elements${token}">${css ? `<style>${css}</style>` : ''}${parts.join('')}`;
  return { html, text: parts.join('\n') };
}

function framesClip(session: CanvasSession, frames: ReturnType<typeof selectedFrames>) {
  const canvas = session.canvas;
  const left = Math.min(...frames.map((f) => f.x));
  const top = Math.min(...frames.map((f) => f.y));
  const token = scope() + scope();
  const assets = new Map<string, StoredFrames['assets'][number]>();
  const entries = canvas.assets();
  const stored: StoredFrames = {
    token,
    frames: frames.map((f) => {
      for (const ref of canvas.frameAssets(f.id).refs) {
        if (ref.missing || assets.has(ref.asset)) continue;
        const entry = entries.find((a) => a.id === ref.asset);
        if (entry)
          assets.set(ref.asset, {
            id: entry.id,
            name: entry.name,
            mime: entry.mime,
            bytes: base64(canvas.assetBytes(entry.id)),
          });
      }
      return {
        id: f.id,
        name: f.name,
        dx: f.x - left,
        dy: f.y - top,
        width: f.width,
        height: f.height,
        rotation: f.rotation,
        hidden: f.hidden,
        standalone: f.standalone,
        html: canvas.frameHtml(f.id, { form: 'source' }),
      };
    }),
    assets: [...assets.values()],
  };
  store(session, STORE, stored);
  const sources = stored.frames.map((f) => f.html);
  return {
    html: `<meta name="uo-clipboard" content="frames ${token}">${sources.join('')}`,
    text: sources.join('\n'),
  };
}

function store(session: CanvasSession, key: string, stored: StoredFrames): void {
  writePreference(preferencesOf(session.editor), key, stored);
}

function storedUnder(session: CanvasSession, key: string, token: string): StoredFrames | null {
  const found = readPreference<StoredFrames | null>(preferencesOf(session.editor), key, null);
  return found?.token === token ? found : null;
}

const storedFrames = (session: CanvasSession, token: string) => storedUnder(session, STORE, token);

/**
 * The batch's `addAsset`s for stored assets: one this canvas has with the same bytes is used as
 * it is, one whose id is taken by other bytes gets a new id, the rest keep theirs. Returns the
 * renames.
 */
function bringAssets(
  canvas: CanvasSession['canvas'],
  assets: readonly StoredAsset[],
  ops: Op[],
  mirror?: CanvasMirror,
): Map<string, string> {
  const have = new Map((mirror ? mirror.assets : canvas.assets()).map((a) => [a.id, a]));
  const renamed = new Map<string, string>();
  for (const a of assets) {
    const bytes = unbase64(a.bytes);
    const existing = have.get(a.id);
    if (existing) {
      // The size and hash rule most out without reading the bytes; a match is then checked.
      if (
        existing.size === bytes.length &&
        (!mirror || mirror.assetHashes[a.id] === fastBytesHash(bytes))
      ) {
        const mine = canvas.assetBytes(a.id);
        if (mine.every((b, i) => b === bytes[i])) continue;
      }
      const id = newId('a');
      renamed.set(a.id, id);
      ops.push({ type: 'addAsset', id, name: a.name, mime: a.mime, bytes });
    } else ops.push({ type: 'addAsset', id: a.id, name: a.name, mime: a.mime, bytes });
  }
  return renamed;
}

const renamedAssets = (html: string, renamed: ReadonlyMap<string, string>) =>
  html.replace(/asset:([\w-]+)/g, (m, id: string) => {
    const to = renamed.get(id);
    return to ? `asset:${to}` : m;
  });

/**
 * Pasted HTML from elsewhere with its `data:` pictures made assets (CANVAS-EDIT-033), so the
 * paste is not refused for inline data. Other `data:` URLs are left for the engine to refuse.
 */
function dataPictures(html: string, ops: Op[]): string {
  return html.replace(
    /data:(image\/[\w.+-]+)(;[\w-]+=[\w-]+)*(;base64)?,([^"')\s]*)/gi,
    (whole, mime: string, _params: string, b64: string | undefined, data: string) => {
      let bytes: Uint8Array;
      try {
        bytes = b64
          ? unbase64(data.replaceAll(/\s/g, ''))
          : new TextEncoder().encode(decodeURIComponent(data));
      } catch {
        return whole;
      }
      const type = mime.toLowerCase() === 'image/svg+xml' ? 'image/svg+xml' : pictureMime(bytes);
      if (!type || bytes.length > MAX_PICTURE_BYTES) return whole;
      const id = newId('a');
      ops.push({ type: 'addAsset', id, name: 'Image', mime: type, bytes });
      return `asset:${id}`;
    },
  );
}

function picked(session: CanvasSession) {
  const p = session.view.picked;
  return p && p.elements.length > 0 ? p : null;
}

function outer(session: CanvasSession, frame: string, ids: readonly string[]): string[] {
  const edit = editOf(session);
  return treeOrder(
    session.canvas,
    frame,
    outermostIds(ids, (id) => edit.ancestors(frame, id)),
  );
}

export function copy(cx: ActionContext, cut: boolean): Promise<void> {
  const running = copyNow(cx, cut);
  writing = running.catch(() => undefined);
  return running;
}

async function copyNow(cx: ActionContext, cut: boolean): Promise<void> {
  const session = cx.session;
  const p = picked(session);
  if (p) {
    const picks = outer(session, p.frame, p.elements);
    // The round trip first: a move still on its way lands, so the copy is of the elements as
    // they are now (its HTML and its bounds).
    const located =
      (await editOf(session).bus(p.frame).request('uo:locate', { elements: picks })) ?? [];
    const ids = picks.filter((id) => {
      try {
        session.canvas.element(p.frame, id);
        return true;
      } catch {
        return false;
      }
    });
    if (ids.length === 0) return;
    const clip = elementsClip(session, p.frame, ids);
    const rects = located.flatMap((l) => (ids.includes(l.id) && l.rect ? [l.rect] : []));
    copiedFrom = {
      frame: p.frame,
      after: ids.at(-1) ?? '',
      shape: shapeOf(clip.html),
      bounds: rects.length > 0 ? unionRect(rects) : null,
    };
    await write(clip.html, clip.text);
    if (cut && !ids.some((id) => isLocked(session.canvas, p.frame, id)))
      session.apply({ type: 'removeElements', frame: p.frame, elements: ids });
    return;
  }
  const frames = selectedFrames(session);
  if (frames.length === 0) return;
  const clip = framesClip(session, frames);
  await write(clip.html, clip.text);
  if (cut) {
    const gone = frames.filter((f) => !f.locked);
    if (gone.length > 0) session.apply(gone.map((f): Op => ({ type: 'deleteFrame', frame: f.id })));
  }
}

// Pasting.

type Mode = 'paste' | 'over' | 'replace';

/** Pasted elements' HTML with fresh scopes, and their carried CSS with the scopes renamed. */
function freshScopes(html: string): { body: string; css: string } {
  const renames = new Map<string, string>();
  const rename = (old: string) => {
    let next = renames.get(old);
    if (!next) renames.set(old, (next = scope()));
    return next;
  };
  let css = '';
  // Only the carried block that leads the copy: a copied element's own `style` children stay.
  const body = html
    .replace(META, '')
    .replace(/^\s*<style\b[^>]*>([\s\S]*?)<\/style>/i, (_, text: string) => {
      css = text;
      return '';
    })
    .replace(
      /data-uo-carried-scope="([^"]*)"/g,
      (_, s: string) => `data-uo-carried-scope="${rename(s)}"`,
    );
  css = css.replace(
    /data-uo-carried-scope="([^"]*)"/g,
    (_, s: string) => `data-uo-carried-scope="${rename(s)}"`,
  );
  return { body: body.trim(), css };
}

function stageCentre(session: CanvasSession) {
  const stage = stageOf(session);
  return toDesign(session.view.camera, stage.centre());
}

/** The HTML ids in some HTML, in tree order. */
export function htmlIds(html: string): string[] {
  const t = document.createElement('template');
  t.innerHTML = html;
  return [...t.content.querySelectorAll('[id]')].map((e) => e.id);
}

/**
 * The `setHeadBlock` merging carried CSS into a frame (CANVAS-EDIT-039): `#id` and `url(#id)`
 * follow the ids the batch's `renameIds` gives `html`, clashing keyframes and fonts are renamed.
 */
export function carriedOps(
  canvas: CanvasSession['canvas'],
  frame: string,
  html: string,
  css: string,
  mode: 'clashes' | 'all',
): Op | null {
  if (!css.trim()) return null;
  const source = canvas.frameHtml(frame, { form: 'source' });
  const { sheets, carried } = stylesOf(source);
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const used = new Set([...doc.querySelectorAll('[id]')].map((e) => e.id));
  const renamed = predictRenames(used, htmlIds(html), mode);
  const merged = mergeCarried(carried, renameIds(css, renamed), sheets);
  return merged ? { type: 'setHeadBlock', frame, html: carriedBlock(merged) } : null;
}

/** Elements into a frame: after the pick (or the copy's place), or at the end of its body. */
function pasteIntoFrame(
  session: CanvasSession,
  frame: string,
  html: string,
  mode: Mode,
  before: readonly Op[] = [],
  inBody = false,
): void {
  const canvas = session.canvas;
  const { body, css } = freshScopes(html);
  if (!body) return;
  const p = picked(session);
  const target = p && p.frame === frame && !inBody ? outer(session, frame, p.elements) : [];
  const exists = (id: string) => {
    try {
      canvas.element(frame, id);
      return true;
    } catch {
      return false;
    }
  };
  const to =
    mode === 'replace' && target[0]
      ? { element: target[0], place: 'before' as const }
      : mode === 'over' && copiedFrom?.frame === frame && exists(copiedFrom.after)
        ? { element: copiedFrom.after, place: 'after' as const }
        : target.at(-1)
          ? { element: target.at(-1) ?? '', place: 'after' as const }
          : { element: bodyOf(canvas, frame) ?? '', place: 'last' as const };
  const ops: Op[] = [
    ...before,
    { type: 'insertElements', frame, to, html: body, renameIds: 'clashes' },
  ];
  const block = carriedOps(canvas, frame, body, css, 'clashes');
  if (block) ops.push(block);
  if (mode === 'replace' && p && target.length > 0) {
    if (target.some((id) => isLocked(canvas, frame, id))) return;
    ops.push({ type: 'removeElements', frame, elements: target });
  }
  const join = `paste:${++pastes}`;
  const applied = session.apply(ops, { join });
  const added = applied?.changes.find((c) => c.frame === frame)?.elements?.added ?? [];
  const roots = outermostIds(added, (id) => editOf(session).ancestors(frame, id));
  if (roots.length === 0) return;
  editOf(session).pick(frame, roots);
  const from = copiedFrom && copiedFrom.shape === shapeOf(html) ? copiedFrom.bounds : null;
  void placePasted(session, frame, roots, join, mode === 'replace' ? 'inside' : mode, from);
}

// Shared by every editor on the page: it only makes each paste's ID unique.
let pastes = 0;

type Rect = { x: number; y: number; width: number; height: number };

function unionRect(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * A copy's shape: its elements' tags and text. The system clipboard may rewrite attributes on the
 * way back, so this is what tells a paste of the last copy from other HTML.
 */
function shapeOf(html: string): string {
  const t = document.createElement('template');
  t.innerHTML = html.replace(META, '');
  const tags = [...t.content.querySelectorAll('*')].map((e) => e.localName).join(',');
  return `${tags}|${(t.content.textContent ?? '').replace(/\s+/g, ' ').trim()}`;
}

/** The part of a frame the stage shows, in the frame's design px, or null when none is. */
function visibleIn(session: CanvasSession, frame: Rect): Rect | null {
  const stage = stageOf(session);
  if (!stage.element) return null;
  const a = stage.area();
  const camera = session.view.camera;
  const from = toDesign(camera, { x: a.x, y: a.y });
  const to = toDesign(camera, { x: a.x + a.width, y: a.y + a.height });
  const x = Math.max(from.x - frame.x, 0);
  const y = Math.max(from.y - frame.y, 0);
  const right = Math.min(to.x - frame.x, frame.width);
  const bottom = Math.min(to.y - frame.y, frame.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

const within = (r: Rect, box: Rect) =>
  r.x >= box.x &&
  r.y >= box.y &&
  r.x + r.width <= box.x + box.width &&
  r.y + r.height <= box.y + box.height;

/**
 * Where pasted floating elements land, moved together as a second batch in the same undo step.
 * A paste of the last copy goes back to the copied spot in the frame (whatever group it came
 * out of) when that spot is in view; Paste Over always does. Otherwise elements already in view
 * stay, and others go to the middle of the frame's visible part, or of the frame when none of it
 * shows. A flowing layer pasted where nothing lays it out is made floating first.
 */
async function placePasted(
  session: CanvasSession,
  frame: string,
  roots: readonly string[],
  join: string,
  mode: 'paste' | 'over' | 'inside',
  from: Rect | null,
): Promise<void> {
  const edit = editOf(session);
  const bus = edit.bus(frame);
  const canvas = session.canvas;
  const parentOf = (id: string) => canvas.element(frame, id).parent ?? '';
  const parents = [...new Set(roots.map(parentOf))].filter((id) => id !== '');
  const [located, computed, laid] = await Promise.all([
    bus.request('uo:locate', { elements: [...roots, ...parents] }),
    bus.request('uo:computed', {
      elements: [...roots],
      properties: ['position'],
      fromTextRun: false,
    }),
    bus.request('uo:computed', { elements: parents, properties: ['display'], fromTextRun: false }),
  ]);
  const floating = new Set(
    (computed ?? [])
      .filter((c) => c.values.position === 'absolute' || c.values.position === 'fixed')
      .map((c) => c.id),
  );
  // A layer copied out of an auto layout comes in flowing. Where its new parent lays nothing
  // out, it would sit at the parent's start: it becomes a floating layer and is placed too.
  const laidOut = new Set(
    (laid ?? []).filter((c) => /flex|grid/.test(c.values.display ?? '')).map((c) => c.id),
  );
  const loose = new Set(
    (computed ?? [])
      .filter((c) => c.values.position === 'static' && !laidOut.has(parentOf(c.id)))
      .map((c) => c.id),
  );
  const rectOf = new Map((located ?? []).flatMap((l) => (l.rect ? [[l.id, l.rect] as const] : [])));
  const rects = (located ?? []).flatMap((l) =>
    (floating.has(l.id) || loose.has(l.id)) && l.rect ? [l.rect] : [],
  );
  if (rects.length === 0) return;
  const size = edit.frame(frame);
  if (!size) return;
  const now = unionRect(rects);
  const whole = { x: 0, y: 0, width: size.width, height: size.height };
  const view = mode === 'inside' ? null : visibleIn(session, size);
  let want: { x: number; y: number } | null = null;
  if (from && (mode === 'over' || (view && within(from, view)))) want = from;
  else if (view && within(now, view) && loose.size === 0) return;
  else if (view && within(now, view)) want = now;
  else if (view)
    want = { x: view.x + (view.width - now.width) / 2, y: view.y + (view.height - now.height) / 2 };
  else if (within(now, whole) && loose.size === 0) return;
  else if (within(now, whole)) want = now;
  else want = { x: (size.width - now.width) / 2, y: (size.height - now.height) / 2 };
  const dx = Math.round(want.x - now.x);
  const dy = Math.round(want.y - now.y);
  if (loose.size > 0) {
    const pinned: Op[] = [...loose].flatMap((id) => {
      const rect = rectOf.get(id);
      if (!rect) return [];
      const parent = parentOf(id);
      // The body is not a containing block: its layers are placed from the frame's origin.
      const origin = canvas.element(frame, parent).tag === 'body' ? null : rectOf.get(parent);
      return [
        {
          type: 'setStyle' as const,
          frame,
          element: id,
          styles: {
            position: 'absolute',
            left: `${Math.round(rect.x + dx - (origin?.x ?? 0))}px`,
            top: `${Math.round(rect.y + dy - (origin?.y ?? 0))}px`,
            'flex-shrink': null,
          },
        },
      ];
    });
    session.apply(pinned, { join });
  }
  if ((dx === 0 && dy === 0) || floating.size === 0) return;
  const ops = await edit.geometryOps(frame, { kind: 'nudge', dx, dy }, [...floating]);
  edit.applyLive(frame, ops, { join });
}

/** Copied elements with nothing selected: a new 640 × 480 frame holding them (STAGE-035). */
function pasteAsFrame(
  session: CanvasSession,
  html: string,
  at?: { x: number; y: number },
  before: readonly Op[] = [],
): void {
  const { body, css } = freshScopes(html);
  if (!body) return;
  const width = 640;
  const height = 480;
  const centre = at ? { x: at.x + width / 2, y: at.y + height / 2 } : stageCentre(session);
  const id = newId('f');
  let source = FRAME_SOURCE.replace('</body>', `${body}</body>`);
  if (css) source = source.replace('</head>', `${carriedBlock(css)}</head>`);
  session.apply(
    [
      ...before,
      {
        type: 'addFrame',
        id,
        page: session.view.page,
        x: Math.round(centre.x - width / 2),
        y: Math.round(centre.y - height / 2),
        width,
        height,
        html: source,
      },
    ],
    { select: [id] },
  );
}

/** Copied frames (CANVAS-IO-017): one batch adding their assets and the frames. */
function pasteFrames(cx: ActionContext, stored: StoredFrames, mode: Mode): void {
  const session = cx.session;
  const canvas = session.canvas;
  const ops: Op[] = [];
  const renamed = bringAssets(canvas, stored.assets, ops, session.mirror);
  const source = (html: string) => renamedAssets(html, renamed);
  const width = Math.max(...stored.frames.map((f) => f.dx + f.width));
  const height = Math.max(...stored.frames.map((f) => f.dy + f.height));
  const added: string[] = [];
  const place = (left: number, top: number, page: string, index?: number) => {
    const ids = stored.frames.map(() => newId('f'));
    const targets = new Map<string, string>();
    for (const [i, f] of stored.frames.entries()) if (f.id) targets.set(f.id, ids[i] ?? '');
    for (const [i, f] of stored.frames.entries()) {
      const id = ids[i] ?? newId('f');
      added.push(id);
      ops.push({
        type: 'addFrame',
        id,
        page,
        name: f.name,
        x: Math.round(left + f.dx),
        y: Math.round(top + f.dy),
        width: f.width,
        height: f.height,
        rotation: f.rotation,
        hidden: f.hidden,
        standalone: f.standalone,
        html: remapTargets(source(f.html), targets),
        ...(index !== undefined && { index }),
      });
    }
  };
  const selected = selectedFrames(session);
  if (mode === 'replace' && selected.length > 0) {
    const free = selected.filter((f) => !f.locked);
    if (free.length === 0) return;
    for (const f of free) {
      ops.push({ type: 'deleteFrame', frame: f.id });
      place(f.x, f.y, f.page, f.order);
    }
  } else if (mode === 'over' && selected.length > 0) {
    const l = Math.min(...selected.map((f) => f.x));
    const t = Math.min(...selected.map((f) => f.y));
    const r = Math.max(...selected.map((f) => f.x + f.width));
    const b = Math.max(...selected.map((f) => f.y + f.height));
    place((l + r) / 2 - width / 2, (t + b) / 2 - height / 2, session.view.page);
  } else if (cx.point) {
    place(cx.point.x, cx.point.y, session.view.page);
  } else {
    const c = stageCentre(session);
    place(c.x - width / 2, c.y - height / 2, session.view.page);
  }
  session.apply(ops, { select: added });
}

/** Text pasted with nothing to paste it into: a standalone "Text" frame at the stage's centre. */
function pasteText(session: CanvasSession, text: string): void {
  const c = stageCentre(session);
  const box = { x: Math.round(c.x - 120), y: Math.round(c.y - 20), width: 240, height: 40 };
  const id = newId('f');
  session.apply(
    {
      type: 'addFrame',
      id,
      page: session.view.page,
      name: 'Text',
      ...box,
      standalone: true,
      html: shellHtml(drawingMarkup('text', box, { inset: true, text })),
    },
    { select: [id] },
  );
}

/**
 * Files, SVG text or an HTML document pasted with no frame to go into: CANVAS-IO-016's import,
 * as one batch of frames and assets at the stage's centre. False when the data holds none.
 */
async function pasteImport(
  session: CanvasSession,
  data: { files?: readonly File[]; text?: string | null },
): Promise<boolean> {
  const transfer = new DataTransfer();
  for (const f of data.files ?? []) transfer.items.add(f);
  if (data.text) transfer.setData('text/plain', data.text);
  const planned = clipboardImport(
    session.canvas,
    session.view.page,
    transfer,
    stageCentre(session),
  );
  if (!planned) return false;
  const { ops, frames, message } = await planned;
  // Fonts alone (CANVAS-IO-013) make no frame and keep the selection.
  if (ops.length > 0) session.apply(ops, frames.length ? { select: frames } : {});
  if (message) showToast(message, session.editor);
  return true;
}

/** A picture's layer name: its file name without the extension, or "Image". */
export function pictureName(file: string): string {
  const stem = file.replace(/\.[a-z0-9]+$/i, '').trim();
  return stem === '' || stem.toLowerCase() === 'image' ? 'Image' : stem;
}

/** A video's layer name: its file name without the extension, or "Video". */
export function videoName(file: string): string {
  const stem = file.replace(/\.[a-z0-9]+$/i, '').trim();
  return stem === '' ? 'Video' : stem;
}

/** Whether a file is a video, by its type or name (MP4 or WebM). */
export const isVideoFile = (file: { name: string; type: string }) =>
  /^video\/(mp4|webm)$/i.test(file.type) || /\.(mp4|m4v|webm)$/i.test(file.name);

/** The attributes a new video gets (CANVAS-EDIT-033): it plays as a muted loop. */
export const VIDEO_ATTRIBUTES = 'autoplay muted loop playsinline';

async function pictureSize(file: File): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    if (size.width > 0 && size.height > 0) return size;
  } catch {
    // SVG: createImageBitmap takes no vector; an image element reads its own size.
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (img.naturalWidth > 0 && img.naturalHeight > 0)
      return { width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    // Not one the browser decodes: a square.
  } finally {
    URL.revokeObjectURL(url);
  }
  return { width: 100, height: 100 };
}

/**
 * Pictures and videos pasted into a frame (CANVAS-EDIT-033): assets, and an `img` or a `video`
 * of each, named from its file, at its own size (fitted into the frame) and centred on `at` (the
 * stage centre when not given), kept inside the frame.
 */
async function pasteImages(
  session: CanvasSession,
  frame: string,
  files: readonly File[],
  mode: Mode,
  at?: { x: number; y: number },
  inBody = false,
): Promise<void> {
  const target = editOf(session).frame(frame);
  if (!target) return;
  const centre = toLocal(target, at ?? stageCentre(session));
  const assets: Op[] = [];
  const imgs: string[] = [];
  for (const [i, given] of files.entries()) {
    const id = newId('a');
    const video = isVideoFile(given);
    const file = video ? given : await withSvgNamespace(given);
    let mime = file.type;
    if (video) {
      if (file.size > MAX_VIDEO_BYTES) {
        showToast(`${file.name || 'The video'} is over 100 MB`, session.editor);
        continue;
      }
      const sniffed = videoMime(new Uint8Array(await file.slice(0, 64).arrayBuffer()));
      if (!sniffed) {
        showToast(`${file.name || 'The file'} isn't an MP4 or WebM video`, session.editor);
        continue;
      }
      mime = sniffed;
    }
    const name = video ? videoName(file.name) : pictureName(file.name);
    // An SVG file is a vector, as SVG text pastes (its fill and stroke then edit as a vector's).
    const vector = file.type === 'image/svg+xml' ? cleanSvgMarkup(await file.text()) : null;
    // A vector's own size is its width and height, else its viewBox's (as an image, the browser
    // gives one without width and height 300 wide).
    const size = video
      ? ((await videoSize(file)) ?? VIDEO_FALLBACK)
      : ((vector ? svgSize(vector) : null) ?? (await pictureSize(file)));
    const fit = Math.min(1, target.width / size.width, target.height / size.height);
    const width = Math.max(1, Math.round(size.width * fit));
    const height = Math.max(1, Math.round(size.height * fit));
    const left = clamp(centre.x - width / 2 + i * 20, target.width - width);
    const top = clamp(centre.y - height / 2 + i * 20, target.height - height);
    // An HTML tab's page flows: a picture is a block in it, as wide as its own size allows.
    const place = session.page
      ? `display: block; width: ${width}px; max-width: 100%; height: auto;`
      : `position: absolute; left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px; margin: 0;`;
    if (vector) {
      imgs.push(
        vector.replace(/^<svg\b/, `<svg data-uo-name="${escapeHtml(name)}" style="${place}"`),
      );
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    assets.push({ type: 'addAsset', id, name: file.name || name, mime, bytes });
    imgs.push(
      video
        ? `<video src="asset:${id}" ${VIDEO_ATTRIBUTES} data-uo-name="${escapeHtml(name)}" style="${place} object-fit: cover;"></video>`
        : `<img src="asset:${id}" alt="" data-uo-name="${escapeHtml(name)}" style="${place}">`,
    );
  }
  if (imgs.length === 0) return;
  pasteIntoFrame(session, frame, imgs.join(''), mode, assets, inBody);
}

/**
 * Pictures and videos dropped on a frame (CANVAS-IO-016): `img`s and `video`s in its body,
 * centred on the drop point.
 */
export function dropMedia(
  session: CanvasSession,
  frame: string,
  files: readonly File[],
  at: { x: number; y: number },
): Promise<void> {
  return pasteImages(session, frame, files, 'paste', at, true);
}

/**
 * Pictures and videos inserted into an HTML tab's page (Insert › Picture…, Video…): after the
 * picked element, else at the end of the body.
 */
export function pageMedia(session: CanvasSession, files: readonly File[]): Promise<void> {
  const frame = pageFrameOf(session);
  if (!frame || files.length === 0) return Promise.resolve();
  return pasteImages(session, frame, files, 'paste');
}

/** Videos from a paste event (the system clipboard's reads give no video) into a frame. */
export function pasteVideos(
  session: CanvasSession,
  frame: string,
  files: readonly File[],
): Promise<void> {
  return pasteImages(session, frame, files, 'paste');
}

const clamp = (v: number, room: number) => Math.round(Math.min(Math.max(v, 0), room));

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export async function paste(cx: ActionContext, mode: Mode): Promise<void> {
  const session = cx.session;
  const { html, text, files } = await read();
  const meta = html ? META.exec(html)?.[1] : undefined;
  const p = picked(session);
  const view = session.view;
  const frame =
    p?.frame ??
    (view.selection.length === 1 ? view.selection[0] : undefined) ??
    pageFrameOf(session);
  if (meta?.startsWith('frames ')) {
    const stored = storedFrames(session, meta.slice(7).trim());
    if (stored) {
      pasteFrames(cx, stored, mode);
      return;
    }
    // Copied in another browser: the first source as an HTML file.
    const first = /<!doctype html[\s\S]*?<\/html>/i.exec(html ?? '')?.[0];
    if (first) await pasteImport(session, { text: first });
    return;
  }
  const plain = text?.trim() ?? '';
  // Pictures: into the frame as `img`s, else imported as frames.
  if (!meta && files.length > 0) {
    if (frame) await pasteImages(session, frame, files, mode, cx.point);
    else await pasteImport(session, { files });
    return;
  }
  // SVG text, cleaned as CANVAS-IO's SVG import says.
  if (!meta && looksLikeSvg(plain)) {
    const clean = frame ? cleanSvgMarkup(plain) : null;
    if (clean && frame) pasteIntoFrame(session, frame, clean, mode);
    else if (!frame) await pasteImport(session, { text: plain });
    return;
  }
  // An HTML document: imported as a frame, or in an HTML tab its body pasted into the page.
  if (!session.page && !meta && /^\s*(<!doctype html|<html)/i.test(plain || html || '')) {
    await pasteImport(session, { text: plain || html || '' });
    return;
  }
  // Our elements, or other HTML (pasted the same way, without carried CSS).
  const ours = meta === 'elements' || meta?.startsWith('elements ') === true;
  const fragment = ours
    ? html
    : html
      ? (/<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html)
          .replace(/<!--(Start|End)Fragment-->/g, '')
          .replace(/<style\b[\s\S]*?<\/style>/gi, '')
          .replace(/<meta[^>]*>/gi, '')
      : null;
  if (fragment && fragment.trim()) {
    const before: Op[] = [];
    let body = fragment;
    if (ours) {
      const token = meta?.slice('elements'.length).trim();
      const kept = token ? storedUnder(session, ELEMENT_ASSETS, token) : null;
      if (kept)
        body = renamedAssets(
          body,
          bringAssets(session.canvas, kept.assets, before, session.mirror),
        );
    } else body = dataPictures(body, before);
    if (frame) pasteIntoFrame(session, frame, body, mode, before);
    else pasteAsFrame(session, body, cx.point, before);
    return;
  }
  if (plain) {
    if (frame) {
      // Plain text becomes a text drawing (CANVAS-EDIT-025) in the frame.
      pasteIntoFrame(
        session,
        frame,
        drawingMarkup('text', { x: 0, y: 0, width: 240, height: 40 }, { text: plain }),
        'paste',
      );
    } else pasteText(session, plain);
    return;
  }
  showToast('Nothing to paste', session.editor);
}

// The commands.

const hasSomething = (cx: ActionContext) =>
  cx.session.view.picked !== null || cx.session.view.selection.length > 0;
const notEditing = (cx: ActionContext) => editOf(cx.session).state.editing === null;

export function clipboardActions(): CanvasAction[] {
  return [
    {
      id: 'edit.cut',
      label: 'Cut',
      menu: 'edit',
      section: 'clipboard',
      order: 200,
      group: 'Edit',
      keys: ['Mod+x'],
      edits: true,
      enabled: (cx) => hasSomething(cx) && notEditing(cx),
      run: (cx) => copy(cx, true),
    },
    {
      id: 'edit.copy',
      label: 'Copy',
      menu: 'edit',
      section: 'clipboard',
      order: 210,
      group: 'Edit',
      keys: ['Mod+c'],
      enabled: (cx) => hasSomething(cx) && notEditing(cx),
      run: (cx) => copy(cx, false),
    },
    {
      id: 'edit.paste',
      label: 'Paste',
      menu: 'edit',
      section: 'clipboard',
      order: 220,
      group: 'Edit',
      keys: ['Mod+v'],
      edits: true,
      enabled: notEditing,
      run: (cx) => paste(cx, 'paste'),
    },
    {
      id: 'edit.pasteOver',
      label: 'Paste Over',
      menu: 'edit',
      section: 'clipboard',
      order: 230,
      group: 'Edit',
      keys: ['Mod+Shift+v'],
      edits: true,
      enabled: notEditing,
      run: (cx) => paste(cx, 'over'),
    },
    {
      id: 'edit.pasteReplace',
      label: 'Paste to Replace',
      menu: 'edit',
      section: 'clipboard',
      order: 240,
      group: 'Edit',
      keys: ['Mod+Shift+r'],
      edits: true,
      enabled: (cx) => hasSomething(cx) && notEditing(cx),
      run: (cx) => paste(cx, 'replace'),
    },
  ];
}

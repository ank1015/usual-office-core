// Updating a running frame (CANVAS-EDIT-004): the render form is parsed and the live document is
// morphed to match, holding the still sheet, so updates render in place with no reload.

import type { PatchOp, Unmarked } from '../protocol.ts';
import { adopted, byId, ID, RT_PREFIX } from './dom.ts';
import { holdStill, releaseStill } from './sheets.ts';
import { editing, restyled } from './state.ts';

const COMPOSED = [
  'data-uo-runtime',
  'data-uo-tokens',
  'data-uo-fonts',
  'data-uo-component-css',
  'data-uo-component-head',
];
const RAN = 'data-uo-rt-ran';

// Each asset's URL in this frame, by its sentinel (`uo:asset`): the `data:` URL the loaded
// document already holds for an asset inlined there, else an iframe-local Blob URL. An asset's
// bytes never change under its id, so its URL stays for the frame's life: a render that names it
// again sets nothing, and nothing loads again.
const assetUrls = new Map<string, string>();
const registered = new Set<string>();
/** Sentinels the loaded document still holds (assets not inlined in it), patched once a burst ends. */
const unpatched = new Set<string>();

/** Registers an asset delivered over the port, so a render's sentinels for it resolve. */
export function registerAsset(
  id: string,
  sentinel: string,
  mime: string,
  bytes: Uint8Array | undefined,
  url: string | undefined,
): void {
  if (registered.has(id)) return;
  let resolved = url;
  if (resolved === undefined) {
    if (!bytes) return;
    try {
      resolved = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
    } catch {
      return;
    }
    unpatched.add(sentinel);
    if (unpatched.size === 1) setTimeout(patchLoaded);
  }
  registered.add(id);
  assetUrls.set(sentinel, resolved);
}

function resolveSentinels(html: string): string {
  if (assetUrls.size === 0 || !html.includes('__UO_A_')) return html;
  let out = html;
  for (const [sentinel, url] of assetUrls) {
    if (out.includes(sentinel)) out = out.replaceAll(sentinel, url);
  }
  return out;
}

/**
 * The loaded document named assets that were not inlined (videos, large pictures) by their
 * sentinels: once their URLs come, they are put in its attributes and style sheets, and in the
 * copy the next render compares with, so that render sets nothing again.
 */
function patchLoaded(): void {
  if (unpatched.size === 0) return;
  unpatched.clear();
  for (const doc of [document, lastRender]) {
    if (!doc) continue;
    for (const element of doc.querySelectorAll('*')) {
      for (const attr of element.attributes) {
        if (attr.value.includes('__UO_A_')) {
          const value = resolveSentinels(attr.value);
          if (value !== attr.value) element.setAttribute(attr.name, value);
        }
      }
      if (element.localName === 'style' && element.textContent?.includes('__UO_A_'))
        element.textContent = resolveSentinels(element.textContent);
    }
  }
}

/** Updates the frame's app/Google `@font-face` stylesheet in `<head>` without full re-morph. */
let googleFontsCss = '';
export function setGoogleFonts(css: string): void {
  googleFontsCss = css;
  const head = document.head ?? document.documentElement;
  let style = head.querySelector('style[data-uo-gfonts]');
  if (!css) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('data-uo-gfonts', '');
    head.append(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

/** Filled in by the text editor: a render that locks or hides the edited element ends editing. */
export const morphHooks = { before: (_doc: Document, _local: boolean): void => undefined };

/** The render form last morphed to: the loaded document until the first `uo:render`. */
export let lastRender: Document | null = null;

/** What the design's scripts change in attributes before the runtime starts (they run as parsed). */
let early: MutationObserver | null = null;
const earlyRecords: MutationRecord[] = [];

/** Starts noting the design scripts' attribute changes; the runtime's first work. */
export function watchEarly(): void {
  early = new MutationObserver((records) => {
    earlyRecords.push(...records);
  });
  early.observe(document, { attributes: true, attributeOldValue: true, subtree: true });
}

/** Each element's attributes as the document had them before any script changed them. */
function attributesAsParsed(): Map<Element, Map<string, string | null>> {
  const records = early ? [...earlyRecords, ...early.takeRecords()] : [];
  early?.disconnect();
  early = null;
  earlyRecords.length = 0;
  const out = new Map<Element, Map<string, string | null>>();
  for (const record of records) {
    const name = record.attributeName;
    if (!(record.target instanceof Element) || name === null) continue;
    if (name === ID || name.startsWith(RT_PREFIX)) continue;
    let element = out.get(record.target);
    if (!element) out.set(record.target, (element = new Map()));
    if (!element.has(name)) element.set(name, record.oldValue);
  }
  return out;
}

/**
 * The loaded document, as parsed, is the render form the first `uo:render` compares with: what a
 * design script set, before the runtime started (a class, a canvas's size, a picture's source) or
 * after, survives it.
 */
export function rememberLoaded(): void {
  if (lastRender) return;
  const parsed = attributesAsParsed();
  const copy = document.cloneNode(true) as Document;
  if (parsed.size > 0) {
    const live = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT);
    const copied = copy.createTreeWalker(copy, NodeFilter.SHOW_ELEMENT);
    for (
      let from = live.nextNode(), to = copied.nextNode();
      from && to;
      from = live.nextNode(), to = copied.nextNode()
    ) {
      const was = parsed.get(from as Element);
      if (!was) continue;
      for (const [name, value] of was) {
        if (value === null) (to as Element).removeAttribute(name);
        else (to as Element).setAttribute(name, value);
      }
    }
  }
  lastRender = copy;
}
const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** Sets the listed ids on the implied elements of a document (CANVAS-EL-009). */
export function applyUnmarked(doc: Document, unmarked: readonly Unmarked[]): void {
  for (const { element, parent, index } of unmarked) {
    let target: Element | null | undefined;
    if (parent === null || parent === undefined) target = doc.documentElement;
    else {
      const holder = doc.querySelector(`[${ID}="${CSS.escape(parent)}"]`);
      target = holder?.children[index];
    }
    target?.setAttribute(ID, element);
  }
}

/** The key a rendered element is matched by: its id, or its composed block. */
function keyOf(element: Element, firsts: Map<string, Element>): string | null {
  const id = element.getAttribute(ID);
  if (id !== null) return firsts.get(id) === element ? 'id:' + id : null;
  for (const name of COMPOSED) if (element.hasAttribute(name)) return 'composed:' + name;
  return null;
}

/** The first element of each id, in tree order. */
function firstHolders(root: Document | Element): Map<string, Element> {
  const out = new Map<string, Element>();
  for (const element of root.querySelectorAll(`[${ID}]`)) {
    const id = element.getAttribute(ID);
    if (id !== null && !out.has(id)) out.set(id, element);
  }
  return out;
}

interface Context {
  live: Map<string, Element>;
  next: Map<string, Element>;
  /** The previous render form's elements by id; null puts every attribute back (`restore`). */
  prev: Map<string, Element> | null;
  scripts: HTMLScriptElement[];
}

/** The previous render form of an element of the next one. */
function prevOf(to: Element, cx: Context): Element | null {
  const id = to.getAttribute(ID);
  return id === null || !cx.prev ? null : (cx.prev.get(id) ?? null);
}

function isOpaque(element: Element): boolean {
  const tag = element.localName;
  return (
    tag === 'style' || tag === 'textarea' || tag === 'iframe' || element.namespaceURI !== HTML_NS
  );
}

export function withoutMarks(html: string): string {
  return html.replace(/\sdata-uo-rt-[\w-]+(?:="[^"]*")?/g, '');
}

/**
 * Brings a live element's attributes to the render form. With the element's previous render form
 * (`last`), an attribute the design did not change since then is left as it is live: what a
 * design script set (a class, an inline transform, a custom property) survives a re-render. An
 * element the editor restyled since (`restyled`) takes the render form as it is.
 */
function syncAttributes(from: Element, to: Element, last: Element | null = null): void {
  const prev = restyled.delete(from) ? null : last;
  const media = from instanceof HTMLMediaElement ? playback(from) : null;
  for (let i = from.attributes.length - 1; i >= 0; i--) {
    const name = from.attributes[i]?.name;
    if (name === undefined || name.startsWith(RT_PREFIX)) continue;
    if (to.hasAttribute(name)) continue;
    // Not rendered before either: a script's attribute.
    if (prev && !prev.hasAttribute(name)) continue;
    from.removeAttribute(name);
  }
  for (const attribute of to.attributes) {
    if (prev && prev.getAttribute(attribute.name) === attribute.value) continue;
    if (from.getAttribute(attribute.name) !== attribute.value)
      from.setAttribute(attribute.name, attribute.value);
  }
  if (media && from instanceof HTMLMediaElement) followPlayback(from, media);
}

/** A video's `muted` and `autoplay` attributes. */
const playback = (media: HTMLMediaElement) => ({
  muted: media.hasAttribute('muted'),
  autoplay: media.hasAttribute('autoplay'),
});

/**
 * A changed `muted` or `autoplay` attribute reaches the playing video (CANVAS-EDIT-033): the
 * attributes alone set only how it starts.
 */
function followPlayback(media: HTMLMediaElement, was: ReturnType<typeof playback>): void {
  const now = playback(media);
  if (now.muted !== was.muted) media.muted = now.muted;
  if (now.autoplay === was.autoplay && now.muted === was.muted) return;
  if (!now.autoplay) media.pause();
  else if (media.paused) void media.play().catch(() => undefined);
}

function imported(node: Node, cx: Context): Node {
  const copy = document.importNode(node, true);
  if (copy instanceof HTMLScriptElement) cx.scripts.push(copy);
  else if (copy instanceof Element) cx.scripts.push(...copy.querySelectorAll('script'));
  return copy;
}

function sameKind(from: Node, to: Node): boolean {
  if (from.nodeType !== to.nodeType) return false;
  if (from instanceof Element && to instanceof Element) {
    return from.localName === to.localName && from.namespaceURI === to.namespaceURI;
  }
  return true;
}

/** Morphs one matched element in place, or returns a replacement for it. */
function morphElement(from: Element, to: Element, cx: Context): Node {
  if (from === editing) return from;
  if (from.localName === 'script') {
    if (from.hasAttribute('data-uo-runtime')) return from;
    const changed =
      from.textContent !== to.textContent || from.getAttribute('src') !== to.getAttribute('src');
    syncAttributes(from, to, prevOf(to, cx));
    if (changed) {
      from.textContent = to.textContent;
      cx.scripts.push(from as HTMLScriptElement);
    }
    return from;
  }
  if (isOpaque(from)) {
    if (from.localName === 'style') {
      syncAttributes(from, to, prevOf(to, cx));
      if (from.textContent !== to.textContent) from.textContent = to.textContent;
      return from;
    }
    return withoutMarks(from.outerHTML) === to.outerHTML ? from : imported(to, cx);
  }
  syncAttributes(from, to, prevOf(to, cx));
  morphChildren(from, to, cx);
  return from;
}

function morphChildren(from: Element, to: Element, cx: Context): void {
  const before = [...from.childNodes];
  const byKey = new Map<string, Element>();
  // A live node is rendered when it has a key or is not an element; else a script made it.
  const rendered = new Set<Node>();
  for (const node of before) {
    if (node instanceof Element) {
      const key = keyOf(node, cx.live);
      if (key === null && node !== editing && !adopted.has(node)) continue;
      if (key !== null && !byKey.has(key)) byKey.set(key, node);
    }
    rendered.add(node);
  }
  const used = new Set<Node>();
  const desired: Node[] = [];
  let cursor = 0;
  for (const target of to.childNodes) {
    let match: Node | undefined;
    if (target instanceof Element) {
      const key = keyOf(target, cx.next);
      const candidate = key === null ? undefined : byKey.get(key);
      // The edited element stays itself even when its stored form changed tag (CANVAS-EDIT-030).
      if (
        candidate &&
        !used.has(candidate) &&
        (candidate === editing || sameKind(candidate, target))
      )
        match = candidate;
    }
    if (!match) {
      // A stored element with an id matches only an adopted one by position: the runtime wrote it,
      // and the engine gave it its id since.
      const named = target instanceof Element && target.hasAttribute(ID);
      for (let i = cursor; i < before.length; i++) {
        const node = before[i];
        if (!node || used.has(node) || !rendered.has(node)) continue;
        if (node instanceof Element && keyOf(node, cx.live) !== null) continue;
        if (named && !adopted.has(node)) continue;
        if (node === editing) continue;
        if (sameKind(node, target)) {
          match = node;
          cursor = i + 1;
          break;
        }
      }
    }
    let placed: Node;
    if (!match) placed = imported(target, cx);
    else {
      used.add(match);
      if (match instanceof Element && target instanceof Element)
        placed = morphElement(match, target, cx);
      else {
        if (match.nodeValue !== target.nodeValue) match.nodeValue = target.nodeValue;
        placed = match;
      }
    }
    desired.push(placed);
  }
  // The edited element, and script-made nodes, stay after the same rendered sibling as before.
  const kept = before.filter(
    (node) => (!rendered.has(node) || node === editing) && !used.has(node),
  );
  for (const node of kept) {
    let anchorAt = -1;
    for (let i = before.indexOf(node) - 1; i >= 0; i--) {
      const prior = before[i];
      if (prior === undefined) continue;
      const at = desired.indexOf(prior);
      if (at !== -1) {
        anchorAt = at;
        break;
      }
    }
    desired.splice(anchorAt + 1, 0, node);
  }
  const keep = new Set(desired);
  for (const node of before) if (!keep.has(node)) node.remove();
  let ref: ChildNode | null = from.firstChild;
  for (const node of desired) {
    if (node === ref) ref = ref.nextSibling;
    else from.insertBefore(node, ref);
  }
}

/** A script runs again only when new or changed: a fresh node is made for it. */
function runScripts(scripts: HTMLScriptElement[]): void {
  const live = scripts.filter((s) => s.isConnected);
  live.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  for (const old of live) {
    const fresh = document.createElement('script');
    for (const attribute of old.attributes) fresh.setAttribute(attribute.name, attribute.value);
    fresh.setAttribute(RAN, '');
    fresh.textContent = old.textContent;
    old.replaceWith(fresh);
  }
}

let rendering = false;

/** Morphs the live document to the render form. Throws nothing: on failure it replaces it whole. */
export function render(
  html: string,
  unmarked: readonly Unmarked[],
  local = false,
  restore = false,
): void {
  holdStill();
  rendering = true;
  let doc: Document | null = null;
  try {
    doc = new DOMParser().parseFromString(resolveSentinels(html), 'text/html');
    applyUnmarked(doc, unmarked);
    morphHooks.before(doc, local);
    const before = restore ? null : lastRender;
    lastRender = doc;
    const cx: Context = {
      live: firstHolders(document),
      next: firstHolders(doc),
      prev: before ? firstHolders(before) : null,
      scripts: [],
    };
    syncAttributes(document.documentElement, doc.documentElement, prevOf(doc.documentElement, cx));
    morphChildren(document.documentElement, doc.documentElement, cx);
    runScripts(cx.scripts);
  } catch {
    if (doc) replaceWhole(doc);
  } finally {
    rendering = false;
    releaseStill();
  }
}

/**
 * Fast-path targeted DOM patch for localized single-element `setStyle`/`setAttribute`/`setText`
 * edits: mutates both the live element and `lastRender` directly without `DOMParser` or full
 * document morph. Returns `false` if any op cannot be safely applied in place, so the host falls
 * back cleanly to a full `uo:render`.
 */
export function patch(ops: readonly PatchOp[]): boolean {
  if (rendering || !lastRender || ops.length === 0) return false;
  const resolved: { op: PatchOp; live: Element; prev: Element }[] = [];
  for (const op of ops) {
    const live = byId(op.element);
    if (!live) return false;
    const tag = live.localName;
    if (tag === 'script' || tag === 'style' || tag === 'textarea' || tag === 'iframe') return false;
    if (editing !== null && (live === editing || live.contains(editing) || editing.contains(live)))
      return false;
    const prev = lastRender.querySelector(`[${ID}="${CSS.escape(op.element)}"]`);
    if (!prev || !sameKind(live, prev)) return false;
    if (op.kind === 'setStyle') {
      const liveStyle = (live as Element & { style?: CSSStyleDeclaration }).style;
      const prevStyle = (prev as Element & { style?: CSSStyleDeclaration }).style;
      if (
        !liveStyle ||
        typeof liveStyle.setProperty !== 'function' ||
        !prevStyle ||
        typeof prevStyle.setProperty !== 'function'
      ) {
        return false;
      }
    } else if (op.kind === 'setText') {
      const liveChild = live.childNodes[op.index];
      const prevChild = prev.childNodes[op.index];
      if (
        !liveChild ||
        liveChild.nodeType !== Node.TEXT_NODE ||
        !prevChild ||
        prevChild.nodeType !== Node.TEXT_NODE
      ) {
        return false;
      }
    }
    resolved.push({ op, live, prev });
  }
  holdStill();
  rendering = true;
  try {
    for (const { op, live, prev } of resolved) {
      if (op.kind === 'setStyle') {
        restyled.delete(live);
        const liveStyle = (live as Element & { style: CSSStyleDeclaration }).style;
        const prevStyle = (prev as Element & { style: CSSStyleDeclaration }).style;
        if (op.value === null || op.value === '') {
          liveStyle.removeProperty(op.property);
          prevStyle.removeProperty(op.property);
        } else {
          const priority = op.important ? 'important' : '';
          liveStyle.setProperty(op.property, op.value, priority);
          prevStyle.setProperty(op.property, op.value, priority);
        }
      } else if (op.kind === 'setAttribute') {
        restyled.delete(live);
        if (op.value === null) {
          live.removeAttribute(op.name);
          prev.removeAttribute(op.name);
        } else {
          live.setAttribute(op.name, op.value);
          prev.setAttribute(op.name, op.value);
        }
      } else if (op.kind === 'setText') {
        const liveChild = live.childNodes[op.index];
        const prevChild = prev.childNodes[op.index];
        if (liveChild) liveChild.nodeValue = op.text;
        if (prevChild) prevChild.nodeValue = op.text;
      }
    }
    return true;
  } catch {
    return false;
  } finally {
    rendering = false;
    releaseStill();
  }
}

/**
 * Morphs an element to the last render form again: one renders left alone while its text was
 * edited (CANVAS-EDIT-026), so the ids the engine gave its new runs and blocks reach it.
 */
export function renderAgain(element: Element): void {
  const doc = lastRender;
  const id = element.getAttribute(ID);
  if (rendering || !doc || id === null || element === editing) return;
  const next = doc.querySelector(`[${ID}="${CSS.escape(id)}"]`);
  if (!next || !sameKind(element, next) || isOpaque(element)) return;
  holdStill();
  try {
    const cx: Context = {
      live: firstHolders(document),
      next: firstHolders(doc),
      prev: null,
      scripts: [],
    };
    syncAttributes(element, next);
    morphChildren(element, next, cx);
    runScripts(cx.scripts);
  } catch {
    // The next render morphs it.
  } finally {
    releaseStill();
  }
}

function replaceWhole(doc: Document): void {
  const scripts: HTMLScriptElement[] = [];
  const fonts = document.querySelector('style[data-uo-gfonts]')?.textContent ?? googleFontsCss;
  const root = document.importNode(doc.documentElement, true);
  for (const script of root.querySelectorAll('script')) {
    if (!script.hasAttribute('data-uo-runtime')) scripts.push(script);
  }
  document.documentElement.replaceWith(root);
  // The app's font faces are no part of the render form: they go back in.
  if (fonts) setGoogleFonts(fonts);
  runScripts(scripts);
}

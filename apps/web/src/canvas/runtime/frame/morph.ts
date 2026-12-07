// Updating a running frame (CANVAS-EDIT-004): the render form is parsed and the live document is
// morphed to match, holding the still sheet, so updates render in place with no reload.

import type { Unmarked } from '../protocol.ts';
import { adopted, ID, RT_PREFIX } from './dom.ts';
import { holdStill, releaseStill } from './sheets.ts';
import { editing } from './state.ts';

const COMPOSED = [
  'data-uo-runtime',
  'data-uo-tokens',
  'data-uo-fonts',
  'data-uo-component-css',
  'data-uo-component-head',
];
const RAN = 'data-uo-rt-ran';

/** Filled in by the text editor: a render that locks or hides the edited element ends editing. */
export const morphHooks = { before: (_doc: Document, _local: boolean): void => undefined };

/** The render form last morphed to (null before the first `uo:render`). */
export let lastRender: Document | null = null;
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
  scripts: HTMLScriptElement[];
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

function syncAttributes(from: Element, to: Element): void {
  for (let i = from.attributes.length - 1; i >= 0; i--) {
    const name = from.attributes[i]?.name;
    if (name === undefined || name.startsWith(RT_PREFIX)) continue;
    if (!to.hasAttribute(name)) from.removeAttribute(name);
  }
  for (const attribute of to.attributes) {
    if (from.getAttribute(attribute.name) !== attribute.value)
      from.setAttribute(attribute.name, attribute.value);
  }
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
    syncAttributes(from, to);
    if (changed) {
      from.textContent = to.textContent;
      cx.scripts.push(from as HTMLScriptElement);
    }
    return from;
  }
  if (isOpaque(from)) {
    if (from.localName === 'style') {
      syncAttributes(from, to);
      if (from.textContent !== to.textContent) from.textContent = to.textContent;
      return from;
    }
    return withoutMarks(from.outerHTML) === to.outerHTML ? from : imported(to, cx);
  }
  syncAttributes(from, to);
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

/** Morphs the live document to the render form. Throws nothing: on failure it replaces it whole. */
export function render(html: string, unmarked: readonly Unmarked[], local = false): void {
  holdStill();
  let doc: Document | null = null;
  try {
    doc = new DOMParser().parseFromString(html, 'text/html');
    applyUnmarked(doc, unmarked);
    morphHooks.before(doc, local);
    lastRender = doc;
    const cx: Context = { live: firstHolders(document), next: firstHolders(doc), scripts: [] };
    syncAttributes(document.documentElement, doc.documentElement);
    morphChildren(document.documentElement, doc.documentElement, cx);
    runScripts(cx.scripts);
  } catch {
    if (doc) replaceWhole(doc);
  } finally {
    releaseStill();
  }
}

function replaceWhole(doc: Document): void {
  const scripts: HTMLScriptElement[] = [];
  const root = document.importNode(doc.documentElement, true);
  for (const script of root.querySelectorAll('script')) {
    if (!script.hasAttribute('data-uo-runtime')) scripts.push(script);
  }
  document.documentElement.replaceWith(root);
  runScripts(scripts);
}

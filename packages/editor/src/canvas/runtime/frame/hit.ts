// What is under a point, and what a click there picks (CANVAS-EDIT-006). The editor cannot see
// into the sandboxed document, so it asks.

import type { HitInfo, HitMode, Rect } from '../protocol.ts';
import { bleed } from './bleed.ts';
import { byId, drawingAround, idOf, isGroup, isLocked, isRoot, LOCKED, stored } from './dom.ts';
import { designRect, geometryEnabled, ownRotation, renderedBox, sizable } from './geometry.ts';
import { editing, standalone } from './state.ts';

export function hitInfo(element: Element, light = false): HitInfo | null {
  const id = idOf(element);
  if (id === null) return null;
  const rect = designRect(element);
  if (light) {
    return {
      id,
      tag: element.localName,
      text: '',
      snippet: '',
      rect,
      box: { width: rect.width, height: rect.height },
      rotation: null,
      sizable: false,
      locked: false,
    };
  }
  let snippet = element.outerHTML;
  if (snippet.length > 400) snippet = snippet.slice(0, 397) + '...';
  const canSize = sizable(element);
  return {
    id,
    tag: element.localName,
    text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
    snippet,
    rect,
    box: renderedBox(element, rect),
    rotation: ownRotation(element),
    sizable: canSize,
    locked: isLocked(element),
  };
}

function pickedElements(picked: readonly string[]): Element[] {
  return picked.map(byId).filter((el): el is Element => el !== null);
}

/** The standalone frame's root: one target until a layer inside it is picked. */
function standaloneRoot(picked: Element[]): Element | null {
  if (!standalone || editing) return null;
  const root = document.body.firstElementChild;
  if (!root) return null;
  return picked.some((p) => p !== root && root.contains(p)) ? null : root;
}

/** The elements under a point, topmost first, resolved to stored elements, locked ones skipped. */
function stackAt(x: number, y: number): Element[] {
  const out: Element[] = [];
  for (const raw of document.elementsFromPoint(x + bleed, y + bleed)) {
    if (isRoot(raw)) break;
    const element = stored(raw);
    if (!element || isRoot(element)) break;
    if (!out.includes(element)) out.push(element);
  }
  return out;
}

/** The topmost unlocked element under a point: a click on a locked one falls through. */
function elementAt(x: number, y: number, picked: Element[]): Element | null {
  const root = standaloneRoot(picked);
  for (const element of stackAt(x, y)) {
    if (isLocked(element)) continue;
    if (root?.contains(element)) return root;
    return element;
  }
  return null;
}

/**
 * Group level: the outermost unlocked canvas group around the element, unless an element inside
 * that group is picked, which puts the hit at that element's level. `enter` steps one level into a
 * picked group (double-click, CANVAS-EDIT-009).
 */
function groupLevel(element: Element, picked: Element[], enter: boolean): Element {
  const chain = [element];
  for (let p = element.parentElement; p && !isRoot(p); p = p.parentElement) {
    if (isGroup(p) && !isLocked(p) && idOf(p) !== null) chain.unshift(p);
  }
  for (let i = 0; i < chain.length - 1; i++) {
    const group = chain[i];
    if (!group) break;
    const within = picked.some((p) => p !== group && group.contains(p));
    const entering = enter && picked.includes(group);
    if (!within && !entering) return group;
  }
  return chain[chain.length - 1] ?? element;
}

/**
 * A drawn shape, or a placed vector: a hit inside an inline `<svg>` picks the svg, as the Layers
 * row shows it, until the svg is entered (double-click) or a shape inside it is picked.
 */
function resolveDrawing(element: Element, picked: Element[], enter: boolean): Element {
  const drawing = drawingAround(element);
  if (drawing && idOf(drawing) !== null) return drawing;
  const svg = outermostSvg(element);
  if (!svg || svg === element) return element;
  const inside = picked.some((p) => (p === svg ? enter : svg.contains(p)));
  return inside ? element : svg;
}

function outermostSvg(element: Element): Element | null {
  let svg: Element | null = null;
  for (let at = element.closest('svg'); at; at = at.parentElement?.closest('svg') ?? null) {
    if (idOf(at) !== null) svg = at;
  }
  return svg;
}

/** The picked element that holds the one hit, so a press on a child moves the pick. */
function pickedAround(picked: Element[], element: Element): Element | null {
  return picked.find((p) => p !== element && p.contains(element) && !isLocked(p)) ?? null;
}

function snapRects(element: Element): Rect[] {
  const parent = element.parentElement;
  if (!parent) return [];
  const rects = isRoot(parent) ? [] : [designRect(parent)];
  for (const sibling of parent.children) {
    if (rects.length >= 80) break;
    if (sibling === element || sibling.hasAttribute('data-uo-defs')) continue;
    if (getComputedStyle(sibling).visibility !== 'visible') continue;
    const r = designRect(sibling);
    if (r.width > 0 && r.height > 0) rects.push(r);
  }
  return rects;
}

function linkAt(x: number, y: number): Element | null {
  return document.elementFromPoint(x + bleed, y + bleed)?.closest('a[href]') ?? null;
}

/** The element a point resolves to, for each mode, or null. */
export function target(
  x: number,
  y: number,
  mode: HitMode,
  picks: readonly string[],
  enter = false,
): Element | null {
  const picked = pickedElements(picks);
  if (mode === 'context') {
    const top = stackAt(x, y)[0];
    if (!top) return null;
    // Inside the pick: the picked element, so the menu acts on the pick as it is.
    const inPick = picked.find((p) => p === top || p.contains(top));
    if (inPick) return inPick;
    const locked = top.closest(LOCKED);
    if (locked) return stored(locked) ?? top;
    // Else what a click there picks, as Figma's right-click (CANVAS-EDIT-006).
    return target(x, y, 'click', picks) ?? resolveDrawingOrNull(top) ?? svgAround(top) ?? top;
  }
  const hit = elementAt(x, y, picked);
  if (!hit) return null;
  const element = resolveDrawing(hit, picked, enter);
  if (mode === 'move') {
    let at: Element | null = pickedAround(picked, element) ?? groupLevel(element, picked, false);
    while (at && !isRoot(at)) {
      if (idOf(at) !== null && geometryEnabled(at)) return at;
      at = at.parentElement;
    }
    return null;
  }
  return groupLevel(element, picked, enter);
}

function resolveDrawingOrNull(element: Element): Element | null {
  const drawing = drawingAround(element);
  return drawing && idOf(drawing) !== null ? drawing : null;
}

function svgAround(element: Element): Element | null {
  return outermostSvg(element);
}

export function hitAt(
  x: number,
  y: number,
  mode: HitMode,
  picks: readonly string[],
  enter = false,
  light = false,
): HitInfo | null {
  const element = target(x, y, mode, picks, enter);
  if (!element) return null;
  const info = hitInfo(element, light && mode === 'hover');
  if (!info) return null;
  if (mode === 'move') info.snapRects = snapRects(element);
  if (mode === 'hover') {
    const link = linkAt(x, y);
    const href = link?.getAttribute('href');
    if (link && href !== null && href !== undefined) {
      info.href = href;
      info.linkRect = designRect(link);
    }
  }
  return info;
}

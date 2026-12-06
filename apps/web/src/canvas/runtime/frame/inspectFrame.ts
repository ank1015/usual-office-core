// The browser inspection protocol (CANVAS-AGENT-028): a frame's design sample, an outline or the
// asked-for elements, and its layout problems, read from the live layout.

import type { FrameInspection, Rect } from '../protocol.ts';
import { frameHeight, frameWidth } from './bleed.ts';
import { byId, idOf } from './dom.ts';
import { designRect } from './geometry.ts';
import { hasOwnText } from './runs.ts';

type Entry = FrameInspection['elements'][number];
type Problem = FrameInspection['problems'][number];

const LANDMARKS = new Set(['header', 'nav', 'main', 'section', 'article', 'aside', 'footer']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const CONTROLS = new Set(['button', 'a', 'input', 'textarea', 'select', 'form']);
const BLOCKS = new Set(['p', 'img', 'ul', 'ol', 'table']);
const LEAF_TAGS = new Set(['img', 'svg', 'button', 'input', 'textarea', 'select', 'video']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link']);

function visible(element: Element, cs = getComputedStyle(element)): boolean {
  if (cs.display === 'none' || cs.visibility === 'hidden' || !(Number.parseFloat(cs.opacity) > 0))
    return false;
  const r = element.getBoundingClientRect();
  return r.width > 1 && r.height > 1;
}

function rounded(r: Rect): Rect {
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.round(r.width),
    height: Math.round(r.height),
  };
}

function clips(cs: CSSStyleDeclaration): boolean {
  return /^(hidden|clip)$/.test(cs.overflowX) || /^(hidden|clip)$/.test(cs.overflowY);
}

/** The box cut by every ancestor that clips overflow; null when nothing is left. */
function clipped(element: Element, rect: Rect): Rect | null {
  let { x, y } = rect;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;
  for (let p = element.parentElement; p && p !== document.documentElement; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const r = designRect(p);
    if (cs.overflowX !== 'visible') {
      x = Math.max(x, r.x);
      right = Math.min(right, r.x + r.width);
    }
    if (cs.overflowY !== 'visible') {
      y = Math.max(y, r.y);
      bottom = Math.min(bottom, r.y + r.height);
    }
  }
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

function textOf(element: Element): string {
  const raw =
    element instanceof HTMLImageElement
      ? element.alt
      : element instanceof HTMLElement
        ? element.innerText
        : (element.textContent ?? '');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 180);
}

/** `[data-uo-id="eN"]`, or for a script-made element `#id` or a short path from `body`. */
function selectorOf(element: Element): string {
  const id = idOf(element);
  if (id !== null) return `[data-uo-id="${id}"]`;
  if (element.id && document.querySelectorAll(`#${CSS.escape(element.id)}`).length === 1)
    return `#${CSS.escape(element.id)}`;
  const steps: string[] = [];
  for (let at: Element | null = element; at && at !== document.body; at = at.parentElement) {
    const tag = at.localName;
    let n = 1;
    for (let s = at.previousElementSibling; s; s = s.previousElementSibling)
      if (s.localName === tag) n++;
    steps.unshift(`${tag}:nth-of-type(${n})`);
  }
  return steps.length <= 6 ? ['body', ...steps].join(' > ') : steps.slice(-7).join(' > ');
}

function entry(element: Element, matched?: string): Entry {
  const cs = getComputedStyle(element);
  const out: Entry = {
    id: idOf(element),
    selector: selectorOf(element),
    tag: element.localName,
    rect: rounded(designRect(element)),
    style: {
      color: cs.color,
      background: cs.backgroundColor,
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
    },
  };
  if (matched !== undefined) out.matched = matched;
  const role = element.getAttribute('role');
  if (role) out.role = role;
  const text = textOf(element);
  if (text) out.text = text;
  return out;
}

function top<T extends string>(counts: Map<T, number>, n: number): T[] {
  return [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([value]) => value);
}

function count<T extends string>(map: Map<T, number>, value: T): void {
  map.set(value, (map.get(value) ?? 0) + 1);
}

function design(elements: readonly Element[]): FrameInspection['design'] {
  const colors = new Map<string, number>();
  const backgrounds = new Map<string, number>();
  const fonts = new Map<string, number>();
  const sizes = new Map<string, number>();
  const radii = new Map<string, number>();
  const shadows = new Map<string, number>();
  for (const element of elements.slice(0, 500)) {
    const cs = getComputedStyle(element);
    if (hasOwnText(element)) {
      count(colors, cs.color);
      count(fonts, cs.fontFamily);
      count(sizes, cs.fontSize);
    }
    if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent')
      count(backgrounds, cs.backgroundColor);
    if (cs.borderRadius && cs.borderRadius !== '0px') count(radii, cs.borderRadius);
    if (cs.boxShadow && cs.boxShadow !== 'none') count(shadows, cs.boxShadow);
  }
  const cssVariables: Record<string, string> = {};
  const root = getComputedStyle(document.documentElement);
  let n = 0;
  for (let i = 0; i < root.length && n < 40; i++) {
    const name = root.item(i);
    if (!name.startsWith('--')) continue;
    const value = root.getPropertyValue(name).trim();
    if (value.length > 160) continue;
    cssVariables[name] = value;
    n++;
  }
  return {
    colors: top(colors, 10),
    backgrounds: top(backgrounds, 10),
    fonts: top(fonts, 8),
    fontSizes: top(sizes, 10),
    radii: top(radii, 8),
    shadows: top(shadows, 6),
    cssVariables,
  };
}

/** At most 64 visible elements by priority, ordered by their top edge. */
function outline(all: readonly Element[]): Element[] {
  const picked = new Set<Element>();
  const take = (test: (el: Element) => boolean, limit: number) => {
    let n = 0;
    for (const element of all) {
      if (picked.size >= 64 || n >= limit) break;
      if (!picked.has(element) && test(element)) {
        picked.add(element);
        n++;
      }
    }
  };
  take((el) => LANDMARKS.has(el.localName), 18);
  take((el) => HEADINGS.has(el.localName), 16);
  take((el) => CONTROLS.has(el.localName) || el.hasAttribute('role'), 16);
  take((el) => BLOCKS.has(el.localName), 14);
  take(() => true, 64);
  return [...picked].toSorted(
    (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
  );
}

function overlapDetail(other: Element, w: number, h: number): string {
  const text = textOf(other).slice(0, 40);
  return `overlaps ${other.localName} "${text}" by ${Math.round(w)}×${Math.round(h)}px`;
}

function lineBoxes(element: Element): Rect[] {
  const out: Rect[] = [];
  const rects = element.getClientRects();
  const base = designRect(element);
  const shift = {
    x: base.x - element.getBoundingClientRect().left,
    y: base.y - element.getBoundingClientRect().top,
  };
  for (const r of rects) {
    const cut = clipped(element, {
      x: r.left + shift.x,
      y: r.top + shift.y,
      width: r.width,
      height: r.height,
    });
    if (cut) out.push(cut);
  }
  return out;
}

function problems(all: readonly Element[]): Problem[] {
  const width = frameWidth();
  const height = frameHeight();
  const leaves = all.filter((el) => hasOwnText(el) || LEAF_TAGS.has(el.localName));
  const out: Problem[] = [];
  const below: { element: Element; rect: Rect }[] = [];
  for (const leaf of leaves) {
    const rect = clipped(leaf, designRect(leaf));
    if (!rect) continue;
    const past: string[] = [];
    if (rect.x < -0.5) past.push(`${Math.round(-rect.x)}px past the left edge`);
    const right = rect.x + rect.width - width;
    if (right > 0.5) past.push(`${Math.round(right)}px past the right edge`);
    if (past.length > 0) {
      out.push({
        type: 'off-frame',
        element: idOf(leaf),
        selector: selectorOf(leaf),
        ...(textOf(leaf) ? { text: textOf(leaf) } : {}),
        rect: rounded(rect),
        detail: past.join(' and '),
      });
    }
    if (rect.y + rect.height - height > 0.5) below.push({ element: leaf, rect });
  }
  if (below.length > 0) {
    const first = below.toSorted((a, b) => a.rect.y - b.rect.y)[0];
    const furthest = Math.max(...below.map((b) => b.rect.y + b.rect.height));
    if (first) {
      out.push({
        type: 'off-frame',
        element: idOf(first.element),
        selector: selectorOf(first.element),
        ...(textOf(first.element) ? { text: textOf(first.element) } : {}),
        rect: rounded(first.rect),
        detail: `content runs ${Math.round(furthest - height)}px below the frame's ${height}px height (${below.length} elements, from this one down)`,
      });
    }
  }
  // Clipped text.
  for (const box of all) {
    const cs = getComputedStyle(box);
    if (!clips(cs) || !(box instanceof HTMLElement)) continue;
    const ellipsis = cs.textOverflow === 'ellipsis';
    let cut: Element | null = null;
    if (
      hasOwnText(box) &&
      (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1)
    )
      cut = box;
    else {
      const r = designRect(box);
      for (const leaf of leaves) {
        if (leaf === box || !box.contains(leaf) || !hasOwnText(leaf)) continue;
        const l = designRect(leaf);
        if (
          l.x < r.x - 1 ||
          l.y < r.y - 1 ||
          l.x + l.width > r.x + r.width + 1 ||
          l.y + l.height > r.y + r.height + 1
        ) {
          cut = leaf;
          break;
        }
      }
    }
    if (!cut) continue;
    out.push({
      type: 'clipped',
      element: idOf(box),
      selector: selectorOf(box),
      ...(textOf(cut) ? { text: textOf(cut).slice(0, 180) } : {}),
      rect: rounded(designRect(box)),
      detail: ellipsis ? 'text cut off with an ellipsis' : 'text cut off by the box (overflow)',
    });
  }
  // Overlaps among the first 400 leaves.
  const first = leaves.slice(0, 400).map((element) => ({ element, boxes: lineBoxes(element) }));
  for (let i = 0; i < first.length; i++) {
    const a = first[i];
    if (!a) continue;
    for (let j = i + 1; j < first.length; j++) {
      const b = first[j];
      if (!b || a.element.contains(b.element) || b.element.contains(a.element)) continue;
      let hit: { w: number; h: number; rect: Rect } | null = null;
      for (const ra of a.boxes) {
        for (const rb of b.boxes) {
          const w = Math.min(ra.x + ra.width, rb.x + rb.width) - Math.max(ra.x, rb.x);
          const h = Math.min(ra.y + ra.height, rb.y + rb.height) - Math.max(ra.y, rb.y);
          if (w > 4 && h > 4 && (!hit || w * h > hit.w * hit.h)) {
            hit = {
              w,
              h,
              rect: { x: Math.max(ra.x, rb.x), y: Math.max(ra.y, rb.y), width: w, height: h },
            };
          }
        }
      }
      if (!hit) continue;
      out.push({
        type: 'overlap',
        element: idOf(a.element),
        selector: selectorOf(a.element),
        other: { element: idOf(b.element), selector: selectorOf(b.element) },
        ...(textOf(a.element) ? { text: textOf(a.element) } : {}),
        rect: rounded(hit.rect),
        detail: overlapDetail(b.element, hit.w, hit.h),
      });
    }
  }
  return out;
}

/** `uo:inspect-frame`. */
export function inspectFrame(m: {
  elements?: string[];
  selectors?: string[];
  sourceBytes?: number;
}): FrameInspection {
  const all: Element[] = [];
  for (const element of document.body?.querySelectorAll('*') ?? []) {
    const svg = element.closest('svg');
    if (SKIP.has(element.localName) || (svg && svg !== element)) continue;
    if (visible(element)) all.push(element);
  }
  let elements: Entry[];
  let unmatched: FrameInspection['unmatched'];
  const ids = Array.isArray(m.elements) ? m.elements.slice(0, 200) : null;
  const selectors = Array.isArray(m.selectors) ? m.selectors.slice(0, 20) : null;
  if (ids || selectors) {
    elements = [];
    for (const id of ids ?? []) {
      const element = byId(id);
      if (element) elements.push(entry(element));
    }
    for (const selector of selectors ?? []) {
      let found: Element[];
      try {
        found = [...document.querySelectorAll(selector)].filter((el) => visible(el)).slice(0, 20);
      } catch {
        (unmatched ??= []).push({ selector, reason: 'invalid selector' });
        continue;
      }
      if (found.length === 0) (unmatched ??= []).push({ selector, reason: 'no visible match' });
      for (const element of found) elements.push(entry(element, selector));
    }
  } else elements = outline(all).map((element) => entry(element));
  const found = problems(all);
  return {
    document: {
      title: document.title,
      width: frameWidth(),
      height: frameHeight(),
      sourceBytes: Number(m.sourceBytes) || 0,
    },
    design: design(all),
    elements,
    ...(unmatched ? { unmatched } : {}),
    problems: found.slice(0, 30),
    problemCount: found.length,
  };
}

// Where elements are and how they are turned and scaled, in design pixels: this document's own
// CSS pixels, less the bleed (CANVAS-EDIT-005).

import type { Rect, Size } from '../protocol.ts';
import { bleed, frameHeight, frameWidth } from './bleed.ts';
import { matrixOf, round2, rotateDegrees, scaleValues } from './css.ts';
import { isLocked } from './dom.ts';

export function designRect(element: Element): Rect {
  const r = element.getBoundingClientRect();
  return {
    x: round2(r.left - bleed),
    y: round2(r.top - bleed),
    width: round2(r.width),
    height: round2(r.height),
  };
}

/**
 * The element's own turn, in degrees clockwise: its `rotate` plus the angle of its transform,
 * when that transform is a plain turn (a scale may ride along). Skew, flip and 3D give null.
 */
export function ownRotation(element: Element): number | null {
  const cs = getComputedStyle(element);
  const turn = rotateDegrees(cs.rotate);
  if (turn === null) return null;
  if (cs.transform === 'none') return round2(turn);
  const m = matrixOf(cs.transform);
  if (!m) return null;
  const [a = Number.NaN, b = Number.NaN, c = Number.NaN, d = Number.NaN] = m;
  if (!(a * d - b * c > 0) || Math.abs(a * c + b * d) > 1e-6 * (a * a + b * b)) return null;
  return round2(turn + (Math.atan2(b, a) * 180) / Math.PI);
}

/** The element's own scale each way: its `scale` times its transform's column lengths. */
export function ownScale(element: Element): { x: number; y: number } {
  const cs = getComputedStyle(element);
  const scale = scaleValues(cs.scale);
  let x = scale[0] ?? 1;
  let y = scale[1] ?? x;
  const m = matrixOf(cs.transform);
  if (m) {
    const [a = 1, b = 0, c = 0, d = 1] = m;
    x *= Math.hypot(a, b);
    y *= Math.hypot(c, d);
  }
  return { x, y };
}

const REPLACED = new Set(['img', 'video', 'iframe', 'canvas', 'object', 'embed', 'svg']);
const SIZABLE_INLINE = new Set([...REPLACED, 'input', 'select', 'textarea', 'button']);

/** A 2D matrix (or none): `matrix(…)`, never `matrix3d(…)`. */
function is2d(transform: string): boolean {
  return transform === 'none' || matrixOf(transform) !== null;
}

/**
 * Sizable when the box takes a width and height and the stage's grips can follow its axes
 * (CANVAS-EDIT-005).
 */
export function sizable(element: Element): boolean {
  const cs = getComputedStyle(element);
  if (cs.display === 'contents' || cs.display === 'none') return false;
  if (cs.display === 'inline' && !SIZABLE_INLINE.has(element.localName)) return false;
  if (ownRotation(element) === null) return false;
  if (!is2d(cs.transform)) return false;
  for (let node = element.parentElement; node; node = node.parentElement) {
    const ps = getComputedStyle(node);
    if (ps.perspective !== 'none' || !is2d(ps.transform)) return false;
    const scales = scaleValues(ps.scale);
    if (scales.length > 2 || scales.some((v) => !(v > 0))) return false;
    const s = ownScale(node);
    if (!(s.x > 0) || !(s.y > 0)) return false;
    if (Math.abs(s.x - s.y) > 1e-6 * Math.max(s.x, s.y)) return false;
    const rotate = rotateDegrees(ps.rotate);
    if (rotate === null || rotate % 360 !== 0) return false;
    const m = matrixOf(ps.transform);
    if (m) {
      const [a = 1, b = 0, c = 0, d = 1] = m;
      if (a <= 0 || d <= 0 || Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6) return false;
    }
  }
  return true;
}

/**
 * How far the rendered box is from the layout box: the element's and its ancestors' scale. A
 * turned element's bounds are wider than its box, so the scale is read off the width those bounds
 * would have at this turn.
 */
export function renderScale(element: Element, rect: Rect): { x: number; y: number } {
  const { w, h } = layoutSize(element);
  const turn = ownRotation(element) ?? 0;
  if (turn && w > 0) {
    const own = ownScale(element);
    const rad = (turn * Math.PI) / 180;
    const span = w * own.x * Math.abs(Math.cos(rad)) + h * own.y * Math.abs(Math.sin(rad));
    const k = span > 0 && rect.width > 0 ? rect.width / span : 1;
    return { x: k * own.x, y: k * own.y };
  }
  return {
    x: w > 0 && rect.width > 0 ? rect.width / w : 1,
    y: h > 0 && rect.height > 0 ? rect.height / h : 1,
  };
}

const sidePx = (cs: CSSStyleDeclaration, property: string): number =>
  Number.parseFloat(cs.getPropertyValue(property)) || 0;

/**
 * The layout size: the border box for HTML, unrounded (offset sizes are whole pixels, which
 * skews a scale read from a fractional box), the bounding box for SVG.
 */
export function layoutSize(element: Element): { w: number; h: number } {
  const cs = getComputedStyle(element);
  if (element instanceof HTMLElement) {
    const w = Number.parseFloat(cs.width);
    const h = Number.parseFloat(cs.height);
    if (cs.display === 'inline' || !Number.isFinite(w) || !Number.isFinite(h))
      return { w: element.offsetWidth, h: element.offsetHeight };
    if (cs.boxSizing === 'border-box') return { w, h };
    const extra = (a: string, b: string) =>
      sidePx(cs, `padding-${a}`) +
      sidePx(cs, `padding-${b}`) +
      sidePx(cs, `border-${a}-width`) +
      sidePx(cs, `border-${b}-width`);
    return { w: w + extra('left', 'right'), h: h + extra('top', 'bottom') };
  }
  const w = Number.parseFloat(cs.width);
  const h = Number.parseFloat(cs.height);
  if (Number.isFinite(w) && Number.isFinite(h)) return { w, h };
  const r = element.getBoundingClientRect();
  return { w: r.width, h: r.height };
}

/** The rendered box before the element's own turn. */
export function renderedBox(element: Element, rect = designRect(element)): Size {
  const { w, h } = layoutSize(element);
  if (!(w > 0) || !(h > 0)) return { width: rect.width, height: rect.height };
  const s = renderScale(element, rect);
  return { width: round2(w * s.x), height: round2(h * s.y) };
}

/** The parent's box; a `body` child's is the viewport. */
export function parentBounds(element: Element): Rect {
  const p = element.parentElement;
  return !p || p === document.body || p === document.documentElement
    ? { x: 0, y: 0, width: frameWidth(), height: frameHeight() }
    : designRect(p);
}

const INLINE_GEOMETRY = new Set(['img', 'video', 'iframe', 'canvas', 'object', 'embed', 'svg']);

/** Geometry enabled (CANVAS-EDIT-005). */
export function geometryEnabled(element: Element): boolean {
  if (isLocked(element)) return false;
  const svg = element instanceof SVGSVGElement;
  if (!(element instanceof HTMLElement) && !svg) return false;
  const cs = getComputedStyle(element);
  if (cs.display === 'contents' || cs.display === 'none') return false;
  if (cs.display === 'inline' && !INLINE_GEOMETRY.has(element.localName)) return false;
  if (!is2d(cs.transform) || rotateDegrees(cs.rotate) === null) return false;
  if (scaleValues(cs.scale).length > 2) return false;
  for (let p = element.parentElement; p; p = p.parentElement) {
    const ps = getComputedStyle(p);
    if (ps.perspective !== 'none' || !is2d(ps.transform) || rotateDegrees(ps.rotate) === null)
      return false;
  }
  return true;
}

// spec: CANVAS-EDIT-005 says canAlign "needs a parent other than body or html", while
// CANVAS-EDIT-021 aligns a body child in the viewport. Read as doop does: the element is neither
// body nor html, so a body child aligns in the viewport.
export function canAlign(element: Element, enabled = geometryEnabled(element)): boolean {
  return (
    enabled &&
    element !== document.body &&
    element !== document.documentElement &&
    element.parentElement !== null
  );
}

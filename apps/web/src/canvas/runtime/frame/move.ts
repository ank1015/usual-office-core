// Geometry edits (CANVAS-EDIT-021): moves, nudges, alignment, rotation, flips and sizes, written
// as the inline styles that put the element where it was asked to be.

import type { GeometryEdit } from '../protocol.ts';
import { rotateDegrees, round2, scaleValues } from './css.ts';
import {
  designRect,
  geometryEnabled,
  canAlign,
  ownRotation,
  parentBounds,
  renderScale,
} from './geometry.ts';
import { gesturePart, patch, type GesturePart } from './styles.ts';

type Styled = Element & ElementCSSInlineStyle;

const ALIGN = { start: 0, center: 0.5, end: 1 } as const;

/** Whether an edit may apply: not `html`, not locked, geometry enabled. */
export function movable(element: Element | null): element is Styled {
  return element !== null && element !== document.documentElement && geometryEnabled(element);
}

function isAuto(element: Element, property: 'right' | 'bottom'): boolean {
  try {
    return String(element.computedStyleMap().get(property)) === 'auto';
  } catch {
    const value = (element as Styled).style.getPropertyValue(property);
    return !value || value === 'auto';
  }
}

/** An absolute or fixed element (not body) with `right` and `bottom` auto moves by left/top. */
function offsetAnchored(element: Element, cs: CSSStyleDeclaration): boolean {
  return (
    (cs.position === 'absolute' || cs.position === 'fixed') &&
    element !== document.body &&
    isAuto(element, 'right') &&
    isAuto(element, 'bottom')
  );
}

interface ProbeBasis {
  mode: 'offset' | 'translate';
  baseLeft: number;
  baseTop: number;
  z: string;
  zeroX: number;
  zeroY: number;
  a: number;
  b: number;
  c: number;
  d: number;
  det: number;
}

interface ProbeCachePart extends GesturePart {
  bases: Map<Element, ProbeBasis>;
}

function probeCache(): Map<Element, ProbeBasis> | null {
  return (
    gesturePart<ProbeCachePart>('move-probe', () => ({
      bases: new Map(),
      cancel() {
        /* Style restoration handles all visual state. */
      },
      ops() {
        return [];
      },
    }))?.bases ?? null
  );
}

/**
 * Probes `set(0,0)`, `set(100,0)` and `set(0,100)` with transitions off, returning the affine
 * Jacobian mapping CSS offsets `(a, b)` to rendered top-left `(x, y)`, and restores the style
 * in the same task. Null when the basis is singular.
 */
function measureBasis(
  element: Styled,
  set: (a: number, b: number) => void,
  meta: Pick<ProbeBasis, 'mode' | 'baseLeft' | 'baseTop' | 'z'>,
): ProbeBasis | null {
  const original = element.getAttribute('style');
  try {
    element.style.setProperty('transition', 'none', 'important');
    set(0, 0);
    const zero = designRect(element);
    set(100, 0);
    const right = designRect(element);
    set(0, 100);
    const down = designRect(element);
    const a = (right.x - zero.x) / 100;
    const b = (right.y - zero.y) / 100;
    const c = (down.x - zero.x) / 100;
    const d = (down.y - zero.y) / 100;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-6) return null;
    return { ...meta, zeroX: zero.x, zeroY: zero.y, a, b, c, d, det };
  } finally {
    if (original === null) element.removeAttribute('style');
    else element.setAttribute('style', original);
  }
}

function solveBasis(basis: ProbeBasis, x: number, y: number): [number, number] {
  const px = x - basis.zeroX;
  const py = y - basis.zeroY;
  return [(basis.d * px - basis.c * py) / basis.det, (basis.a * py - basis.b * px) / basis.det];
}

/** Moves the rendered box's top-left by `(dx, dy)` design pixels. */
export function moveBy(element: Styled, dx: number, dy: number): boolean {
  const rect = designRect(element);
  const x = rect.x + dx;
  const y = rect.y + dy;
  const cache = probeCache();
  let basis = cache?.get(element) ?? null;
  if (!basis) {
    const cs = getComputedStyle(element);
    if (offsetAnchored(element, cs)) {
      const baseLeft = Number.parseFloat(cs.left) || 0;
      const baseTop = Number.parseFloat(cs.top) || 0;
      basis = measureBasis(
        element,
        (a, b) => {
          element.style.setProperty('left', `${baseLeft + a}px`, 'important');
          element.style.setProperty('top', `${baseTop + b}px`, 'important');
        },
        { mode: 'offset', baseLeft, baseTop, z: '' },
      );
    } else {
      const parts = cs.translate.match(/calc\([^)]*\)|\S+/g) ?? [];
      const z = parts.length === 3 ? ` ${parts[2]}` : '';
      basis = measureBasis(
        element,
        (a, b) => element.style.setProperty('translate', `${a}px ${b}px${z}`, 'important'),
        { mode: 'translate', baseLeft: 0, baseTop: 0, z },
      );
    }
    if (!basis) return false;
    cache?.set(element, basis);
  }
  const solved = solveBasis(basis, x, y);
  if (basis.mode === 'offset') {
    patch(element, {
      left: `${round2(basis.baseLeft + solved[0])}px`,
      top: `${round2(basis.baseTop + solved[1])}px`,
    });
    return true;
  }
  const [tx, ty] = solved.map(round2);
  patch(element, { translate: `${tx}px ${ty}px${basis.z}` });
  return true;
}

/** The parent's flex main axis, when the element is a flex item: `width` or `height`. */
export function flexMainAxis(element: Element): 'width' | 'height' | null {
  const parent = element.parentElement;
  if (!parent) return null;
  const ps = getComputedStyle(parent);
  if (ps.display !== 'flex' && ps.display !== 'inline-flex') return null;
  const row = ps.flexDirection.startsWith('row');
  const horizontal = ps.writingMode.startsWith('horizontal');
  return row === horizontal ? 'width' : 'height';
}

function pixels(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

/** A size written from a rendered length: the scale `k` off, then `padding` off. */
function writtenSize(value: number, k: number, padding: number): string {
  return `${round2(Math.max(0, value / (k > 0 ? k : 1) - padding))}px`;
}

/** Applies one geometry edit to the live element. */
export function editGeometry(element: Styled, edit: GeometryEdit): boolean {
  const cs = getComputedStyle(element);
  switch (edit.kind) {
    case 'rotate': {
      probeCache()?.delete(element);
      const current = rotateDegrees(cs.rotate) ?? 0;
      const own = ownRotation(element);
      if (own === null || !Number.isFinite(edit.value)) return false;
      patch(element, { rotate: `${round2(current + edit.value - own)}deg` });
      return true;
    }
    case 'flip': {
      probeCache()?.delete(element);
      const scale = scaleValues(cs.scale);
      const sx = scale[0] ?? 1;
      const sy = scale[1] ?? sx;
      patch(element, { scale: edit.axis === 'x' ? `${-sx} ${sy}` : `${sx} ${-sy}` });
      return true;
    }
    case 'size': {
      probeCache()?.delete(element);
      // The edit gives the rendered border box: the scales come off, then a content box's
      // padding and border.
      const scale = renderScale(element, designRect(element));
      const content = cs.boxSizing !== 'border-box';
      const extra = (a: string, b: string) =>
        content
          ? pixels(cs.getPropertyValue(`padding-${a}`)) +
            pixels(cs.getPropertyValue(`padding-${b}`)) +
            pixels(cs.getPropertyValue(`border-${a}-width`)) +
            pixels(cs.getPropertyValue(`border-${b}-width`))
          : 0;
      const styles: Record<string, string> = {};
      if (edit.width !== undefined && Number.isFinite(edit.width))
        styles['width'] = writtenSize(edit.width, scale.x, extra('left', 'right'));
      if (edit.height !== undefined && Number.isFinite(edit.height))
        styles['height'] = writtenSize(edit.height, scale.y, extra('top', 'bottom'));
      const main = flexMainAxis(element);
      if (main && styles[main] !== undefined) {
        styles['flex-grow'] = '0';
        styles['flex-shrink'] = '0';
        styles['flex-basis'] = 'auto';
      }
      patch(element, styles);
      // A west or north pull keeps the opposite edge: a positioned element moves by what it grew.
      const at = { x: edit.x, y: edit.y };
      if ((at.x !== undefined || at.y !== undefined) && offsetAnchored(element, cs)) {
        const rect = designRect(element);
        const dx = at.x !== undefined && Number.isFinite(at.x) ? at.x - rect.x : 0;
        const dy = at.y !== undefined && Number.isFinite(at.y) ? at.y - rect.y : 0;
        if (dx !== 0 || dy !== 0) moveBy(element, dx, dy);
      }
      return true;
    }
    case 'nudge':
      return (
        Number.isFinite(edit.dx) && Number.isFinite(edit.dy) && moveBy(element, edit.dx, edit.dy)
      );
    case 'move': {
      const rect = designRect(element);
      return (
        Number.isFinite(edit.x) &&
        Number.isFinite(edit.y) &&
        moveBy(element, edit.x - rect.x, edit.y - rect.y)
      );
    }
    case 'position':
    case 'align': {
      const rect = designRect(element);
      const bounds = parentBounds(element);
      const size = edit.axis === 'x' ? 'width' : 'height';
      let target: number;
      if (edit.kind === 'position') {
        if (!Number.isFinite(edit.value)) return false;
        target = bounds[edit.axis] + edit.value;
      } else {
        if (!canAlign(element)) return false;
        target = bounds[edit.axis] + (bounds[size] - rect[size]) * ALIGN[edit.edge];
      }
      const delta = target - rect[edit.axis];
      return moveBy(element, edit.axis === 'x' ? delta : 0, edit.axis === 'y' ? delta : 0);
    }
  }
}

/**
 * The elements a geometry gesture moves: movable ones, without those inside another (a picked
 * parent carries its picked descendants).
 */
export function outermost(elements: readonly Element[]): Styled[] {
  const ok = elements.filter(movable);
  return ok.filter((el) => !ok.some((other) => other !== el && other.contains(el)));
}

/**
 * Applies an edit to the picked elements: a move takes the first (the pressed one) to its place
 * and the others by the same delta; other edits apply to each.
 */
export function editAll(elements: readonly Element[], edit: GeometryEdit): boolean {
  const targets = outermost(elements);
  const first = targets[0];
  if (!first) return false;
  if (edit.kind === 'move') {
    const rect = designRect(first);
    const dx = edit.x - rect.x;
    const dy = edit.y - rect.y;
    let moved = false;
    for (const el of targets) moved = moveBy(el, dx, dy) || moved;
    return moved;
  }
  let changed = false;
  for (const el of edit.kind === 'nudge' ? targets : elements.filter(movable)) {
    changed = editGeometry(el, edit) || changed;
  }
  return changed;
}

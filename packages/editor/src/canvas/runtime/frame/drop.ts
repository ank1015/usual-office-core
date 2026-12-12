// Where dragged layers land (CANVAS-EDIT-024): a free move, or a drop into a container with the
// styles that place each dragged element there. Worked out here, where layout is known.

import type { Drop, PlacedAt, Placement, Rect, Reply } from '../protocol.ts';
import { bleed, frameHeight, frameWidth } from './bleed.ts';
import { matrixOf } from './css.ts';
import { byId, DRAWING, idOf, isLocked } from './dom.ts';
import { designRect, renderScale } from './geometry.ts';
import { outermost } from './move.ts';

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const NOT_LAYERS = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript']);
const CONTAINERS = new Set(
  'body div section main article aside header footer nav form fieldset li dt dd td th figure figcaption'.split(
    ' ',
  ),
);
/** Elements that only stay parsed where they are: they reorder, never change parent. */
const TABLE_PARTS = new Set([
  'tr',
  'td',
  'th',
  'tbody',
  'thead',
  'tfoot',
  'caption',
  'col',
  'colgroup',
]);
/** Elements that may not hold another of their kind (CANVAS-EL-014). */
const NO_NESTING = ['a', 'form', 'button'];

interface Axes {
  horizontal: boolean;
  reverse: boolean;
  wrapped: boolean;
}

function num(value: string): number {
  return Number.parseFloat(value) || 0;
}

function isDragged(element: Element, dragged: readonly Element[]): boolean {
  return dragged.some((d) => d === element || d.contains(element));
}

/** Whether the content rules (CANVAS-EL-014) let the dragged elements in. */
function allowed(parent: Element, dragged: readonly Element[]): boolean {
  for (const element of dragged) {
    if (TABLE_PARTS.has(element.localName) && element.parentElement !== parent) return false;
    for (const tag of NO_NESTING) {
      const holds = element.localName === tag || element.querySelector(tag) !== null;
      if (holds && parent.closest(tag) !== null) return false;
    }
  }
  return true;
}

function isContainer(element: Element | null, dragged: readonly Element[]): boolean {
  if (!element || element.namespaceURI !== HTML_NS || isLocked(element)) return false;
  if (idOf(element) === null || isDragged(element, dragged)) return false;
  const drawing = element.getAttribute(DRAWING);
  if (drawing !== null && drawing !== 'group') return false;
  const tag = element.localName;
  if (tag === 'ul' || tag === 'ol') return dragged.every((d) => d.localName === 'li');
  if (tag === 'dl') return dragged.every((d) => d.localName === 'dt' || d.localName === 'dd');
  return CONTAINERS.has(tag) && getComputedStyle(element).display !== 'contents';
}

function axesOf(parent: Element): Axes {
  const cs = getComputedStyle(parent);
  const vertical = cs.writingMode.startsWith('vertical');
  const flex = cs.display.includes('flex');
  const grid = cs.display.includes('grid');
  const row = flex
    ? cs.flexDirection.startsWith('row')
    : grid && !cs.gridAutoFlow.startsWith('column');
  const horizontal = row ? !vertical : vertical;
  let reverse = row ? cs.direction === 'rtl' : cs.writingMode === 'vertical-rl';
  if (flex && cs.flexDirection.includes('reverse')) reverse = !reverse;
  return { horizontal, reverse, wrapped: grid || (flex && cs.flexWrap !== 'nowrap') };
}

/** A skewed or turned layout gives free moves only. */
function straight(element: Element | null): boolean {
  for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
    const cs = getComputedStyle(node);
    const m = cs.transform === 'none' ? [1, 0, 0, 1] : matrixOf(cs.transform);
    if (!m) return false;
    const [a = 1, b = 0, c = 0, d = 1] = m;
    if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6 || a <= 0 || d <= 0) return false;
    if (cs.rotate !== 'none' && num(cs.rotate) !== 0) return false;
  }
  return true;
}

function floating(element: Element): boolean {
  const position = getComputedStyle(element).position;
  return position === 'absolute' || position === 'fixed';
}

function inFlow(element: Element): boolean {
  if (NOT_LAYERS.has(element.localName)) return false;
  const cs = getComputedStyle(element);
  return cs.display !== 'none' && cs.position !== 'absolute' && cs.position !== 'fixed';
}

/**
 * A box that places its layers by hand: no flex or grid, nothing else in flow, and it is `body`,
 * a canvas group, or already holds a placed layer.
 */
function freeform(parent: Element, dragged: readonly Element[]): boolean {
  const display = getComputedStyle(parent).display;
  if (display.includes('flex') || display.includes('grid')) return false;
  const others = [...parent.children].filter(
    (child) => !isDragged(child, dragged) && !NOT_LAYERS.has(child.localName),
  );
  if (others.some(inFlow)) return false;
  return parent === document.body || parent.getAttribute(DRAWING) === 'group' || others.length > 0;
}

/** The corner an absolute child of the parent is placed from, in design pixels, and its scale. */
function placementOrigin(parent: Element): {
  x: number;
  y: number;
  scale: { x: number; y: number };
} {
  for (
    let cb: Element | null = parent;
    cb && cb !== document.documentElement;
    cb = cb.parentElement
  ) {
    const cs = getComputedStyle(cb);
    if (
      cs.position !== 'static' ||
      cs.transform !== 'none' ||
      /paint|layout|strict|content/.test(cs.contain)
    ) {
      const r = designRect(cb);
      const scale = renderScale(cb, r);
      return {
        x: r.x + num(cs.borderLeftWidth) * scale.x,
        y: r.y + num(cs.borderTopWidth) * scale.y,
        scale,
      };
    }
  }
  return { x: -scrollX - bleed, y: -scrollY - bleed, scale: { x: 1, y: 1 } };
}

/** The transform without its translation, when it has one: a turn or scale is kept. */
function keptTransform(element: Element & ElementCSSInlineStyle, out: Placement): void {
  const transform = getComputedStyle(element).transform;
  if (transform === 'none') return;
  const matrix = new DOMMatrix(transform);
  if (!matrix.m41 && !matrix.m42 && !matrix.m43) return;
  matrix.m41 = 0;
  matrix.m42 = 0;
  matrix.m43 = 0;
  out.styles['transform'] = matrix.isIdentity ? 'none' : matrix.toString();
  if (element.style.getPropertyPriority('transform') === 'important') {
    out.important = [...(out.important ?? []), 'transform'];
  }
}

function absolutePlacement(element: HTMLElement, parent: Element, at?: PlacedAt): Placement {
  const id = idOf(element) ?? '';
  const origin = placementOrigin(parent);
  const shown = designRect(element);
  const rect = at ? { ...shown, x: at.x, y: at.y } : shown;
  const cs = getComputedStyle(element);
  // By the centre, which a turn or scale about it leaves in place; the transform's own move stays.
  const shift = new DOMMatrix(cs.transform === 'none' ? undefined : cs.transform);
  const cx = (rect.x + rect.width / 2 - origin.x) / origin.scale.x - shift.e;
  const cy = (rect.y + rect.height / 2 - origin.y) / origin.scale.y - shift.f;
  return {
    element: id,
    styles: {
      inset: null,
      right: null,
      bottom: null,
      translate: null,
      order: null,
      'flex-shrink': null,
      float: null,
      position: 'absolute',
      left: `${Math.round(cx - element.offsetWidth / 2 - num(cs.marginLeft))}px`,
      top: `${Math.round(cy - element.offsetHeight / 2 - num(cs.marginTop))}px`,
    },
  };
}

function flowPlacement(element: HTMLElement, parent: Element, order: string): Placement {
  const id = idOf(element) ?? '';
  const flex = getComputedStyle(parent).display.includes('flex');
  const orderValue = order === '0' ? null : order;
  const out: Placement = { element: id, styles: {} };
  if (!floating(element)) {
    out.styles = { translate: null, order: orderValue };
  } else if (element.style.getPropertyValue('position')) {
    out.styles = {
      position: null,
      inset: null,
      left: null,
      top: null,
      right: null,
      bottom: null,
      translate: null,
      float: null,
      'z-index': null,
      order: orderValue,
    };
    if ([...element.children].some(floating)) out.styles['position'] = 'relative';
    if (flex) out.styles['flex-shrink'] = '0';
  } else {
    // Placed by a stylesheet: every placing value is overridden.
    out.styles = {
      position: 'relative',
      inset: 'auto',
      'inset-block': 'auto',
      'inset-inline': 'auto',
      translate: 'none',
      float: 'none',
      order,
      'grid-area': 'auto',
    };
    out.important = Object.keys(out.styles);
  }
  keptTransform(element, out);
  return out;
}

interface Slot {
  to: Drop['to'];
  line: Rect;
  order: string;
}

/** A container with nothing to stand beside: the start of its content. */
function insideSlot(parent: Element, bounds: Rect, axes: Axes): Slot {
  const cs = getComputedStyle(parent);
  const scale = renderScale(parent, bounds);
  const left = bounds.x + (num(cs.borderLeftWidth) + num(cs.paddingLeft)) * scale.x;
  const top = bounds.y + (num(cs.borderTopWidth) + num(cs.paddingTop)) * scale.y;
  const right =
    bounds.x + bounds.width - (num(cs.borderRightWidth) + num(cs.paddingRight)) * scale.x;
  const bottom =
    bounds.y + bounds.height - (num(cs.borderBottomWidth) + num(cs.paddingBottom)) * scale.y;
  return {
    to: { element: idOf(parent) ?? '', place: 'first' },
    order: '0',
    line: axes.horizontal
      ? { x: axes.reverse ? right : left, y: top, width: 0, height: Math.max(20, bottom - top) }
      : { x: left, y: axes.reverse ? bottom : top, width: Math.max(20, right - left), height: 0 },
  };
}

function bestSlot(parent: Element, dragged: readonly Element[], x: number, y: number): Slot {
  const axes = axesOf(parent);
  const bounds = designRect(parent);
  let best: Slot | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const child of parent.children) {
    if (isDragged(child, dragged) || NOT_LAYERS.has(child.localName) || idOf(child) === null)
      continue;
    const cs = getComputedStyle(child);
    const rect = designRect(child);
    if (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      cs.position === 'absolute' ||
      cs.position === 'fixed'
    )
      continue;
    if (!(rect.width > 0) || !(rect.height > 0)) continue;
    const start = axes.horizontal ? rect.x : rect.y;
    const length = axes.horizontal ? rect.width : rect.height;
    const crossStart = axes.horizontal ? rect.y : rect.x;
    const crossLength = axes.horizontal ? rect.height : rect.width;
    const main = axes.horizontal ? x : y;
    const cross = axes.horizontal ? y : x;
    for (const place of ['before', 'after'] as const) {
      const end = (place === 'after') !== axes.reverse;
      const edge = start + (end ? length : 0);
      const crossDistance = Math.max(crossStart - cross, 0, cross - crossStart - crossLength);
      const score = Math.abs(main - edge) + crossDistance * 4;
      if (score >= distance) continue;
      distance = score;
      const line = axes.horizontal
        ? {
            x: edge,
            y: axes.wrapped ? rect.y : bounds.y,
            width: 0,
            height: axes.wrapped ? rect.height : bounds.height,
          }
        : {
            x: axes.wrapped ? rect.x : bounds.x,
            y: edge,
            width: axes.wrapped ? rect.width : bounds.width,
            height: 0,
          };
      best = { to: { element: idOf(child) ?? '', place }, line, order: cs.order };
    }
  }
  return best ?? insideSlot(parent, bounds, axes);
}

/** `uo:move-target`: a free move, a drop, or neither. */
export function moveTarget(ids: readonly string[], x: number, y: number): Reply<'uo:move-target'> {
  const dragged = outermost(ids.map(byId).filter((el): el is Element => el !== null)).filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  );
  const source = dragged[0];
  if (!source || !Number.isFinite(x) || !Number.isFinite(y)) return { free: false };
  const floats = floating(source);
  if (!straight(source.parentElement)) return { free: true };
  if (x < 0 || y < 0 || x >= frameWidth() || y >= frameHeight()) return { free: floats };
  let hit: Element | null = null;
  for (const element of document.elementsFromPoint(x + bleed, y + bleed)) {
    if (!isDragged(element, dragged)) {
      hit = element;
      break;
    }
  }
  if (!hit || isLocked(hit)) return { free: false };
  if (hit === document.documentElement) hit = document.body;
  let parent: Element | null = hit;
  while (parent && !isContainer(parent, dragged)) parent = parent.parentElement;
  if (!parent) return { free: false };
  // Near a container's edge, along the outer container's axis, the drop goes beside it.
  if (parent === hit && parent !== source.parentElement && parent !== document.body) {
    const outer = parent.parentElement;
    if (outer && isContainer(outer, dragged)) {
      const axes = axesOf(outer);
      const r = designRect(parent);
      const at = axes.horizontal ? x : y;
      const start = axes.horizontal ? r.x : r.y;
      const size = axes.horizontal ? r.width : r.height;
      const edge = Math.min(12, size * 0.2);
      if (at - start < edge || start + size - at < edge) parent = outer;
    }
  }
  if (floats && parent === source.parentElement) return { free: true };
  if (!straight(parent) || !allowed(parent, dragged)) return { free: false };
  const container = designRect(parent);
  if (freeform(parent, dragged)) {
    let last: Element | null = null;
    for (let i = parent.children.length - 1; i >= 0 && !last; i--) {
      const child = parent.children[i];
      if (
        child &&
        !isDragged(child, dragged) &&
        !NOT_LAYERS.has(child.localName) &&
        idOf(child) !== null
      )
        last = child;
    }
    const to: Drop['to'] = last
      ? { element: idOf(last) ?? '', place: 'after' }
      : { element: idOf(parent) ?? '', place: 'last' };
    const home = parent;
    return {
      drop: {
        to,
        container,
        line: null,
        absolute: true,
        placements: dragged.map((element) => absolutePlacement(element, home)),
      },
    };
  }
  const slot = bestSlot(parent, dragged, x, y);
  const home = parent;
  return {
    drop: {
      to: slot.to,
      container,
      line: slot.line,
      absolute: false,
      placements: dragged.map((element) => flowPlacement(element, home, slot.order)),
    },
  };
}

/**
 * `uo:placements`: the styles that place rows dropped in the layers panel (CANVAS-EDIT-041) into
 * `parent`. In flex or grid, a floating element becomes an `order: 0` item; in a freeform parent
 * it goes absolute where it shows, or at its `at`; otherwise only a floating element with an
 * `at` changes, placed there. `null` when the content rules (CANVAS-EL-014) keep them out.
 */
export function placementsIn(
  ids: readonly string[],
  parentId: string,
  at: readonly PlacedAt[] = [],
): Placement[] | null {
  const parent = byId(parentId);
  const dragged = outermost(ids.map(byId).filter((el): el is Element => el !== null)).filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  );
  if (!parent) return null;
  if (!allowed(parent, dragged)) return null;
  const display = getComputedStyle(parent).display;
  if (display.includes('flex') || display.includes('grid'))
    return dragged.filter(floating).map((element) => flowPlacement(element, parent, '0'));
  const atOf = (element: Element) => at.find((a) => a.element === idOf(element));
  if (freeform(parent, dragged))
    return dragged.map((element) => absolutePlacement(element, parent, atOf(element)));
  return dragged.flatMap((element) => {
    const where = atOf(element);
    return where && floating(element) ? [absolutePlacement(element, parent, where)] : [];
  });
}

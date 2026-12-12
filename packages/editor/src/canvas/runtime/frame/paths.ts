// Vector paths for the path editor (CANVAS-EDIT-036): the one path of a drawn shape, with the
// matrices that take its points to design pixels and to its svg's box.

import type { PathInfo } from '../protocol.ts';
import { bleed } from './bleed.ts';
import { byId, isGroup, isLocked } from './dom.ts';
import { designRect } from './geometry.ts';

const HIDDEN = 'data-uo-rt-path-hidden';

/** The svg's one direct `path` child (a `defs` beside it is allowed), or null. */
function shapePath(svg: Element): SVGPathElement | null {
  let path: SVGPathElement | null = null;
  for (const child of svg.children) {
    if (child.localName === 'defs') continue;
    if (!(child instanceof SVGPathElement) || path) return null;
    path = child;
  }
  return path;
}

function values(m: DOMMatrix): number[] {
  return [m.a, m.b, m.c, m.d, m.e, m.f];
}

/** `uo:path`: the editable path of a drawing; `editing` hides or shows the original. */
export function pathInfo(m: { element: string; editing?: boolean }): PathInfo | null {
  const svg = byId(m.element);
  if (!(svg instanceof SVGSVGElement) || svg.getAttribute('data-uo-drawing') !== 'path')
    return null;
  if (svg.parentElement?.closest('svg') || isLocked(svg)) return null;
  const path = shapePath(svg);
  if (!path) return null;
  const screen = path.getScreenCTM();
  const layout = path.getCTM();
  if (!screen || !layout || Math.abs(screen.a * screen.d - screen.b * screen.c) < 1e-9) return null;
  if (m.editing === true) svg.setAttribute(HIDDEN, '');
  else if (m.editing === false) svg.removeAttribute(HIDDEN);
  const css = getComputedStyle(path);
  const shown = DOMMatrix.fromMatrix(screen);
  shown.e -= bleed;
  shown.f -= bleed;
  const group = svg.parentElement && isGroup(svg.parentElement) ? svg.parentElement : null;
  return {
    d: path.getAttribute('d') ?? '',
    screenMatrix: values(shown),
    layoutMatrix: values(DOMMatrix.fromMatrix(layout)),
    paint: {
      stroke: css.stroke,
      strokeWidth: Number.parseFloat(css.strokeWidth) || 0,
      fill: css.fill,
      scalingStroke: css.getPropertyValue('vector-effect') !== 'non-scaling-stroke',
    },
    groupBox: group ? designRect(group) : null,
  };
}

// What the drawing tools make (CANVAS-STAGE-008, -009, CANVAS-EDIT-025): the markup of a
// shape, text or path, the shell of a standalone frame, and a path's `d`. Pure. (doop:
// src/lib/drawing.ts, src/lib/svgPath.ts.)
import type { Box, Point } from './camera.ts';

export type DrawKind = 'rectangle' | 'ellipse' | 'text' | 'path';

export const DRAW_NAMES: Record<DrawKind, string> = {
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  text: 'Text',
  path: 'Vector',
};

/** A click without a drag places these sizes (CANVAS-STAGE-008). */
export const DEFAULT_SIZE = {
  frame: { width: 640, height: 480 },
  rectangle: { width: 120, height: 120 },
  ellipse: { width: 120, height: 120 },
  text: { width: 240, height: 40 },
} as const;

/** The Frame tool's source (CANVAS-STAGE-008). */
export const FRAME_SOURCE =
  '<!doctype html>\n<html><head></head><body style="margin: 0; background: #ffffff;"></body></html>';

/** A standalone frame's shell around its element (CANVAS-STAGE-008). */
export function shellHtml(inner: string): string {
  return `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent}</style></head><body>${inner}</body></html>`;
}

export const LIGHT_INK = '#202124';
export const DARK_INK = '#f2f2f2';

function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
function escapeAttr(text: string): string {
  return escapeText(text).replaceAll('"', '&quot;');
}

export type DrawOptions = {
  /** The ink on a dark page. */
  dark?: boolean;
  /** `inset: 0` in place of the box (a standalone frame's element). */
  inset?: boolean;
  /** A text's content. */
  text?: string;
  /** A path's `d` and viewBox size. */
  path?: { d: string; width: number; height: number };
  /** A text placed by a click: no width or height, so the box hugs its text. */
  hug?: boolean;
};

/** CANVAS-EDIT-025's markup for one drawing, placed at `box` (whole px) or at `inset: 0`. */
export function drawingMarkup(kind: DrawKind, box: Box, options: DrawOptions = {}): string {
  const ink = options.dark ? DARK_INK : LIGHT_INK;
  const place = options.inset
    ? 'position: absolute; inset: 0; margin: 0;'
    : options.hug && kind === 'text'
      ? `position: absolute; left: ${Math.round(box.x)}px; top: ${Math.round(box.y)}px; margin: 0;`
      : `position: absolute; left: ${Math.round(box.x)}px; top: ${Math.round(box.y)}px; width: ${Math.round(box.width)}px; height: ${Math.round(box.height)}px; margin: 0;`;
  const attrs = `data-uo-drawing="${kind}" data-uo-name="${escapeAttr(DRAW_NAMES[kind])}"`;
  switch (kind) {
    case 'rectangle':
      return `<div ${attrs} style="${place} box-sizing: border-box; background-color: #d9d9d9;"></div>`;
    case 'ellipse':
      return `<div ${attrs} style="${place} box-sizing: border-box; background-color: #d9d9d9; border-radius: 50%;"></div>`;
    case 'text':
      return `<p ${attrs} style="${place} font: 24px/1.4 Arial, sans-serif; color: ${ink}; white-space: pre-wrap; overflow-wrap: anywhere;">${escapeText(options.text ?? '')}</p>`;
    case 'path': {
      const p = options.path ?? { d: '', width: box.width, height: box.height };
      return `<svg ${attrs} viewBox="0 0 ${p.width} ${p.height}" preserveAspectRatio="none" style="${place}"><path d="${escapeAttr(p.d)}" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
  }
}

/** A drawn box: from the press to the pointer, Shift square, whole px. */
export function drawnBox(from: Point, to: Point, square: boolean): Box {
  let dx = to.x - from.x,
    dy = to.y - from.y;
  if (square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * side;
    dy = Math.sign(dy || 1) * side;
  }
  const x0 = Math.round(Math.min(from.x, from.x + dx)),
    y0 = Math.round(Math.min(from.y, from.y + dy));
  const x1 = Math.round(Math.max(from.x, from.x + dx)),
    y1 = Math.round(Math.max(from.y, from.y + dy));
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}

/** A design box mapped into a frame's own px through its rotation about its centre. */
export function intoFrame(box: Box, frame: Box & { rotation: number }): Box {
  if (!frame.rotation) return { ...box, x: box.x - frame.x, y: box.y - frame.y };
  const r = (-frame.rotation * Math.PI) / 180;
  const cx = frame.x + frame.width / 2,
    cy = frame.y + frame.height / 2;
  const bx = box.x + box.width / 2 - cx,
    by = box.y + box.height / 2 - cy;
  const lx = bx * Math.cos(r) - by * Math.sin(r) + frame.width / 2;
  const ly = bx * Math.sin(r) + by * Math.cos(r) + frame.height / 2;
  return {
    x: Math.round(lx - box.width / 2),
    y: Math.round(ly - box.height / 2),
    width: box.width,
    height: box.height,
  };
}

// The pen (CANVAS-STAGE-009).

/** An anchor and its handles (absolute design points); handles default to the anchor. */
export type Anchor = { at: Point; in?: Point | undefined; out?: Point | undefined };

const num = (n: number) => {
  const r = Math.round(n * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
};

/** The path's box (anchors and handles), padded by 2 px and grown to whole px. */
export function pathBox(anchors: readonly Anchor[]): Box {
  const points = anchors.flatMap((a) => [a.at, ...(a.in ? [a.in] : []), ...(a.out ? [a.out] : [])]);
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const x = Math.floor(Math.min(...xs) - 2),
    y = Math.floor(Math.min(...ys) - 2);
  return {
    x,
    y,
    width: Math.ceil(Math.max(...xs) + 2) - x,
    height: Math.ceil(Math.max(...ys) + 2) - y,
  };
}

/** `d` in absolute M, L and C relative to `origin`, ending in Z when closed. */
export function pathD(anchors: readonly Anchor[], closed: boolean, origin: Point): string {
  const p = (q: Point) => `${num(q.x - origin.x)} ${num(q.y - origin.y)}`;
  const parts: string[] = [];
  const segment = (a: Anchor, b: Anchor) => {
    const c1 = a.out,
      c2 = b.in;
    if (!c1 && !c2) parts.push(`L ${p(b.at)}`);
    else parts.push(`C ${p(c1 ?? a.at)} ${p(c2 ?? b.at)} ${p(b.at)}`);
  };
  let previous: Anchor | undefined;
  for (const a of anchors) {
    if (previous) segment(previous, a);
    else parts.push(`M ${p(a.at)}`);
    previous = a;
  }
  const [first] = anchors;
  if (closed && first && previous && previous !== first) {
    if (previous.out || first.in) segment(previous, first);
    parts.push('Z');
  }
  return parts.join(' ');
}

/** A point kept at a multiple of 45° from `from` (Shift). */
export function at45(from: Point, to: Point): Point {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
}

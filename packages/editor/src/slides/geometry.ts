// An object's box on the slide and the gestures' arithmetic (SLIDES-EDIT-003, -004, -005): in
// slide px, the box turned by its rotation about its centre.
import type { ObjectView } from '@usual-office/core/slides';

import type { Matrix } from './paint.ts';

export type Box = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
};

export type Point = { x: number; y: number };

export const boxOf = (o: ObjectView): Box => ({
  x: o.x,
  y: o.y,
  width: o.width,
  height: o.height,
  rotation: o.rotation,
  flipH: o.flipH,
  flipV: o.flipV,
});

const rad = (deg: number) => (deg * Math.PI) / 180;

export const centre = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** A slide point in the box's own frame, from its centre, unturned. */
export function toLocal(b: Box, p: Point): Point {
  const c = centre(b);
  const a = rad(-b.rotation);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

/** A point of the box's own frame (from its centre) on the slide. */
export function toSlide(b: Box, p: Point): Point {
  const c = centre(b);
  const a = rad(b.rotation);
  return {
    x: c.x + p.x * Math.cos(a) - p.y * Math.sin(a),
    y: c.y + p.x * Math.sin(a) + p.y * Math.cos(a),
  };
}

/** Whether a slide point is on the box, with a margin for thin lines. */
export function hits(b: Box, p: Point, margin = 4): boolean {
  const l = toLocal(b, p);
  return (
    Math.abs(l.x) <= Math.max(b.width / 2, margin) &&
    Math.abs(l.y) <= Math.max(b.height / 2, margin)
  );
}

/** The box's corners on the slide. */
export function corners(b: Box): Point[] {
  const w = b.width / 2;
  const h = b.height / 2;
  return [
    { x: -w, y: -h },
    { x: w, y: -h },
    { x: w, y: h },
    { x: -w, y: h },
  ].map((p) => toSlide(b, p));
}

/** The upright rectangle around the turned box. */
export function bounds(b: Box): { x: number; y: number; width: number; height: number } {
  const pts = corners(b);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The eight resize handles, as directions from the centre: -1, 0 or 1 on each axis. */
export const HANDLES: readonly (readonly [number, number])[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];

/** A line's or connector's ends on the slide: its start, then its end. */
export function lineEnds(b: Box): [Point, Point] {
  const w = b.width / 2;
  const h = b.height / 2;
  const start = { x: b.flipH ? w : -w, y: b.flipV ? h : -h };
  return [toSlide(b, start), toSlide(b, { x: -start.x, y: -start.y })];
}

/** The box a line takes between two ends. */
export function lineBox(start: Point, end: Point): Box {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
    rotation: 0,
    flipH: end.x < start.x,
    flipV: end.y < start.y,
  };
}

export const isLine = (o: ObjectView) =>
  o.kind === 'connector' || o.geometry === 'line' || o.geometry === 'straightConnector1';

/**
 * The box after dragging the resize handle `[hx, hy]` to `p` (slide px): the opposite side
 * stays, or the centre with `fromCentre`; `aspect` keeps the width to height.
 */
export function resized(
  b: Box,
  [hx, hy]: readonly [number, number],
  p: Point,
  { aspect, fromCentre }: { aspect: boolean; fromCentre: boolean },
): Box {
  const l = toLocal(b, p);
  let left = -b.width / 2;
  let right = b.width / 2;
  let top = -b.height / 2;
  let bottom = b.height / 2;
  if (hx === 1) right = Math.max(l.x, left + 1);
  if (hx === -1) left = Math.min(l.x, right - 1);
  if (hy === 1) bottom = Math.max(l.y, top + 1);
  if (hy === -1) top = Math.min(l.y, bottom - 1);
  if (fromCentre) {
    if (hx === 1) left = -right;
    if (hx === -1) right = -left;
    if (hy === 1) top = -bottom;
    if (hy === -1) bottom = -top;
  }
  let width = right - left;
  let height = bottom - top;
  if (aspect && b.width > 0 && b.height > 0) {
    const scale =
      hx === 0
        ? height / b.height
        : hy === 0
          ? width / b.width
          : Math.max(width / b.width, height / b.height);
    width = b.width * scale;
    height = b.height * scale;
    if (fromCentre || hx === 0) [left, right] = [-width / 2, width / 2];
    else if (hx === 1) right = left + width;
    else left = right - width;
    if (fromCentre || hy === 0) [top, bottom] = [-height / 2, height / 2];
    else if (hy === 1) bottom = top + height;
    else top = bottom - height;
  }
  const c = toSlide(b, { x: (left + right) / 2, y: (top + bottom) / 2 });
  return { ...b, x: c.x - width / 2, y: c.y - height / 2, width, height };
}

/** The rotation that turns the box's rotate handle towards `p`; `snap` to 15°. */
export function rotation(b: Box, p: Point, snap: boolean): number {
  const c = centre(b);
  let deg = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90;
  if (snap) deg = Math.round(deg / 15) * 15;
  return ((deg % 360) + 360) % 360;
}

/** The matrix that takes what is drawn in box `a` to box `b`, for drawing a gesture. */
export function boxMatrix(a: Box, b: Box): Matrix {
  const ca = centre(a);
  const cb = centre(b);
  const sx = a.width > 0 ? b.width / a.width : 1;
  const sy = a.height > 0 ? b.height / a.height : 1;
  const ra = rad(-a.rotation);
  const rb = rad(b.rotation);
  // T(cb) · R(b) · S · R(-a) · T(-ca)
  const m1: Matrix = [Math.cos(ra), Math.sin(ra), -Math.sin(ra), Math.cos(ra), 0, 0];
  const s: Matrix = [sx, 0, 0, sy, 0, 0];
  const m2: Matrix = [Math.cos(rb), Math.sin(rb), -Math.sin(rb), Math.cos(rb), cb.x, cb.y];
  return mul(m2, mul(s, mul(m1, [1, 0, 0, 1, -ca.x, -ca.y])));
}

function mul(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** An adjust handle's own-px point (from the box's top left, unflipped) on the slide. */
export function ownToSlide(b: Box, p: Point): Point {
  const x = b.flipH ? b.width - p.x : p.x;
  const y = b.flipV ? b.height - p.y : p.y;
  return toSlide(b, { x: x - b.width / 2, y: y - b.height / 2 });
}

/** A slide point in the box's own px, for `adjustAt`. */
export function slideToOwn(b: Box, p: Point): Point {
  const l = toLocal(b, p);
  const x = l.x + b.width / 2;
  const y = l.y + b.height / 2;
  return { x: b.flipH ? b.width - x : x, y: b.flipV ? b.height - y : y };
}

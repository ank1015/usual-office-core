// The camera's maths (CANVAS-STAGE-003…005): zoom about a point, fitting a box, the zoom text.
// (doop: src/lib/viewFit.ts, src/lib/wheelScroll.ts.)
import type { Camera } from '../session.ts';

export const MIN_ZOOM = 0.08;
export const MAX_ZOOM = 16;
/** Zoom In and Zoom Out's step. */
export const ZOOM_STEP = 1.25;
/** Fitting leaves this many screen px on every side. */
export const FIT_MARGIN = 80;
/** A frame's box for fitting includes its name label's strip above it, in design px. */
export const LABEL_STRIP = 30;

export type Box = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Screen point (relative to the stage's origin) of a design point. */
export function toScreen(camera: Camera, p: Point): Point {
  return { x: camera.x + p.x * camera.zoom, y: camera.y + p.y * camera.zoom };
}

/** Design point at a screen point (relative to the stage's origin). */
export function toDesign(camera: Camera, p: Point): Point {
  return { x: (p.x - camera.x) / camera.zoom, y: (p.y - camera.y) / camera.zoom };
}

/** The camera zoomed to `zoom` (clamped) with the design point under `about` staying put. */
export function zoomAbout(camera: Camera, zoom: number, about: Point): Camera {
  const z = clampZoom(zoom);
  const design = toDesign(camera, about);
  return { zoom: z, x: about.x - design.x * z, y: about.y - design.y * z };
}

/**
 * Two fingers' camera (CANVAS-STAGE-005): the design point under their first midpoint stays
 * under their midpoint now, and the zoom follows their spread.
 */
export function pinchCamera(
  camera: Camera,
  from: readonly [Point, Point],
  to: readonly [Point, Point],
): Camera {
  const spread = (p: readonly [Point, Point]) => Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
  const mid = (p: readonly [Point, Point]) => ({
    x: (p[0].x + p[1].x) / 2,
    y: (p[0].y + p[1].y) / 2,
  });
  const before = spread(from);
  const zoom = clampZoom(before > 0 ? (camera.zoom * spread(to)) / before : camera.zoom);
  const design = toDesign(camera, mid(from));
  const now = mid(to);
  return { zoom, x: now.x - design.x * zoom, y: now.y - design.y * zoom };
}

/** A wheel's zoom factor (CANVAS-STAGE-005): each event's delta clamped to ±40. */
export function wheelFactor(delta: number): number {
  return Math.exp(-Math.max(-40, Math.min(40, delta)) * 0.01);
}

/** The smallest box holding every box, or `undefined` for none. */
export function unionBox(boxes: readonly Box[]): Box | undefined {
  if (boxes.length === 0) return undefined;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const b of boxes) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The axis-aligned box of a box turned by `rotation` degrees about its centre. */
export function turnedBox(box: Box, rotation: number): Box {
  if (!rotation) return box;
  const r = (rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(r)),
    s = Math.abs(Math.sin(r));
  const width = box.width * c + box.height * s;
  const height = box.width * s + box.height * c;
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

/** A frame's box for fitting: its turned box with the label strip above it. */
export function fitBoxOf(frame: Box & { rotation?: number }, label = true): Box {
  const b = turnedBox(frame, frame.rotation ?? 0);
  return label ? { ...b, y: b.y - LABEL_STRIP, height: b.height + LABEL_STRIP } : b;
}

/**
 * The camera that fits `box` into `area` (stage coordinates), centred, with `margin` screen px
 * on every side, at most `max` zoom.
 */
export function fit(box: Box, area: Box, max: number, margin = FIT_MARGIN): Camera {
  const w = Math.max(1, area.width - 2 * margin);
  const h = Math.max(1, area.height - 2 * margin);
  const zoom = clampZoom(
    Math.min(max, w / Math.max(box.width, 1e-6), h / Math.max(box.height, 1e-6)),
  );
  return {
    zoom,
    x: area.x + (area.width - box.width * zoom) / 2 - box.x * zoom,
    y: area.y + (area.height - box.height * zoom) / 2 - box.y * zoom,
  };
}

/** An empty page: the design origin 80 px from the area's top-left at zoom 1. */
export function emptyCamera(area: Box): Camera {
  return { zoom: 1, x: area.x + FIT_MARGIN, y: area.y + FIT_MARGIN };
}

/**
 * Entering a page (CANVAS-STAGE-004): its frames fitted at most at zoom 1; a column more than
 * twice the stage's height is fitted by width, showing its top.
 */
export function enterCamera(box: Box | undefined, area: Box): Camera {
  if (!box) return emptyCamera(area);
  // spec: "the fitted height" is the frames' height when their width is fitted (doop's
  // fitColumnStart); a fit of the whole box is never taller than the stage.
  const zoom = clampZoom(Math.min(1, (area.width - 2 * FIT_MARGIN) / Math.max(box.width, 1e-6)));
  if (box.height * zoom <= 2 * area.height) return fit(box, area, 1);
  return {
    zoom,
    x: area.x + (area.width - box.width * zoom) / 2 - box.x * zoom,
    y: area.y + FIT_MARGIN - box.y * zoom,
  };
}

/** Centres a box in the area without changing the zoom (End and Home, CANVAS-STAGE-012). */
export function centre(camera: Camera, box: Box, area: Box): Camera {
  return {
    zoom: camera.zoom,
    x: area.x + area.width / 2 - (box.x + box.width / 2) * camera.zoom,
    y: area.y + area.height / 2 - (box.y + box.height / 2) * camera.zoom,
  };
}

/**
 * The zoom typed in the status bar (CANVAS-STAGE-003): "150", "150%" or "33.3 %" as a zoom
 * within the limits; `undefined` for anything else.
 */
export function parseZoom(text: string): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*%?\s*$/.exec(text);
  if (!match?.[1]) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return clampZoom(value / 100);
}

/** The percentage shown: whole percents. */
export function zoomText(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

/** Cubic ease in and out (fly-to, CANVAS-STAGE-004). */
export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** The camera between two, `t` from 0 to 1, zooming geometrically. */
export function between(a: Camera, b: Camera, t: number): Camera {
  const zoom = a.zoom * (b.zoom / a.zoom) ** t;
  // The screen point of the target's design centre moves linearly; derive x and y from the
  // interpolated design point at the stage centre.
  const lerp = (p: number, q: number) => p + (q - p) * t;
  // Design point at screen origin for each camera.
  const ax = -a.x / a.zoom,
    ay = -a.y / a.zoom,
    bx = -b.x / b.zoom,
    by = -b.y / b.zoom;
  return { zoom, x: -lerp(ax, bx) * zoom, y: -lerp(ay, by) * zoom };
}

// Crop maths (CANVAS-EDIT-034), shared by the frame runtime and the crop editor: where a picture
// sits in its box, how a pan or zoom moves it, and the styles that store a crop.

import type { Rect, Size } from './protocol.ts';

/** A position component: a percentage of the free space, or pixels. */
export type Offset = { pct: number } | { px: number };

/** An `inset()` in percentages of the natural picture: top, right, bottom, left. */
export type Inset = [number, number, number, number];

/** The most the zoom slider goes to, over cover scale. */
export const MAX_ZOOM = 20;
/** The smallest crop box, in screen pixels. */
export const MIN_CROP_BOX = 16;
/** How near the picture's centre snaps to the box's centre, in screen pixels. */
export const CENTRE_SNAP = 6;
/** Below this, a difference in layout pixels does not count. */
const EPSILON = 0.5;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Reads one component of `object-position` or `background-position` as computed. */
export function parseOffset(value: string): Offset {
  const v = value.trim();
  if (v === 'left' || v === 'top') return { pct: 0 };
  if (v === 'center') return { pct: 50 };
  if (v === 'right' || v === 'bottom') return { pct: 100 };
  if (v.endsWith('%')) return { pct: Number.parseFloat(v) || 0 };
  return { px: Number.parseFloat(v) || 0 };
}

/** The two components of a computed position (`50% 50%`, `10px 0%`). */
export function parsePosition(value: string): [Offset, Offset] {
  const parts = value.trim().split(/\s+/);
  return [parseOffset(parts[0] ?? '50%'), parseOffset(parts[1] ?? parts[0] ?? '50%')];
}

/** `inset(t r b l)` of `object-view-box`, in percentages; null for `none` or another shape. */
export function parseInset(value: string): Inset | null {
  const m = /^inset\(([^)]*)\)$/.exec(value.trim());
  if (!m) return null;
  const parts = (m[1] ?? '')
    .trim()
    .split(/\s+/)
    .map((p) => (p.endsWith('%') ? Number.parseFloat(p) : Number.NaN));
  if (parts.length === 0 || parts.some((p) => !Number.isFinite(p))) return null;
  const [t = 0, r = t, b = t, l = r] = parts;
  return [t, r, b, l];
}

function place(free: number, offset: Offset): number {
  const at = 'pct' in offset ? (free * offset.pct) / 100 : offset.px;
  return at === 0 ? 0 : at;
}

/** The scale `object-fit` draws a picture of `natural` size at in `box`. */
export function fitScale(fit: string, box: Size, natural: Size): { x: number; y: number } {
  const contain = Math.min(box.width / natural.width, box.height / natural.height);
  const cover = Math.max(box.width / natural.width, box.height / natural.height);
  switch (fit) {
    case 'fill':
      return { x: box.width / natural.width, y: box.height / natural.height };
    case 'contain':
      return { x: contain, y: contain };
    case 'cover':
      return { x: cover, y: cover };
    case 'none':
      return { x: 1, y: 1 };
    case 'scale-down':
      return { x: Math.min(1, contain), y: Math.min(1, contain) };
    default:
      return { x: box.width / natural.width, y: box.height / natural.height };
  }
}

/** Where an `img` draws its whole picture in its content box, view box included. */
export function imgPicture(
  box: Size,
  natural: Size,
  fit: string,
  position: [Offset, Offset],
  viewBox: Inset | null,
): Rect {
  const [t, r, b, l] = viewBox ?? [0, 0, 0, 0];
  const region = {
    width: natural.width * Math.max(0.0001, 1 - (l + r) / 100),
    height: natural.height * Math.max(0.0001, 1 - (t + b) / 100),
  };
  const s = fitScale(fit, box, region);
  const width = region.width * s.x;
  const height = region.height * s.y;
  const x = place(box.width - width, position[0]);
  const y = place(box.height - height, position[1]);
  return {
    x: x - (natural.width * s.x * l) / 100,
    y: y - (natural.height * s.y * t) / 100,
    width: natural.width * s.x,
    height: natural.height * s.y,
  };
}

/** A `background-size` component in pixels, or null for `auto`. */
function sizeLength(part: string, total: number): number | null {
  if (part === 'auto') return null;
  return part.endsWith('%') ? (total * Number.parseFloat(part)) / 100 : Number.parseFloat(part);
}

/** Where a background draws its picture in its box, for a computed `background-size`. */
export function backgroundPicture(
  box: Size,
  natural: Size,
  size: string,
  position: [Offset, Offset],
): Rect {
  let width = natural.width;
  let height = natural.height;
  const v = size.trim();
  if (v === 'cover' || v === 'contain') {
    const s = fitScale(v, box, natural);
    width = natural.width * s.x;
    height = natural.height * s.y;
  } else {
    const [w = 'auto', h = 'auto'] = v.split(/\s+/);
    const lw = sizeLength(w, box.width);
    const lh = sizeLength(h, box.height);
    if (lw !== null && lh !== null) {
      width = lw;
      height = lh;
    } else if (lw !== null) {
      width = lw;
      height = (lw * natural.height) / natural.width;
    } else if (lh !== null) {
      height = lh;
      width = (lh * natural.width) / natural.height;
    }
  }
  return {
    x: place(box.width - width, position[0]),
    y: place(box.height - height, position[1]),
    width,
    height,
  };
}

/** The picture at cover scale, centred. */
export function coverPicture(box: Size, natural: Size): Rect {
  const s = fitScale('cover', box, natural).x;
  const width = natural.width * s;
  const height = natural.height * s;
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height };
}

/** Keeps a picture covering the box: at least cover size, and no gap at any edge. */
export function clampPicture(picture: Rect, box: Size, natural: Size): Rect {
  const cover = coverPicture(box, natural);
  const k = Math.max(1, cover.width / picture.width, cover.height / picture.height);
  const width = picture.width * k;
  const height = picture.height * k;
  // Scaled about its centre when it had to grow.
  const cx = picture.x + picture.width / 2;
  const cy = picture.y + picture.height / 2;
  const x = Math.min(0, Math.max(box.width - width, cx - width / 2));
  const y = Math.min(0, Math.max(box.height - height, cy - height / 2));
  return { x, y, width, height };
}

/**
 * A pan by `(dx, dy)` layout pixels: the picture's centre snaps to the box's centre within
 * `snap` layout pixels (0 frees it), and the picture keeps covering the box.
 */
export function panPicture(
  picture: Rect,
  dx: number,
  dy: number,
  box: Size,
  natural: Size,
  snap: number,
): Rect {
  let x = picture.x + dx;
  let y = picture.y + dy;
  if (snap > 0) {
    if (Math.abs(x + picture.width / 2 - box.width / 2) <= snap)
      x = box.width / 2 - picture.width / 2;
    if (Math.abs(y + picture.height / 2 - box.height / 2) <= snap)
      y = box.height / 2 - picture.height / 2;
  }
  return clampPicture({ ...picture, x, y }, box, natural);
}

/** The zoom over cover scale (1 to 20). */
export function zoomOf(picture: Rect, box: Size, natural: Size): number {
  return picture.width / coverPicture(box, natural).width;
}

/** A zoom about a point of the box (layout pixels), clamped to 1–20× cover. */
export function zoomPicture(
  picture: Rect,
  zoom: number,
  box: Size,
  natural: Size,
  about: { x: number; y: number } = { x: box.width / 2, y: box.height / 2 },
): Rect {
  const cover = coverPicture(box, natural);
  const z = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const width = cover.width * z;
  const height = cover.height * z;
  const k = width / picture.width;
  const x = about.x - (about.x - picture.x) * k;
  const y = about.y - (about.y - picture.y) * k;
  return clampPicture({ x, y, width, height }, box, natural);
}

/** The slider's 0–1 position for a zoom: logarithmic, 1× at 0 and 20× at 1. */
export function sliderOf(zoom: number): number {
  return Math.log(Math.min(MAX_ZOOM, Math.max(1, zoom))) / Math.log(MAX_ZOOM);
}

export function zoomOfSlider(t: number): number {
  return Math.exp(Math.min(1, Math.max(0, t)) * Math.log(MAX_ZOOM));
}

/** A position percentage for a picture edge at `at` with `free` space, snapped within 0.5 px. */
function percent(at: number, free: number): number {
  if (Math.abs(free) < EPSILON) return 50;
  if (Math.abs(at) < EPSILON) return 0;
  if (Math.abs(at - free) < EPSILON) return 100;
  return round2((at / free) * 100);
}

function clampPct(value: number): number {
  return round2(Math.min(99, Math.max(0, value)));
}

/** The styles that store a crop (CANVAS-EDIT-034), for an `img` or a background. */
export function cropStyles(
  kind: 'img' | 'background',
  box: Size,
  natural: Size,
  picture: Rect,
): Record<string, string> {
  const fitted = clampPicture(picture, box, natural);
  const cover = coverPicture(box, natural);
  const atCover =
    Math.abs(fitted.width - cover.width) < EPSILON &&
    Math.abs(fitted.height - cover.height) < EPSILON;
  const px = percent(fitted.x, box.width - fitted.width);
  const py = percent(fitted.y, box.height - fitted.height);
  if (kind === 'background') {
    return {
      'background-size': atCover ? 'cover' : `${round2((fitted.width / box.width) * 100)}% auto`,
      'background-position': `${px}% ${py}%`,
      'background-repeat': 'no-repeat',
    };
  }
  if (atCover) {
    return { 'object-fit': 'cover', 'object-position': `${px}% ${py}%`, 'object-view-box': 'none' };
  }
  const l = clampPct((-fitted.x / fitted.width) * 100);
  const t = clampPct((-fitted.y / fitted.height) * 100);
  const r = clampPct(((fitted.x + fitted.width - box.width) / fitted.width) * 100);
  const b = clampPct(((fitted.y + fitted.height - box.height) / fitted.height) * 100);
  // spec: "<focal>%" is read as the visible region's centre in percentages of the picture, so a
  // later resize keeps the same point in the middle.
  const fx = round2(((box.width / 2 - fitted.x) / fitted.width) * 100);
  const fy = round2(((box.height / 2 - fitted.y) / fitted.height) * 100);
  return {
    'object-fit': 'cover',
    'object-position': `${fx}% ${fy}%`,
    'object-view-box': `inset(${t}% ${r}% ${b}% ${l}%)`,
  };
}

// Frames' boxes on the page: hit testing, snapping, resizing and rotating (CANVAS-STAGE-010,
// -015, -016, -018). Pure: design px in, design px out. (doop: src/lib/snap.ts,
// src/lib/frameResize.ts, src/lib/frameRotate.ts.)
import { turnedBox, type Box, type Point } from './camera.ts';

export type FrameBox = Box & { id: string; rotation: number };

/** Whether a design point is on a frame, turned about its centre. */
export function onFrame(frame: Box & { rotation?: number }, p: Point): boolean {
  const cx = frame.x + frame.width / 2,
    cy = frame.y + frame.height / 2;
  const r = (-(frame.rotation ?? 0) * Math.PI) / 180;
  const dx = p.x - cx,
    dy = p.y - cy;
  const lx = dx * Math.cos(r) - dy * Math.sin(r);
  const ly = dx * Math.sin(r) + dy * Math.cos(r);
  return Math.abs(lx) <= frame.width / 2 && Math.abs(ly) <= frame.height / 2;
}

/** Whether two boxes meet (touching counts). */
export function meets(a: Box, b: Box): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}

/** A box from two corners. */
export function boxOf(a: Point, b: Point): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

/** An angle in (−180, 180]. */
export function normalAngle(degrees: number): number {
  let a = degrees % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return Object.is(a, -0) ? 0 : a;
}

// Snapping (CANVAS-STAGE-018).

/** A line a moving box snapped to, for drawing: on `axis` at `at`, from `from` to `to`. */
export type SnapLine = { axis: 'x' | 'y'; at: number; from: number; to: number };

export type SnapTargets = {
  boxes: readonly Box[];
  /** Vertical ruler guides' x and horizontal ones' y. */
  vertical: readonly number[];
  horizontal: readonly number[];
};

type Candidate = { offset: number; at: number; target: Box | undefined };

function lines(box: Box, axis: 'x' | 'y'): number[] {
  return axis === 'x'
    ? [box.x, box.x + box.width / 2, box.x + box.width]
    : [box.y, box.y + box.height / 2, box.y + box.height];
}

/**
 * The nearest snap on one axis for the given moving lines, within `threshold` design px:
 * `offset` to add, the line, and the box it belongs to (none for a guide).
 */
export function nearestSnap(
  moving: readonly number[],
  targets: SnapTargets,
  axis: 'x' | 'y',
  threshold: number,
): Candidate | undefined {
  let best: Candidate | undefined;
  const consider = (line: number, at: number, target: Box | undefined) => {
    const offset = at - line;
    if (Math.abs(offset) > threshold) return;
    if (!best || Math.abs(offset) < Math.abs(best.offset)) best = { offset, at, target };
  };
  for (const line of moving) {
    for (const box of targets.boxes) for (const at of lines(box, axis)) consider(line, at, box);
    for (const at of axis === 'x' ? targets.vertical : targets.horizontal)
      consider(line, at, undefined);
  }
  return best;
}

/** The line drawn for a snap: from the moving box to the far side of the box it snapped to. */
function snapLine(axis: 'x' | 'y', at: number, moving: Box, target: Box | undefined): SnapLine {
  const [a0, a1] =
    axis === 'x' ? [moving.y, moving.y + moving.height] : [moving.x, moving.x + moving.width];
  if (!target) return { axis, at, from: a0, to: a1 };
  const [b0, b1] =
    axis === 'x' ? [target.y, target.y + target.height] : [target.x, target.x + target.width];
  return { axis, at, from: Math.min(a0, b0), to: Math.max(a1, b1) };
}

/** A moved box snapped: its offset and the lines to draw. */
export function snapMove(
  box: Box,
  targets: SnapTargets,
  threshold: number,
): { dx: number; dy: number; lines: SnapLine[] } {
  const sx = nearestSnap(lines(box, 'x'), targets, 'x', threshold);
  const sy = nearestSnap(lines(box, 'y'), targets, 'y', threshold);
  const dx = sx?.offset ?? 0,
    dy = sy?.offset ?? 0;
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  const drawn: SnapLine[] = [];
  if (sx) drawn.push(snapLine('x', sx.at, moved, sx.target));
  if (sy) drawn.push(snapLine('y', sy.at, moved, sy.target));
  return { dx, dy, lines: drawn };
}

// Resizing (CANVAS-STAGE-015).

/** A grip: which edges it moves, −1 (left or top), 0 or 1 (right or bottom). */
export type Grip = { h: -1 | 0 | 1; v: -1 | 0 | 1 };

export const GRIPS: readonly (Grip & { name: string })[] = [
  { name: 'nw', h: -1, v: -1 },
  { name: 'n', h: 0, v: -1 },
  { name: 'ne', h: 1, v: -1 },
  { name: 'e', h: 1, v: 0 },
  { name: 'se', h: 1, v: 1 },
  { name: 's', h: 0, v: 1 },
  { name: 'sw', h: -1, v: 1 },
  { name: 'w', h: -1, v: 0 },
];

export type ResizeOptions = {
  /** Keeps the ratio. */
  shift?: boolean;
  /** About the centre. */
  alt?: boolean;
  /** Snap targets, unless dropped. */
  snap?: { targets: SnapTargets; threshold: number } | undefined;
};

/**
 * The box after dragging a grip of an unturned box by (dx, dy) design px: whole px, sizes at
 * least 1; and the snap lines drawn.
 */
export function resizeBox(
  start: Box,
  grip: Grip,
  dx: number,
  dy: number,
  options: ResizeOptions = {},
): { box: Box; lines: SnapLine[] } {
  const k = options.alt ? 2 : 1;
  let left = start.x,
    right = start.x + start.width,
    top = start.y,
    bottom = start.y + start.height;
  if (grip.h === -1) left += dx;
  if (grip.h === 1) right += dx;
  if (grip.v === -1) top += dy;
  if (grip.v === 1) bottom += dy;
  const drawn: SnapLine[] = [];
  // The dragged edges snap; a snap that would make the size less than 1 is not taken.
  let snappedX = false,
    snappedY = false;
  if (options.snap) {
    const { targets, threshold } = options.snap;
    if (grip.h !== 0) {
      const edge = grip.h === -1 ? left : right;
      const s = nearestSnap([edge], targets, 'x', threshold);
      if (s) {
        const next = edge + s.offset;
        const size = grip.h === -1 ? right - next : next - left;
        if (size >= 1) {
          if (grip.h === -1) left = next;
          else right = next;
          snappedX = true;
          drawn.push({ axis: 'x', at: s.at, from: top, to: bottom });
        }
      }
    }
    if (grip.v !== 0) {
      const edge = grip.v === -1 ? top : bottom;
      const s = nearestSnap([edge], targets, 'y', threshold);
      if (s) {
        const next = edge + s.offset;
        const size = grip.v === -1 ? bottom - next : next - top;
        if (size >= 1) {
          if (grip.v === -1) top = next;
          else bottom = next;
          snappedY = true;
          drawn.push({ axis: 'y', at: s.at, from: left, to: right });
        }
      }
    }
  }
  // Sizes from the moved edges (about the centre: both sides move).
  let width =
    grip.h === 0
      ? start.width
      : start.width + (grip.h === -1 ? start.x - left : right - (start.x + start.width)) * k;
  let height =
    grip.v === 0
      ? start.height
      : start.height + (grip.v === -1 ? start.y - top : bottom - (start.y + start.height)) * k;
  if (options.shift && start.width > 0 && start.height > 0) {
    const ratio = start.width / start.height;
    // The snapped axis leads; else the one dragged further, relatively.
    const leadX =
      grip.v === 0 ||
      (grip.h !== 0 &&
        (snappedX ||
          (!snappedY && Math.abs(width / start.width - 1) >= Math.abs(height / start.height - 1))));
    if (leadX) height = width / ratio;
    else width = height * ratio;
  }
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  const cx = start.x + start.width / 2,
    cy = start.y + start.height / 2;
  let x: number, y: number;
  if (options.alt) x = cx - width / 2;
  else if (grip.h === -1) x = start.x + start.width - width;
  else if (grip.h === 1) x = start.x;
  else x = options.shift ? cx - width / 2 : start.x;
  if (options.alt) y = cy - height / 2;
  else if (grip.v === -1) y = start.y + start.height - height;
  else if (grip.v === 1) y = start.y;
  else y = options.shift ? cy - height / 2 : start.y;
  return { box: { x: Math.round(x), y: Math.round(y), width, height }, lines: drawn };
}

/**
 * Resizing a turned frame: the grip's drag in page px is turned into the frame's own axes, the
 * box resized there, and placed so the corner opposite the grip stays where it is on the page.
 */
export function resizeTurned(
  start: Box,
  rotation: number,
  grip: Grip,
  dx: number,
  dy: number,
  options: { shift?: boolean; alt?: boolean } = {},
): Box {
  const r = (rotation * Math.PI) / 180;
  const lx = dx * Math.cos(r) + dy * Math.sin(r);
  const ly = -dx * Math.sin(r) + dy * Math.cos(r);
  const local = resizeBox(
    { x: 0, y: 0, width: start.width, height: start.height },
    grip,
    lx,
    ly,
    options,
  );
  if (options.alt) {
    const cx = start.x + start.width / 2,
      cy = start.y + start.height / 2;
    return {
      x: Math.round(cx - local.box.width / 2),
      y: Math.round(cy - local.box.height / 2),
      width: local.box.width,
      height: local.box.height,
    };
  }
  // The fixed point in the frame's own coordinates (relative to its centre), before and after.
  const fx = (-grip.h * start.width) / 2,
    fy = (-grip.v * start.height) / 2;
  const nfx = (-grip.h * local.box.width) / 2,
    nfy = (-grip.v * local.box.height) / 2;
  const turn = (x: number, y: number): Point => ({
    x: x * Math.cos(r) - y * Math.sin(r),
    y: x * Math.sin(r) + y * Math.cos(r),
  });
  const c0 = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  const fixed = turn(fx, fy);
  const page = { x: c0.x + fixed.x, y: c0.y + fixed.y };
  const offset = turn(nfx, nfy);
  const c1 = { x: page.x - offset.x, y: page.y - offset.y };
  return {
    x: Math.round(c1.x - local.box.width / 2),
    y: Math.round(c1.y - local.box.height / 2),
    width: local.box.width,
    height: local.box.height,
  };
}

// Rotating (CANVAS-STAGE-016).

/** The rotation after turning about `centre` from `from` to `to`; Shift snaps to 15°. */
export function rotateTo(
  start: number,
  centre: Point,
  from: Point,
  to: Point,
  shift = false,
): number {
  const a0 = Math.atan2(from.y - centre.y, from.x - centre.x);
  const a1 = Math.atan2(to.y - centre.y, to.x - centre.x);
  let angle = start + ((a1 - a0) * 180) / Math.PI;
  if (shift) angle = Math.round(angle / 15) * 15;
  else angle = Math.round(angle * 100) / 100;
  return normalAngle(angle);
}

/** The axis-aligned box of a frame as it is drawn. */
export function shownBox(frame: Box & { rotation?: number }): Box {
  return turnedBox(frame, frame.rotation ?? 0);
}

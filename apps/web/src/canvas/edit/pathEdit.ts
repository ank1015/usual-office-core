// The path editor's model (CANVAS-EDIT-036): anchors and handles of subpaths, the edits on them,
// and what saving writes. Pure.

import {
  applyMatrix,
  cubicAt,
  formatNumber,
  invert,
  multiply,
  pathBounds,
  transformSubpaths,
  writePath,
  type Matrix,
  type Point,
  type Segment,
  type Subpath,
} from './svgPath.ts';

/** An anchor: its subpath and index (0 is the start; `i` ends segment `i - 1`). */
export interface AnchorRef {
  sub: number;
  index: number;
}

function anchorCount(sub: Subpath): number {
  // A closed subpath whose last segment returns to the start shares that anchor.
  const last = sub.segments[sub.segments.length - 1];
  const returns = sub.closed && last !== undefined && same(last.to, sub.start);
  return sub.segments.length + 1 - (returns ? 1 : 0);
}

function same(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
}

export function anchorAt(subpaths: readonly Subpath[], ref: AnchorRef): Point | null {
  const sub = subpaths[ref.sub];
  if (!sub) return null;
  return ref.index === 0 ? sub.start : (sub.segments[ref.index - 1]?.to ?? null);
}

export function anchors(subpaths: readonly Subpath[]): AnchorRef[] {
  const out: AnchorRef[] = [];
  subpaths.forEach((sub, s) => {
    for (let i = 0; i < anchorCount(sub); i++) out.push({ sub: s, index: i });
  });
  return out;
}

function clone(subpaths: readonly Subpath[]): Subpath[] {
  return subpaths.map((s) => ({
    start: { ...s.start },
    closed: s.closed,
    segments: s.segments.map((seg) =>
      seg.kind === 'L'
        ? { kind: 'L', to: { ...seg.to } }
        : { kind: 'C', c1: { ...seg.c1 }, c2: { ...seg.c2 }, to: { ...seg.to } },
    ),
  }));
}

function shift(p: Point, dx: number, dy: number): Point {
  return { x: p.x + dx, y: p.y + dy };
}

/** The segments into and out of an anchor (a closed subpath wraps). */
function around(sub: Subpath, index: number): { into: number | null; out: number | null } {
  const n = sub.segments.length;
  const returns = sub.closed && n > 0 && same(sub.segments[n - 1]?.to ?? sub.start, sub.start);
  const into = index > 0 ? index - 1 : returns ? n - 1 : null;
  const out = index < n ? index : null;
  return { into, out };
}

/** Moves anchors by `(dx, dy)`, carrying their handles. */
export function moveAnchors(
  subpaths: readonly Subpath[],
  refs: readonly AnchorRef[],
  dx: number,
  dy: number,
): Subpath[] {
  const out = clone(subpaths);
  for (const ref of refs) {
    const sub = out[ref.sub];
    if (!sub) continue;
    const { into, out: next } = around(sub, ref.index);
    if (ref.index === 0) sub.start = shift(sub.start, dx, dy);
    const incoming = into === null ? undefined : sub.segments[into];
    if (incoming) {
      incoming.to = shift(incoming.to, dx, dy);
      if (incoming.kind === 'C') incoming.c2 = shift(incoming.c2, dx, dy);
    }
    const outgoing = next === null ? undefined : sub.segments[next];
    if (outgoing?.kind === 'C') outgoing.c1 = shift(outgoing.c1, dx, dy);
  }
  return out;
}

/**
 * Moves one handle of an anchor to `to`: `in` is the incoming segment's second control, `out` the
 * outgoing's first. The opposite handle mirrors (angle and length) unless `free`.
 */
export function moveHandle(
  subpaths: readonly Subpath[],
  ref: AnchorRef,
  side: 'in' | 'out',
  to: Point,
  free: boolean,
): Subpath[] {
  const out = clone(subpaths);
  const sub = out[ref.sub];
  const anchor = anchorAt(out, ref);
  if (!sub || !anchor) return out;
  const { into, out: next } = around(sub, ref.index);
  const own =
    side === 'in'
      ? into === null
        ? undefined
        : sub.segments[into]
      : next === null
        ? undefined
        : sub.segments[next];
  const other =
    side === 'in'
      ? next === null
        ? undefined
        : sub.segments[next]
      : into === null
        ? undefined
        : sub.segments[into];
  if (!own) return out;
  if (own.kind === 'L') {
    const from = side === 'in' ? (anchorBefore(sub, into ?? 0) ?? anchor) : anchor;
    const end = own.to;
    Object.assign(own, { kind: 'C', c1: side === 'out' ? to : from, c2: side === 'in' ? to : end });
  } else if (side === 'in') own.c2 = to;
  else own.c1 = to;
  if (!free && other?.kind === 'C') {
    const mirrored = { x: 2 * anchor.x - to.x, y: 2 * anchor.y - to.y };
    if (side === 'in') other.c1 = mirrored;
    else other.c2 = mirrored;
  }
  return out;
}

function anchorBefore(sub: Subpath, segment: number): Point | null {
  return segment === 0 ? sub.start : (sub.segments[segment - 1]?.to ?? null);
}

/** Splits a segment at `t` without changing its shape. */
export function splitSegment(from: Point, seg: Segment, t: number): [Segment, Segment] {
  if (seg.kind === 'L') {
    const mid = { x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t };
    return [
      { kind: 'L', to: mid },
      { kind: 'L', to: seg.to },
    ];
  }
  const l = (a: Point, b: Point) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const p01 = l(from, seg.c1);
  const p12 = l(seg.c1, seg.c2);
  const p23 = l(seg.c2, seg.to);
  const p012 = l(p01, p12);
  const p123 = l(p12, p23);
  const mid = l(p012, p123);
  return [
    { kind: 'C', c1: p01, c2: p012, to: mid },
    { kind: 'C', c1: p123, c2: p23, to: seg.to },
  ];
}

/** The nearest point on the outline: its subpath, segment and `t`, and how far it is. */
export function nearestOnPath(
  subpaths: readonly Subpath[],
  p: Point,
): { sub: number; segment: number; t: number; distance: number } | null {
  let best: { sub: number; segment: number; t: number; distance: number } | null = null;
  subpaths.forEach((sub, s) => {
    let from = sub.start;
    const segments: Segment[] = [...sub.segments];
    if (sub.closed && !same(segments[segments.length - 1]?.to ?? sub.start, sub.start))
      segments.push({ kind: 'L', to: sub.start });
    segments.forEach((seg, i) => {
      const at = (t: number) =>
        seg.kind === 'L'
          ? { x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t }
          : cubicAt(from, seg.c1, seg.c2, seg.to, t);
      let bestT = 0;
      let bestD = Infinity;
      for (let k = 0; k <= 32; k++) {
        const q = at(k / 32);
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bestD) {
          bestD = d;
          bestT = k / 32;
        }
      }
      // Refine by halving around the best sample.
      let step = 1 / 64;
      for (let r = 0; r < 12; r++) {
        for (const t of [bestT - step, bestT + step]) {
          if (t < 0 || t > 1) continue;
          const q = at(t);
          const d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d < bestD) {
            bestD = d;
            bestT = t;
          }
        }
        step /= 2;
      }
      if (!best || bestD < best.distance) best = { sub: s, segment: i, t: bestT, distance: bestD };
      from = seg.to;
    });
  });
  return best;
}

/** Adds an anchor on a segment at `t`; a closed subpath's implied closing line becomes real. */
export function insertAnchor(
  subpaths: readonly Subpath[],
  sub: number,
  segment: number,
  t: number,
): Subpath[] {
  const out = clone(subpaths);
  const s = out[sub];
  if (!s) return out;
  if (segment === s.segments.length && s.closed) s.segments.push({ kind: 'L', to: { ...s.start } });
  const seg = s.segments[segment];
  const from = anchorBefore(s, segment);
  if (!seg || !from) return out;
  s.segments.splice(segment, 1, ...splitSegment(from, seg, t));
  return out;
}

/**
 * Removes anchors. A subpath keeps at least 2 anchors, or goes whole when other subpaths remain;
 * the segments either side of a removed anchor become one.
 */
export function deleteAnchors(subpaths: readonly Subpath[], refs: readonly AnchorRef[]): Subpath[] {
  const out = clone(subpaths);
  const bySub = new Map<number, number[]>();
  for (const r of refs) bySub.set(r.sub, [...(bySub.get(r.sub) ?? []), r.index]);
  const gone = new Set<number>();
  for (const [s, indexes] of bySub) {
    const sub = out[s];
    if (!sub) continue;
    const count = anchorCount(sub);
    if (count - indexes.length < 2) {
      if (out.length - gone.size > 1) gone.add(s);
      continue;
    }
    for (const index of indexes.toSorted((a, b) => b - a)) {
      if (index === 0) {
        const first = sub.segments.shift();
        if (first) sub.start = first.to;
        continue;
      }
      const into = sub.segments[index - 1];
      const next = sub.segments[index];
      if (!into) continue;
      if (!next) {
        sub.segments.pop();
        continue;
      }
      const from = anchorBefore(sub, index - 1) ?? sub.start;
      const merged: Segment =
        into.kind === 'L' && next.kind === 'L'
          ? { kind: 'L', to: next.to }
          : {
              kind: 'C',
              c1: into.kind === 'C' ? into.c1 : from,
              c2: next.kind === 'C' ? next.c2 : next.to,
              to: next.to,
            };
      sub.segments.splice(index - 1, 2, merged);
    }
  }
  return out.filter((_, i) => !gone.has(i));
}

/** Shift's constraint: the point turned to the nearest 45° from `origin`. */
export function constrain45(origin: Point, p: Point): Point {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  const length = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: origin.x + length * Math.cos(angle), y: origin.y + length * Math.sin(angle) };
}

/** What saving writes (CANVAS-EDIT-036). */
export interface PathSave {
  d: string;
  viewBox: string;
  styles: Record<string, string>;
  /** The path's stroke width in the new user space, when the old one scaled it. */
  strokeWidth?: number;
}

/**
 * The save of an edited path. `edited` is in the path's user space; `layout` maps that to the
 * svg's layout box (px); `box` is the svg's layout box in its containing block (left, top, width,
 * height); `turn` the 2 × 2 part of its own transform about its centre. The new box holds the
 * path padded for the stroke; the box moves so the path renders where it was. In a group, the
 * box is written in percentages of the group's size. `layout` includes the path's own transform,
 * which the caller removes.
 */
export function savePath(
  edited: readonly Subpath[],
  layout: Matrix,
  box: { x: number; y: number; width: number; height: number },
  strokeWidth: number,
  turn: [number, number, number, number] = [1, 0, 0, 1],
  group: { width: number; height: number } | null = null,
  scalingStroke = true,
): PathSave | null {
  const inLayout = transformSubpaths(edited, layout);
  const bounds = pathBounds(inLayout);
  if (!bounds) return null;
  const scale = Math.sqrt(Math.abs(layout[0] * layout[3] - layout[1] * layout[2]));
  const shown = scalingStroke ? strokeWidth * scale : strokeWidth;
  const pad = shown / 2;
  const x0 = Math.floor(bounds.x - pad);
  const y0 = Math.floor(bounds.y - pad);
  const width = Math.max(1, Math.ceil(bounds.x + bounds.width + pad) - x0);
  const height = Math.max(1, Math.ceil(bounds.y + bounds.height + pad) - y0);
  // User space of the new svg is its layout px.
  const local = transformSubpaths(inLayout, [1, 0, 0, 1, -x0, -y0]);
  // About the centre: pos' = pos + (o - o') + T·((x0, y0) + o' - o).
  const o = { x: box.width / 2, y: box.height / 2 };
  const o2 = { x: width / 2, y: height / 2 };
  const v = { x: x0 + o2.x - o.x, y: y0 + o2.y - o.y };
  const [a, b, c, d] = turn;
  const tv = { x: a * v.x + c * v.y, y: b * v.x + d * v.y };
  const left = box.x + o.x - o2.x + tv.x;
  const top = box.y + o.y - o2.y + tv.y;
  const styles: Record<string, string> = group
    ? {
        left: `${formatNumber((left / group.width) * 100)}%`,
        top: `${formatNumber((top / group.height) * 100)}%`,
        width: `${formatNumber((width / group.width) * 100)}%`,
        height: `${formatNumber((height / group.height) * 100)}%`,
      }
    : {
        left: `${formatNumber(left)}px`,
        top: `${formatNumber(top)}px`,
        width: `${width}px`,
        height: `${height}px`,
      };
  // The new user space is px, so a stroke that scaled with the old one is written at its width.
  const restroke = scalingStroke && strokeWidth > 0 && Math.abs(scale - 1) > 1e-6;
  return {
    d: writePath(local),
    viewBox: `0 0 ${width} ${height}`,
    styles,
    ...(restroke && { strokeWidth: Math.round(shown * 100) / 100 }),
  };
}

/** Screen points (design px) into the path's user space, through its screen matrix. */
export function toUser(screen: Matrix, p: Point): Point | null {
  const inverse = invert(screen);
  return inverse ? applyMatrix(inverse, p) : null;
}

export { multiply };

// Arranging frames (CANVAS-STAGE-022, -023): pure maths over their unrotated boxes. Each
// returns the new positions of the boxes that move, on whole px. (doop:
// src/lib/actions/arrange.ts.)
import { unionBox, type Box } from './camera.ts';

export type Placed = Box & { id: string };
export type Moved = { id: string; x: number; y: number; width?: number; height?: number };

export type AlignKind = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type DistributeKind =
  'horizontal' | 'vertical' | 'left' | 'centers' | 'right' | 'top' | 'middles' | 'bottom';

function changed(boxes: readonly Placed[], next: Map<string, { x: number; y: number }>): Moved[] {
  const out: Moved[] = [];
  for (const b of boxes) {
    const n = next.get(b.id);
    if (!n) continue;
    const x = Math.round(n.x),
      y = Math.round(n.y);
    if (x !== b.x || y !== b.y) out.push({ id: b.id, x, y });
  }
  return out;
}

/** Align (2 or more): to the selection's bounds. */
export function align(boxes: readonly Placed[], kind: AlignKind): Moved[] {
  const bounds = unionBox(boxes);
  if (!bounds || boxes.length < 2) return [];
  const next = new Map<string, { x: number; y: number }>();
  for (const b of boxes) {
    let { x, y } = b;
    if (kind === 'left') x = bounds.x;
    if (kind === 'center') x = bounds.x + (bounds.width - b.width) / 2;
    if (kind === 'right') x = bounds.x + bounds.width - b.width;
    if (kind === 'top') y = bounds.y;
    if (kind === 'middle') y = bounds.y + (bounds.height - b.height) / 2;
    if (kind === 'bottom') y = bounds.y + bounds.height - b.height;
    next.set(b.id, { x, y });
  }
  return changed(boxes, next);
}

/** Distribute (3 or more): equal gaps, or lines evenly spaced; the ends stay. */
export function distribute(boxes: readonly Placed[], kind: DistributeKind): Moved[] {
  if (boxes.length < 3) return [];
  const horizontal = ['horizontal', 'left', 'centers', 'right'].includes(kind);
  const pos = (b: Box) => (horizontal ? b.x : b.y);
  const size = (b: Box) => (horizontal ? b.width : b.height);
  const line = (b: Box) =>
    kind === 'left' || kind === 'top'
      ? pos(b)
      : kind === 'right' || kind === 'bottom'
        ? pos(b) + size(b)
        : pos(b) + size(b) / 2;
  const next = new Map<string, { x: number; y: number }>();
  const set = (b: Placed, at: number) =>
    next.set(b.id, horizontal ? { x: at, y: b.y } : { x: b.x, y: at });
  if (kind === 'horizontal' || kind === 'vertical') {
    const sorted = boxes.toSorted(
      (a, b) => pos(a) - pos(b) || pos(a) + size(a) - (pos(b) + size(b)),
    );
    const [first] = sorted;
    const last = sorted.at(-1);
    if (!first || !last) return [];
    const span = pos(last) + size(last) - pos(first);
    const total = sorted.reduce((sum, b) => sum + size(b), 0);
    const gap = (span - total) / (sorted.length - 1);
    let at = pos(first);
    for (const b of sorted) {
      set(b, at);
      at += size(b) + gap;
    }
  } else {
    const sorted = boxes.toSorted((a, b) => line(a) - line(b));
    const [low] = sorted;
    const high = sorted.at(-1);
    if (!low || !high) return [];
    const first = line(low),
      last = line(high);
    const step = (last - first) / (sorted.length - 1);
    sorted.forEach((b, i) => set(b, pos(b) + first + step * i - line(b)));
  }
  return changed(boxes, next);
}

/**
 * Tidy Up (2 or more): rows by vertical middles; a grid as wide as the widest row, each column
 * as wide as its widest box and each row as tall as its tallest; the gap the average current
 * gap, or 40 when the boxes overlap; from the bounds' top-left.
 */
export function tidy(boxes: readonly Placed[]): Moved[] {
  if (boxes.length < 2) return [];
  const bounds = unionBox(boxes);
  if (!bounds) return [];
  // Rows: a box joins the row whose middles' band holds its middle.
  const byMiddle = boxes.toSorted((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));
  const rows: Placed[][] = [];
  for (const b of byMiddle) {
    const middle = b.y + b.height / 2;
    const row = rows.at(-1);
    const top = row && Math.min(...row.map((r) => r.y));
    const bottom = row && Math.max(...row.map((r) => r.y + r.height));
    if (row && top !== undefined && bottom !== undefined && middle >= top && middle <= bottom)
      row.push(b);
    else rows.push([b]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  const columns = Math.max(...rows.map((r) => r.length));
  const gap = averageGap(rows);
  const widths = Array.from({ length: columns }, (_, c) =>
    Math.max(0, ...rows.map((r) => r[c]?.width ?? 0)),
  );
  const heights = rows.map((r) => Math.max(...r.map((b) => b.height)));
  const next = new Map<string, { x: number; y: number }>();
  let y = bounds.y;
  rows.forEach((row, ri) => {
    let x = bounds.x;
    row.forEach((b, ci) => {
      next.set(b.id, { x, y });
      x += (widths[ci] ?? 0) + gap;
    });
    y += (heights[ri] ?? 0) + gap;
  });
  return changed(boxes, next);
}

/** The average gap between neighbours in rows and between rows, rounded; 40 on any overlap. */
function averageGap(rows: Placed[][]): number {
  const gaps: number[] = [];
  for (const row of rows)
    row.forEach((b, i) => {
      const a = row[i - 1];
      if (a) gaps.push(b.x - (a.x + a.width));
    });
  rows.forEach((row, i) => {
    const previous = rows[i - 1];
    if (!previous) return;
    const above = Math.max(...previous.map((b) => b.y + b.height));
    const below = Math.min(...row.map((b) => b.y));
    gaps.push(below - above);
  });
  if (gaps.length === 0 || gaps.some((g) => g < 0)) return 40;
  return Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length);
}

/** Pack (2 or more): side by side with no gap from the first, in order of x (or y). */
export function pack(boxes: readonly Placed[], axis: 'horizontal' | 'vertical'): Moved[] {
  if (boxes.length < 2) return [];
  const h = axis === 'horizontal';
  const sorted = boxes.toSorted((a, b) => (h ? a.x - b.x : a.y - b.y));
  const next = new Map<string, { x: number; y: number }>();
  const [first] = sorted;
  if (!first) return [];
  let at = h ? first.x : first.y;
  for (const b of sorted) {
    next.set(b.id, h ? { x: at, y: b.y } : { x: b.x, y: at });
    at += h ? b.width : b.height;
  }
  return changed(boxes, next);
}

/** Round to Pixel: x, y, width and height rounded, sizes at least 1. */
export function roundToPixel(boxes: readonly Placed[]): Moved[] {
  const out: Moved[] = [];
  for (const b of boxes) {
    const r = {
      id: b.id,
      x: Math.round(b.x),
      y: Math.round(b.y),
      width: Math.max(1, Math.round(b.width)),
      height: Math.max(1, Math.round(b.height)),
    };
    if (r.x !== b.x || r.y !== b.y || r.width !== b.width || r.height !== b.height) out.push(r);
  }
  return out;
}

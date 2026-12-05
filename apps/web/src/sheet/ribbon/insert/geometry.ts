// Where the sheet's objects are: boxes in the sheet's pixels (from its top-left cell), and the
// anchors the engine keeps them by (a cell, and how far into it).

import type { ChartAnchor } from '@usual-office/core/sheets';

import type { GridAxis } from '../../gridGeometry.ts';

export type Box = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

/** Turns a point screen pixels away from the layer's origin into the sheet's pixels. */
export type ToSheet = (clientX: number, clientY: number) => Point;

/** The smallest a drawing is made by resizing, in pixels. */
export const MIN_SIZE = 4;
/** How far the pointer moves before a press becomes a drag. */
export const DRAG_START = 3;

/** The anchor of a point of the sheet: the cell it is in, and how far into it. */
export function anchorAt(rows: GridAxis, cols: GridAxis, x: number, y: number): ChartAnchor {
  const row = Math.min(rows.at(Math.max(0, y)), rows.count - 1);
  const col = Math.min(cols.at(Math.max(0, x)), cols.count - 1);
  return {
    row,
    col,
    dx: Math.round(Math.max(0, x - cols.offset(col))),
    dy: Math.round(Math.max(0, y - rows.offset(row))),
  };
}

export function boxAt(
  rows: GridAxis,
  cols: GridAxis,
  anchor: ChartAnchor,
  width: number,
  height: number,
): Box {
  return {
    x: cols.offset(anchor.col) + anchor.dx,
    y: rows.offset(anchor.row) + anchor.dy,
    width,
    height,
  };
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const EDGE_NAMES: Record<Edge, string> = {
  nw: 'from the top left',
  n: 'from the top',
  ne: 'from the top right',
  e: 'from the right',
  se: 'from the bottom right',
  s: 'from the bottom',
  sw: 'from the bottom left',
  w: 'from the left',
};
export const EDGES = Object.keys(EDGE_NAMES) as Edge[];

/** A point turned `deg` degrees clockwise. */
export function turn(p: Point, deg: number): Point {
  const r = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) };
}

/**
 * A box resized from an edge by a pointer's travel (`dx`, `dy`, in the box's own turned frame),
 * keeping its shape from a corner when `keepRatio`. The side opposite the edge stays put.
 */
export function resized(box: Box, edge: Edge, dx: number, dy: number, keepRatio: boolean): Box {
  let { x, y, width, height } = box;
  let w = width;
  let h = height;
  if (edge.includes('e')) w = width + dx;
  if (edge.includes('w')) w = width - dx;
  if (edge.includes('s')) h = height + dy;
  if (edge.includes('n')) h = height - dy;
  w = Math.max(MIN_SIZE, w);
  h = Math.max(MIN_SIZE, h);
  if (keepRatio && edge.length === 2 && width > 0 && height > 0) {
    const scale = Math.max(w / width, h / height);
    w = Math.max(MIN_SIZE, width * scale);
    h = Math.max(MIN_SIZE, height * scale);
  }
  if (edge.includes('w')) x = x + width - w;
  if (edge.includes('n')) y = y + height - h;
  return { x: Math.max(0, x), y: Math.max(0, y), width: w, height: h };
}

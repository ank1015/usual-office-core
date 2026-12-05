// Scrolling the grid while something is dragged past its edge: a selection, the fill handle, a
// reference being pointed at, a chart. As in Sheets, the grid scrolls that way for as long as the
// pointer stays out, faster the further out it is.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { COLUMN_HEADER, ROW_HEADER } from './gridGeometry.ts';

/** Grid pixels a second for each screen pixel the pointer is out, and the most it goes. */
const SPEED = 12;
const MIN_SPEED = 60;
const MAX_SPEED = 4000;

export type Point = { x: number; y: number };

/**
 * `step` is called with the pointer's place moved into the cells (`inside`), and as it is
 * (`pointer`): on each move, and on each frame the grid scrolled while the pointer is out.
 */
export type AutoScrollStep = (inside: Point, pointer: Point) => void;

export type AutoScrollOf = {
  grid: () => HTMLElement | null | undefined;
  /** The grid's zoom: its pixels are drawn this many times as large. */
  zoom: number;
  step: AutoScrollStep;
};

/** How far a value is beyond `[low, high]`: negative below, positive above, 0 within. */
function beyond(value: number, low: number, high: number) {
  if (value < low) return value - low;
  if (value > high) return value - high;
  return 0;
}

function speed(distance: number) {
  if (distance === 0) return 0;
  const pixels = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.abs(distance) * SPEED));
  return Math.sign(distance) * pixels;
}

export class AutoScroll {
  /** What the drag is over, and what it does: read at each move, so they can change. */
  readonly #of: { readonly current: AutoScrollOf };
  #pointer: Point | undefined;
  #frame: number | undefined;
  #time = 0;
  /** What is left of a pixel scrolled, to go with the next frame's. */
  #carry = { x: 0, y: 0 };

  constructor(of: { readonly current: AutoScrollOf }) {
    this.#of = of;
  }

  #grid() {
    return this.#of.current.grid();
  }

  #zoom() {
    return this.#of.current.zoom;
  }

  #step(inside: Point, pointer: Point) {
    this.#of.current.step(inside, pointer);
  }

  /** The cells' part of the grid, on the screen. */
  #body() {
    const grid = this.#grid();
    if (!grid) return undefined;
    const rect = grid.getBoundingClientRect();
    const zoom = this.#zoom();
    const mirrored = grid.dataset['direction'] === 'rtl';
    const left = mirrored
      ? rect.right - grid.clientLeft - grid.clientWidth
      : rect.left + grid.clientLeft;
    const top = rect.top + grid.clientTop;
    return {
      left: left + (mirrored ? 0 : ROW_HEADER * zoom),
      top: top + COLUMN_HEADER * zoom,
      right: left + grid.clientWidth - (mirrored ? ROW_HEADER * zoom : 0) - 1,
      bottom: top + grid.clientHeight - 1,
    };
  }

  #inside(pointer: Point): Point {
    const body = this.#body();
    if (!body || body.right < body.left || body.bottom < body.top) return pointer;
    return {
      x: Math.min(body.right, Math.max(body.left, pointer.x)),
      y: Math.min(body.bottom, Math.max(body.top, pointer.y)),
    };
  }

  #out(pointer: Point) {
    const body = this.#body();
    if (!body) return { x: 0, y: 0 };
    return {
      x: beyond(pointer.x, body.left, body.right),
      y: beyond(pointer.y, body.top, body.bottom),
    };
  }

  /** The pointer moved, in a drag. */
  move(clientX: number, clientY: number) {
    const pointer = { x: clientX, y: clientY };
    this.#pointer = pointer;
    this.#step(this.#inside(pointer), pointer);
    const out = this.#out(pointer);
    if ((out.x !== 0 || out.y !== 0) && this.#frame === undefined) {
      this.#time = performance.now();
      this.#carry = { x: 0, y: 0 };
      this.#frame = requestAnimationFrame(this.#tick);
    }
  }

  /** The drag ended. */
  stop() {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#frame = undefined;
    this.#pointer = undefined;
  }

  #tick = (now: number) => {
    this.#frame = undefined;
    const pointer = this.#pointer;
    const grid = this.#grid();
    if (pointer === undefined || !grid) return;
    const out = this.#out(pointer);
    if (out.x === 0 && out.y === 0) return;
    const seconds = Math.min(0.1, Math.max(0, now - this.#time) / 1000);
    this.#time = now;
    const zoom = this.#zoom();
    const { scrollLeft, scrollTop } = grid;
    // In screen pixels: the grid's own, scaled by the zoom.
    const direction = grid.dataset['direction'] === 'rtl' ? -1 : 1;
    const dx = this.#carry.x + direction * speed(out.x) * seconds * zoom;
    const dy = this.#carry.y + speed(out.y) * seconds * zoom;
    this.#carry = { x: dx - Math.trunc(dx), y: dy - Math.trunc(dy) };
    grid.scrollTo(scrollLeft + Math.trunc(dx), scrollTop + Math.trunc(dy));
    // What is under the pointer is worked out from where the grid is scrolled now.
    if (grid.scrollLeft !== scrollLeft || grid.scrollTop !== scrollTop) {
      this.#step(this.#inside(pointer), pointer);
    }
    this.#frame = requestAnimationFrame(this.#tick);
  };
}

/** An `AutoScroll` for a component's drags: `step` is the one of the latest render. */
export function useAutoScroll(
  grid: () => HTMLElement | null | undefined,
  zoom: number,
  step: AutoScrollStep,
) {
  const latest = useRef({ grid, zoom, step });
  useLayoutEffect(() => {
    latest.current = { grid, zoom, step };
  });
  const [scroller] = useState(() => new AutoScroll(latest));
  useEffect(() => () => scroller.stop(), [scroller]);
  return scroller;
}

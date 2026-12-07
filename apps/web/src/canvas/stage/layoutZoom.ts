// The world's CSS zoom (CANVAS-STAGE-006): the frames are laid out at a whole-number zoom, which
// Chromium passes into each iframe as pixel density, and the transform carries the rest, so
// text stays sharp at every zoom. Other engines undo the zoom on the iframe. (Adapted from doop:
// src/lib/layoutZoom.ts.)

/** Chromium takes an iframe's CSS zoom as its document's pixel density. */
export const ZOOM_AS_DENSITY =
  typeof navigator !== 'undefined' && /(Chrome|Chromium|Edg)\//.test(navigator.userAgent);

const SLACK = 1e-3;
const ULP_STEPS = 4;

function neighbour(value: number, steps: number): number {
  const bits = new Float32Array([value]);
  const word = new Uint32Array(bits.buffer);
  word[0] = (word[0] ?? 0) + steps;
  return bits[0] ?? value;
}

function exactInverse(k: number): number | null {
  const near = Math.fround(1 / k);
  for (const steps of [0, 1, -1]) {
    const z = neighbour(near, steps);
    if (Math.fround(k * z) === 1) return z;
  }
  return null;
}

/** The world's layout zoom for a settled camera zoom, from 1 to `max`. */
export function layoutZoomFor(zoom: number, max: number, density = ZOOM_AS_DENSITY): number {
  const clamped = Math.min(max, Math.max(1, zoom));
  if (density) return Math.min(max, Math.ceil(clamped - SLACK));
  const k = Math.fround(clamped);
  for (let step = 0; step <= ULP_STEPS; step++)
    for (const candidate of [neighbour(k, step), neighbour(k, -step)])
      if (candidate >= 1 && exactInverse(candidate) !== null) return candidate;
  return k;
}

/** The iframe zoom that undoes a layout zoom exactly (engines without density). */
export function counterZoom(k: number): number {
  return exactInverse(Math.fround(k)) ?? 1 / k;
}

/** The world's transform for a camera at layout zoom `k`. */
export function worldTransform(camera: { x: number; y: number; zoom: number }, k: number): string {
  return `translate(${camera.x / k}px, ${camera.y / k}px) scale(${camera.zoom / k})`;
}

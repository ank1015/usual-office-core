// Moves a mark smoothly to where it is placed. React places it (`left`, `top`) where it is
// now, in the pane's pixels, so that it scrolls and zooms with the cells at once; only a new
// target, in the sheet's own pixels, glides: the element is offset (`translate`) from the target
// back to where it was drawn, and the offset eased to nothing.
//
// - `spring`: people's mice, which come ten times a second: a critically damped spring, which
//   keeps its speed when the next comes before it has arrived, and so never jumps.
// - `ease`: Claude's cursor, going to the next range it works on: eased in and out, `EASE_MS`.
//
// With reduced motion, it is drawn where it is, at once.

import { type RefObject, useLayoutEffect, useRef } from 'react';

import { reducedMotion } from './presence.tsx';

export const EASE_MS = 400;
/** The spring's angular frequency: it settles in about 4/ω, some 130 ms. */
const OMEGA = 30;

type State = {
  /** Where it is drawn now, and its speed, in the sheet's pixels. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  /** For `ease`: where it set off from, and when. */
  from: { x: number; y: number; at: number };
  frame: number | undefined;
  last: number;
};

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function useGlide(
  ref: RefObject<HTMLElement | null>,
  x: number,
  y: number,
  mode: 'spring' | 'ease',
): void {
  const state = useRef<State>(undefined);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const s = state.current;
    if (s === undefined || reducedMotion()) {
      if (s?.frame !== undefined) cancelAnimationFrame(s.frame);
      state.current = {
        x,
        y,
        vx: 0,
        vy: 0,
        tx: x,
        ty: y,
        from: { x, y, at: 0 },
        frame: undefined,
        last: 0,
      };
      element.style.translate = '';
      return;
    }
    if (s.tx === x && s.ty === y) return;
    s.tx = x;
    s.ty = y;
    const now = performance.now();
    s.from = { x: s.x, y: s.y, at: now };
    const draw = () => {
      element.style.translate = `${s.x - s.tx}px ${s.y - s.ty}px`;
    };
    const step = (time: number) => {
      if (mode === 'ease') {
        const t = Math.min(1, (time - s.from.at) / EASE_MS);
        const k = easeInOut(t);
        s.x = s.from.x + (s.tx - s.from.x) * k;
        s.y = s.from.y + (s.ty - s.from.y) * k;
        if (t >= 1) s.frame = undefined;
      } else {
        // Semi-implicit Euler, a step of at most a thirtieth of a second (a tab in the
        // background has long gaps between frames).
        const dt = Math.min(1 / 30, Math.max(0, (time - s.last) / 1000));
        s.vx += (OMEGA * OMEGA * (s.tx - s.x) - 2 * OMEGA * s.vx) * dt;
        s.vy += (OMEGA * OMEGA * (s.ty - s.y) - 2 * OMEGA * s.vy) * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const settled =
          Math.abs(s.tx - s.x) < 0.25 &&
          Math.abs(s.ty - s.y) < 0.25 &&
          Math.abs(s.vx) + Math.abs(s.vy) < 1;
        if (settled) {
          s.x = s.tx;
          s.y = s.ty;
          s.vx = 0;
          s.vy = 0;
          s.frame = undefined;
        }
      }
      s.last = time;
      draw();
      if (s.frame !== undefined) s.frame = requestAnimationFrame(step);
    };
    // Drawn where it was, at the new place, before the first frame.
    draw();
    if (s.frame === undefined) {
      s.last = now;
      s.frame = requestAnimationFrame(step);
    }
  }, [ref, x, y, mode]);
  useLayoutEffect(
    () => () => {
      const frame = state.current?.frame;
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
    [],
  );
}

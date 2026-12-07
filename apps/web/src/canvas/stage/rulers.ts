// The rulers' ticks (CANVAS-STAGE-019): labels at least 56 screen px apart at a step of 1, 2 or
// 5 × 10ⁿ design px, minor ticks between them. Pure. (Adapted from doop: src/lib/rulers.ts.)

export const RULER_SIZE = 20;
export const RULER_LABEL_PX = 56;
const MINOR_MIN_PX = 5;
const NICE = [1, 2, 5] as const;

/** The design px between labels at `zoom`, never below 1. */
export function rulerStep(zoom: number, minPx = RULER_LABEL_PX): number {
  const raw = minPx / zoom;
  if (!Number.isFinite(raw) || raw <= 1) return 1;
  let power = 10 ** Math.floor(Math.log10(raw));
  for (;;) {
    for (const m of NICE) {
      const step = m * power;
      if (step >= raw) return step;
    }
    power *= 10;
  }
}

/**
 * Minor ticks: tenths of a 1-step, quarters of a 2-step, fifths of a 5-step; halves where those
 * would crowd; none closer than 5 screen px or 1 design px.
 */
export function minorStep(step: number, zoom: number): number | undefined {
  const mantissa = Math.round(step / 10 ** Math.floor(Math.log10(step)));
  const parts = mantissa === 1 ? 10 : mantissa === 2 ? 4 : 5;
  for (const split of [parts, 2]) {
    const minor = step / split;
    if (minor >= 1 && minor * zoom >= MINOR_MIN_PX) return minor;
  }
  return undefined;
}

export type RulerTicks = { step: number; major: number[]; minor: number[] };

/** Every tick from `start` to `end`, in design px from the ruler's origin. */
export function rulerTicks(start: number, end: number, zoom: number): RulerTicks {
  const step = rulerStep(zoom);
  const major: number[] = [];
  for (let k = Math.ceil(start / step); k * step <= end; k++) major.push(k * step);
  const minor: number[] = [];
  const sub = minorStep(step, zoom);
  if (sub)
    for (let k = Math.ceil(start / sub); k * sub <= end; k++) {
      const at = k * sub;
      if (Math.abs(at / step - Math.round(at / step)) > 1e-9) minor.push(at);
    }
  return { step, major, minor };
}

/** A ruler value as printed: whole px, never "−0". */
export function rulerLabel(value: number): string {
  const rounded = Math.round(value);
  return String(rounded === 0 ? 0 : rounded);
}

/** The pixel grid fades in from zoom 3 to full at 5 (CANVAS-STAGE-029). */
export function pixelGridStrength(zoom: number): number {
  return Math.max(0, Math.min(1, (zoom - 3) / 2));
}

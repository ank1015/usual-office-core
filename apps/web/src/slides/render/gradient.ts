// Gradient stops as PowerPoint blends them (SLIDES-RENDER-003): in linear light, not in sRGB as
// a canvas does. Between each two stops, the colours a canvas should show are added as stops of
// their own, so that its sRGB blending between them is close enough.
//
// Measured on the corpus's renders (04-fills-lines slides 3 and 5): blending in sRGB was off by
// 11 levels a channel on average, in linear light by 6; PowerPoint's own blending is brighter
// still in the middle, which no single gamma matches.

/** A stop: where it is (0 to 1) and its colour, `#rrggbbaa`. */
export type GradientStop = { at: number; color: string };

/** Steps added between two stops. */
const STEPS = 12;

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const toSrgb = (v: number) =>
  Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

function channels(color: string): [number, number, number, number] {
  const n = (i: number) => Number.parseInt(color.slice(1 + i * 2, 3 + i * 2), 16);
  return [n(0), n(1), n(2), color.length >= 9 ? n(3) : 255];
}

const isHex = (color: string) => /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(color);

const hex = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');

/** The colour `t` of the way from `a` to `b`, blended in linear light (alpha straight). */
export function blend(a: string, b: string, t: number): string {
  const p = channels(a);
  const q = channels(b);
  const rgb = [0, 1, 2].map((i) => toSrgb(toLinear(p[i] ?? 0) * (1 - t) + toLinear(q[i] ?? 0) * t));
  const alpha = Math.round((p[3] ?? 255) * (1 - t) + (q[3] ?? 255) * t);
  return `#${rgb.map(hex).join('')}${hex(alpha)}`;
}

/** The stops with the linear-light colours between them, in order and within 0 to 1. */
export function linearLightStops(stops: readonly GradientStop[]): GradientStop[] {
  const sorted = stops
    .map((s) => ({ at: Math.min(1, Math.max(0, s.at)), color: s.color }))
    .toSorted((a, b) => a.at - b.at);
  const out: GradientStop[] = [];
  sorted.forEach((s, i) => {
    out.push(s);
    const next = sorted[i + 1];
    if (!next || next.at === s.at || !isHex(s.color) || !isHex(next.color)) return;
    for (let k = 1; k < STEPS; k++) {
      const t = k / STEPS;
      out.push({ at: s.at + (next.at - s.at) * t, color: blend(s.color, next.color, t) });
    }
  });
  return out;
}

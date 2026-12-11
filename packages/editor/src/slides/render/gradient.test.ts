// SLIDES-RENDER-003: gradient stops blended as PowerPoint blends them, in linear light.
import { describe, expect, it } from 'vitest';

import { blend, linearLightStops } from './gradient.ts';

describe('linear-light gradients', () => {
  it("blends 04-fills-lines slide 5's background nearer PowerPoint's picture than sRGB does", () => {
    // accent1 20% / 80% to accent5 40% / 60%: PowerPoint's picture shows #e6e1de halfway,
    // a canvas's sRGB blend #e0dfcf.
    expect(blend('#d2e2f2ff', '#eedcacff', 0.5)).toBe('#e1dfd3ff');
    // Black to white is lighter than mid grey halfway; alpha blends straight.
    expect(blend('#000000ff', '#ffffff00', 0.5)).toBe('#bcbcbc80');
  });

  it('adds the colours between the stops, keeping the stops themselves', () => {
    const stops = linearLightStops([
      { at: 1, color: '#eedcacff' },
      { at: 0, color: '#d2e2f2ff' },
    ]);
    expect(stops).toHaveLength(13);
    expect(stops[0]).toEqual({ at: 0, color: '#d2e2f2ff' });
    expect(stops.at(-1)).toEqual({ at: 1, color: '#eedcacff' });
    expect(stops.every((s, i) => i === 0 || s.at > (stops[i - 1]?.at ?? 0))).toBe(true);
  });
});

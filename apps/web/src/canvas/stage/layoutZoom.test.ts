import { describe, expect, test } from 'vitest';

import { counterZoom, layoutZoomFor, worldTransform } from './layoutZoom.ts';

describe('[CANVAS-STAGE-006] the world’s layout zoom', () => {
  test('in Chromium it is the whole zoom at or above the camera’s, from 1 to the limit', () => {
    expect(layoutZoomFor(0.5, 16, true)).toBe(1);
    expect(layoutZoomFor(1, 16, true)).toBe(1);
    expect(layoutZoomFor(1.0004, 16, true)).toBe(1);
    expect(layoutZoomFor(2.3, 16, true)).toBe(3);
    expect(layoutZoomFor(40, 16, true)).toBe(16);
  });

  test('elsewhere it is a float32 zoom whose inverse undoes it exactly', () => {
    for (const zoom of [1, 1.5, 2.37, 7.1, 15.9]) {
      const k = layoutZoomFor(zoom, 16, false);
      expect(Math.abs(k - zoom)).toBeLessThan(1e-5);
      expect(Math.fround(k * counterZoom(k))).toBe(1);
    }
  });

  test('the transform carries what the layout zoom does not', () => {
    expect(worldTransform({ x: 30, y: -60, zoom: 3 }, 2)).toBe('translate(15px, -30px) scale(1.5)');
  });
});

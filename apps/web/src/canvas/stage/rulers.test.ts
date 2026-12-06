import { describe, expect, test } from 'vitest';

import { minorStep, pixelGridStrength, rulerLabel, rulerStep, rulerTicks } from './rulers.ts';

describe('[CANVAS-STAGE-019] the rulers', () => {
  test('labels are at least 56 screen px apart at 1, 2 or 5 × 10ⁿ', () => {
    expect(rulerStep(1)).toBe(100);
    expect(rulerStep(2)).toBe(50);
    expect(rulerStep(0.1)).toBe(1000);
    expect(rulerStep(0.2)).toBe(500);
    expect(rulerStep(16)).toBe(5);
    expect(rulerStep(100)).toBe(1);
    for (const zoom of [0.08, 0.33, 1, 1.7, 4, 16])
      expect(rulerStep(zoom) * zoom).toBeGreaterThanOrEqual(56);
  });

  test('minor ticks split a step, never closer than 5 screen px or 1 design px', () => {
    expect(minorStep(100, 1)).toBe(10);
    expect(minorStep(200, 0.5)).toBe(50);
    expect(minorStep(500, 0.2)).toBe(100);
    expect(minorStep(100, 0.4)).toBe(50);
    expect(minorStep(1, 100)).toBeUndefined();
  });

  test('ticks cover the band, minor ones between the labels', () => {
    const ticks = rulerTicks(-150, 250, 1);
    expect(ticks.major).toEqual([-100, 0, 100, 200]);
    expect(ticks.minor).toContain(-150);
    expect(ticks.minor).not.toContain(0);
    expect(ticks.minor.length).toBe(40 - 4 + 1);
  });

  test('labels are whole px, never −0', () => {
    expect(rulerLabel(-0.2)).toBe('0');
    expect(rulerLabel(12.6)).toBe('13');
  });
});

test('[CANVAS-STAGE-029] the pixel grid shows at half strength at zoom 4, not at 2', () => {
  expect(pixelGridStrength(4)).toBe(0.5);
  expect(pixelGridStrength(2)).toBe(0);
  expect(pixelGridStrength(8)).toBe(1);
});

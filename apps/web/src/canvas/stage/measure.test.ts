import { describe, expect, test } from 'vitest';

import { measureBoxes } from './measure.ts';

describe('[CANVAS-STAGE-021] measuring', () => {
  test('across a gap, at the middle of what the boxes share', () => {
    const lines = measureBoxes(
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 150, y: 50, width: 100, height: 100 },
    );
    expect(lines).toEqual([{ x1: 100, y1: 75, x2: 150, y2: 75, length: 50 }]);
  });

  test('diagonally apart: both gaps, with dashed lines to the far box', () => {
    const lines = measureBoxes(
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 130, y: 160, width: 50, height: 50 },
    );
    expect(lines.filter((l) => !l.dashed).map((l) => l.length)).toEqual([30, 60]);
    expect(lines.filter((l) => l.dashed)).toHaveLength(2);
  });

  test('one inside the other: edge to matching edge', () => {
    const lines = measureBoxes(
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 10, y: 20, width: 50, height: 50 },
    );
    expect(lines.map((l) => l.length)).toEqual([10, 40, 20, 30]);
  });
});

import { expect, test } from 'vitest';
import { normalizedPoints, strokeBounds } from './InkStroke.tsx';

test('SHEETS-DRAW-001 keeps a pen tap and reversed or right-to-left strokes within their bounds', () => {
  const tap = [{ x: 0, y: 0 }];
  expect(strokeBounds(tap, 2)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  const back = [
    { x: 28, y: 15 },
    { x: 12, y: 19 },
    { x: 10, y: 11 },
  ];
  const box = strokeBounds(back, 2);
  expect(box).toEqual({ x: 9, y: 10, width: 20, height: 10 });
  expect(normalizedPoints(back, box, false)).toEqual([
    [0.95, 0.5],
    [0.15, 0.9],
    [0.05, 0.1],
  ]);
  const rtl = normalizedPoints(back, box, true);
  expect(rtl[0]?.[0]).toBeCloseTo(0.05);
  expect(rtl[2]?.[1]).toBe(0.1);
});

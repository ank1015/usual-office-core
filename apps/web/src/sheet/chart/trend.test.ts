import { expect, test } from 'vitest';

import { valueScale } from './scale.ts';
import { fit, movingAverage, polynomialFit, trendPoints } from './trend.ts';

const at = (f: ((x: number) => number) | undefined, x: number) => f?.(x) ?? Number.NaN;

test('a linear trendline is the least squares line', () => {
  const points = [
    { x: 1, y: 2 },
    { x: 2, y: 4.1 },
    { x: 3, y: 5.9 },
    { x: 4, y: 8 },
  ];
  const f = fit('linear', points);
  expect(at(f, 0)).toBeCloseTo(0.05, 6);
  expect(at(f, 10)).toBeCloseTo(19.85, 6);
  expect(trendPoints('linear', points)).toHaveLength(2);
});

test('a polynomial fits points on a parabola exactly', () => {
  const points = [-2, -1, 0, 1, 2, 3].map((x) => ({ x, y: 3 * x * x - 2 * x + 1 }));
  const c = polynomialFit(points, 2) ?? [];
  expect(c[0]).toBeCloseTo(1, 9);
  expect(c[1]).toBeCloseTo(-2, 9);
  expect(c[2]).toBeCloseTo(3, 9);
  // Fewer points than the degree needs: the highest degree they allow.
  expect(polynomialFit(points.slice(0, 2), 4)).toHaveLength(2);
});

test('exponential, logarithmic and power curves are fitted in logarithms', () => {
  const xs = [1, 2, 3, 4, 5];
  expect(
    at(
      fit(
        'exponential',
        xs.map((x) => ({ x, y: 2 * Math.exp(0.5 * x) })),
      ),
      6,
    ),
  ).toBeCloseTo(2 * Math.exp(3), 6);
  expect(
    at(
      fit(
        'logarithmic',
        xs.map((x) => ({ x, y: 1 + 3 * Math.log(x) })),
      ),
      8,
    ),
  ).toBeCloseTo(1 + 3 * Math.log(8), 6);
  expect(
    at(
      fit(
        'power',
        xs.map((x) => ({ x, y: 4 * x ** 1.5 })),
      ),
      9,
    ),
  ).toBeCloseTo(108, 6);
  // No points of the curve's domain: no curve.
  expect(fit('power', [{ x: -1, y: -1 }])).toBeUndefined();
});

test('a moving average starts at its period', () => {
  const points = [1, 3, 5, 7].map((y, i) => ({ x: i + 1, y }));
  expect(movingAverage(points, 2)).toEqual([
    { x: 2, y: 2 },
    { x: 3, y: 4 },
    { x: 4, y: 6 },
  ]);
  expect(movingAverage(points, 5)).toEqual([]);
});

test('an axis with ends set keeps them; a log axis is in powers of ten', () => {
  expect(valueScale(3, 87, { count: 5, zero: true, min: 10, max: 60 })).toMatchObject({
    min: 10,
    max: 60,
    ticks: [10, 20, 30, 40, 50, 60],
  });
  const low = valueScale(3, 87, { count: 5, zero: true, min: 5 });
  expect(low.min).toBe(5);
  expect(low.ticks[0]).toBeGreaterThanOrEqual(5);
  expect(valueScale(3, 87, { count: 5, zero: true, max: 50 })).toMatchObject({ min: 0, max: 50 });
  expect(valueScale(3, 870, { count: 5, zero: true, log: true })).toMatchObject({
    min: 1,
    max: 1000,
    ticks: [1, 10, 100, 1000],
    log: true,
  });
  expect(valueScale(0, 100, { count: 5, zero: true, minorCount: 1 }).minor).toEqual([
    10, 30, 50, 70, 90,
  ]);
});

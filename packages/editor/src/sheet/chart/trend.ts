// Trendlines: the curve of a kind fitted to a series' points by least squares, as Sheets fits
// them (an exponential, logarithmic or power curve in the logarithms of its values), or the
// moving average of its points.

import type { TrendlineKind } from '@usual-office/core/sheets';

export type Point = { x: number; y: number };

/** The solution of a small system of linear equations, or `undefined` when it has none. */
function solve(matrix: number[][], values: number[]): number[] | undefined {
  const n = values.length;
  const a = matrix.map((row, i) => [...row, values[i] ?? 0]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++)
      if (Math.abs(a[row]?.[col] ?? 0) > Math.abs(a[pivot]?.[col] ?? 0)) pivot = row;
    const top = a[pivot];
    if (top === undefined || Math.abs(top[col] ?? 0) < 1e-12) return undefined;
    [a[col], a[pivot]] = [top, a[col] ?? top];
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const r = a[row];
      if (r === undefined) continue;
      const factor = (r[col] ?? 0) / (top[col] ?? 1);
      for (let k = col; k <= n; k++) r[k] = (r[k] ?? 0) - factor * (top[k] ?? 0);
    }
  }
  return a.map((row, i) => (row[n] ?? 0) / (row[i] ?? 1));
}

/** The coefficients of the polynomial of a degree closest to the points, lowest power first. */
export function polynomialFit(points: Point[], degree: number): number[] | undefined {
  const d = Math.min(degree, points.length - 1);
  if (d < 1) return undefined;
  const sums = Array.from({ length: 2 * d + 1 }, (_, k) =>
    points.reduce((sum, p) => sum + p.x ** k, 0),
  );
  const matrix = Array.from({ length: d + 1 }, (_, i) =>
    Array.from({ length: d + 1 }, (__, j) => sums[i + j] ?? 0),
  );
  const values = Array.from({ length: d + 1 }, (_, i) =>
    points.reduce((sum, p) => sum + p.y * p.x ** i, 0),
  );
  return solve(matrix, values);
}

/** The fitted curve as a function of x, or `undefined` when the points do not make one. */
export function fit(
  kind: TrendlineKind,
  points: Point[],
  degree = 2,
): ((x: number) => number) | undefined {
  const line = (ps: Point[]) => polynomialFit(ps, 1);
  switch (kind) {
    case 'linear': {
      const c = line(points);
      return c && ((x) => (c[0] ?? 0) + (c[1] ?? 0) * x);
    }
    case 'polynomial': {
      const c = polynomialFit(points, degree);
      return c && ((x) => c.reduce((sum, k, i) => sum + k * x ** i, 0));
    }
    case 'exponential': {
      const c = line(points.filter((p) => p.y > 0).map((p) => ({ x: p.x, y: Math.log(p.y) })));
      return c && ((x) => Math.exp(c[0] ?? 0) * Math.exp((c[1] ?? 0) * x));
    }
    case 'logarithmic': {
      const c = line(points.filter((p) => p.x > 0).map((p) => ({ x: Math.log(p.x), y: p.y })));
      return c && ((x) => (x > 0 ? (c[0] ?? 0) + (c[1] ?? 0) * Math.log(x) : Number.NaN));
    }
    case 'power': {
      const c = line(
        points
          .filter((p) => p.x > 0 && p.y > 0)
          .map((p) => ({ x: Math.log(p.x), y: Math.log(p.y) })),
      );
      return c && ((x) => (x > 0 ? Math.exp(c[0] ?? 0) * x ** (c[1] ?? 0) : Number.NaN));
    }
    case 'movingAverage':
      return undefined;
  }
}

/** The moving average of the points (in order), from the first that has `period` before it. */
export function movingAverage(points: Point[], period: number): Point[] {
  const out: Point[] = [];
  for (let i = period - 1; i < points.length; i++) {
    const window = points.slice(i - period + 1, i + 1);
    out.push({
      x: points[i]?.x ?? 0,
      y: window.reduce((sum, p) => sum + p.y, 0) / period,
    });
  }
  return out;
}

/** The points a trendline is drawn through, across the points' x. */
export function trendPoints(
  kind: TrendlineKind,
  points: Point[],
  options: { degree?: number | undefined; period?: number | undefined } = {},
): Point[] {
  if (kind === 'movingAverage') return movingAverage(points, options.period ?? 2);
  const f = fit(kind, points, options.degree ?? 2);
  if (f === undefined || points.length < 2) return [];
  const xs = points.map((p) => p.x);
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const steps = kind === 'linear' ? 1 : 60;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const x = lo + ((hi - lo) * i) / steps;
    return { x, y: f(x) };
  }).filter((p) => Number.isFinite(p.y));
}

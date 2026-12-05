import { POINTS_PER_INCH } from './pages.ts';

const FACTORS = {
  in: POINTS_PER_INCH,
  cm: POINTS_PER_INCH / 2.54,
  mm: POINTS_PER_INCH / 25.4,
  pt: 1,
  pc: 12,
} as const;

export const MAX_MEASURE = 22 * POINTS_PER_INCH;

/** A typed Word measurement, in points. */
export function measurePoints(text: string, defaultUnit: 'in' | 'pt'): number | undefined {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(in|cm|mm|pt|pc|["″])?$/i.exec(text.trim());
  if (!match) return undefined;
  const suffix = match[2]?.toLowerCase() ?? defaultUnit;
  const unit = suffix === '"' || suffix === '″' ? 'in' : (suffix as keyof typeof FACTORS);
  const points = Number(match[1]) * FACTORS[unit];
  return Number.isFinite(points) ? points : undefined;
}

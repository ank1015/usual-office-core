// The numbers of a chart's value axes: a range widened to round ends, and the ticks on it at a
// round step (1, 2, 2.5 or 5 times a power of ten), as Sheets draws them.

export type NiceScale = { min: number; max: number; step: number; ticks: number[] };

/** The round step that cuts `span` into about `count` parts. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / magnitude;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return nice * magnitude;
}

/** Rounds away the binary noise of `n × step` (0.30000000000000004). */
function clean(value: number, step: number) {
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 2);
  const rounded = Number(value.toFixed(Math.min(20, decimals)));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * The axis for values from `low` to `high`: its ends on the step, about `count` ticks (never
 * fewer than two). Equal ends are widened, around zero when `zero` (the default) asks for it.
 */
export function niceScale(low: number, high: number, count = 5, zero = true): NiceScale {
  let min = Math.min(low, high);
  let max = Math.max(low, high);
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0;
    max = 1;
  }
  if (zero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  if (min === max) {
    if (min === 0) max = 1;
    else if (min > 0) {
      min = zero ? 0 : min - Math.abs(min) / 2;
      max += zero ? 0 : Math.abs(max) / 2;
    } else {
      min -= zero ? 0 : Math.abs(min) / 2;
      max = zero ? 0 : max + Math.abs(max) / 2;
    }
  }
  const step = niceStep(max - min, count);
  const start = Math.floor(min / step + 1e-9) * step;
  const end = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let i = 0; start + i * step <= end + step / 2; i++)
    ticks.push(clean(start + i * step, step));
  return { min: clean(start, step), max: clean(end, step), step, ticks };
}

/** Maps a domain onto a range of pixels, linearly. */
export function linear(domain: [number, number], range: [number, number]) {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  return (value: number) => r0 + ((value - d0) / span) * (r1 - r0);
}

/** How many ticks an axis of that many pixels has room for: one about every 50 pixels. */
export function tickCount(pixels: number) {
  return Math.max(2, Math.min(10, Math.floor(pixels / 50)));
}

/** Whether a line chart's axis should start at zero: when its values are not far from it. */
export function lineStartsAtZero(min: number, max: number) {
  if (min <= 0 && max >= 0) return true;
  const near = Math.min(Math.abs(min), Math.abs(max));
  const far = Math.max(Math.abs(min), Math.abs(max));
  return near <= far / 2;
}

/** A value axis as drawn: its ends, its major and minor ticks, and whether it is a log scale. */
export type AxisScale = NiceScale & { minor: number[]; log: boolean };

export type AxisChoices = {
  /** About how many ticks. */
  count: number;
  /** Whether a linear axis takes in zero. */
  zero: boolean;
  /** Its ends, when set. */
  min?: number | undefined;
  max?: number | undefined;
  log?: boolean | undefined;
  /** Minor ticks between two major ones; none when 0. */
  minorCount?: number | undefined;
  majorUnit?: number | undefined;
  minorUnit?: number | undefined;
};

const EPSILON = 1e-9;

function between(ticks: number[], count: number, log: boolean) {
  if (count <= 0) return [];
  const minor: number[] = [];
  for (let i = 0; i + 1 < ticks.length; i++) {
    const [a, b] = [ticks[i] ?? 0, ticks[i + 1] ?? 0];
    for (let k = 1; k <= count; k++) {
      const t = k / (count + 1);
      minor.push(
        log ? 10 ** (Math.log10(a) + t * (Math.log10(b) - Math.log10(a))) : a + t * (b - a),
      );
    }
  }
  return minor;
}

/**
 * The axis for values from `low` to `high` with the chart editor's choices: ends given or
 * round, linear or powers of ten apart.
 */
export function valueScale(low: number, high: number, choices: AxisChoices): AxisScale {
  const minorCount = choices.minorCount ?? 0;
  if (choices.log) {
    // Only values above zero have a place on a log scale.
    const lo = low > 0 ? low : high > 0 ? Math.min(high, 1) : 1;
    const hi = high > 0 ? high : 10;
    let min = choices.min ?? 10 ** Math.floor(Math.log10(lo) + EPSILON);
    let max = choices.max ?? 10 ** Math.ceil(Math.log10(hi) - EPSILON);
    if (max <= min) max = min * 10;
    if (!(min > 0)) min = max / 10;
    const ticks: number[] = [];
    for (
      let e = Math.ceil(Math.log10(min) - EPSILON);
      e <= Math.floor(Math.log10(max) + EPSILON);
      e++
    )
      ticks.push(Number((10 ** e).toPrecision(12)));
    return { min, max, step: 10, ticks, minor: between(ticks, minorCount, true), log: true };
  }
  const { min: given, max: givenMax } = choices;
  let scale: NiceScale;
  if (given === undefined && givenMax === undefined) {
    scale = niceScale(low, high, choices.count, choices.zero);
  } else {
    // The end not given is the round one the data would have; the ticks are round numbers
    // between the two.
    const round = niceScale(
      Math.min(low, given ?? low, givenMax ?? low),
      Math.max(high, given ?? high, givenMax ?? high),
      choices.count,
      choices.zero,
    );
    const min = given ?? Math.min(round.min, (givenMax ?? 0) - round.step);
    let max = givenMax ?? Math.max(round.max, min + round.step);
    if (max <= min) max = min + round.step;
    const step = niceStep(max - min, choices.count);
    const ticks: number[] = [];
    for (let i = Math.ceil(min / step - EPSILON); i * step <= max + step * EPSILON; i++)
      ticks.push(clean(i * step, step));
    scale = { min, max, step, ticks };
  }
  const { min, max } = scale;
  const major = choices.majorUnit;
  const minor = choices.minorUnit;
  if (major && major > 0 && (max - min) / major < 300) {
    scale = { min, max, step: major, ticks: unitTicks(min, max, major) };
  }
  const minors =
    minor && minor > 0 && (max - min) / minor < 500
      ? unitTicks(min, max, minor).filter((value) => !scale.ticks.includes(value))
      : between(scale.ticks, minorCount, false);
  return { ...scale, minor: minors, log: false };
}

function unitTicks(min: number, max: number, unit: number) {
  const first = Math.ceil(min / unit - EPSILON) * unit;
  const count = Math.floor((max - first) / unit + EPSILON) + 1;
  return Array.from({ length: Math.max(0, count) }, (_, index) =>
    clean(first + index * unit, unit),
  );
}

/** Where a value is along an axis drawn from `start` (its minimum) to `end` pixels. */
export function project(scale: AxisScale, start: number, end: number) {
  if (scale.log) {
    const at = linear([Math.log10(scale.min), Math.log10(scale.max)], [start, end]);
    return (value: number) => at(Math.log10(Math.max(value, scale.min / 1e6)));
  }
  return linear([scale.min, scale.max], [start, end]);
}

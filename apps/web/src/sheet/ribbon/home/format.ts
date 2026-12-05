export const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
export const MIN_SIZE = 1;
export const MAX_SIZE = 400;
/** Past the list, Grow and Shrink step by ten, as Excel's do. */
const STEP_PAST_LIST = 10;

/** A list of font sizes and the largest one may type: Excel's, or Word's (`doc/fontSize.ts`). */
export type SizeScale = { sizes: readonly number[]; max: number };
const EXCEL_SIZES: SizeScale = { sizes: SIZES, max: MAX_SIZE };

/** The size after `size`, going up or down: the next in the list, then on by tens. */
export function stepSize(size: number, direction: 1 | -1, scale = EXCEL_SIZES): number {
  const { sizes, max } = scale;
  const first = sizes[0] ?? MIN_SIZE;
  const last = sizes.at(-1) ?? max;
  if (direction === 1) {
    if (size < first) return Math.min(first, Math.floor(size) + 1);
    const next = sizes.find((s) => s > size);
    if (next !== undefined) return next;
    return Math.min(max, (Math.floor(size / STEP_PAST_LIST) + 1) * STEP_PAST_LIST);
  }
  if (size <= first) return Math.max(MIN_SIZE, Math.ceil(size) - 1);
  if (size > last) return Math.max(last, (Math.ceil(size / STEP_PAST_LIST) - 1) * STEP_PAST_LIST);
  return sizes.findLast((s) => s < size) ?? first;
}

/** A size a person typed, when it is one: a number of points from 1 to the scale's largest. */
export function parseSize(text: string, scale = EXCEL_SIZES): number | undefined {
  const trimmed = text.trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(trimmed)) return undefined;
  const size = Number(trimmed);
  return size >= MIN_SIZE && size <= scale.max ? size : undefined;
}

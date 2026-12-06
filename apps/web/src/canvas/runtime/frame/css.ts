// Reading computed CSS values: pure string work, apart from the DOM, so it is tested alone.

/** A computed length or number to two decimals; 0 when it is not a number. */
export function px(value: string | null | undefined): number {
  const n = Number.parseFloat(value ?? '');
  return Number.isFinite(n) ? round2(n) : 0;
}

export function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/** The six numbers of a computed `matrix(…)`, or null for `none` and any other form. */
export function matrixOf(transform: string): number[] | null {
  const m = /^matrix\(([^)]+)\)$/.exec(transform.trim());
  if (!m?.[1]) return null;
  const parts = m[1].split(',').map(Number.parseFloat);
  return parts.length === 6 && parts.every(Number.isFinite) ? parts : null;
}

/** The alpha of a computed colour. */
export function alphaOf(color: string): number {
  if (!color || color === 'transparent') return 0;
  const slash = /\/\s*([\d.]+)(%?)\s*\)\s*$/.exec(color);
  if (slash?.[1]) return Number.parseFloat(slash[1]) / (slash[2] ? 100 : 1);
  const legacy = /^rgba\(([^)]*)\)$/.exec(color);
  const parts = legacy?.[1]?.split(',');
  if (parts?.[3] !== undefined) return Number.parseFloat(parts[3]);
  return 1;
}

/** `Ndeg` (or `none`) as degrees, or null for any other rotate value. */
export function rotateDegrees(rotate: string): number | null {
  if (rotate === 'none' || rotate === '') return 0;
  const m = /^(-?[\d.]+(?:e-?\d+)?)deg$/.exec(rotate.trim());
  return m?.[1] ? Number.parseFloat(m[1]) : null;
}

/** The computed `scale` as one or more numbers. */
export function scaleValues(scale: string): number[] {
  return scale === 'none' || scale === ''
    ? [1, 1]
    : scale.trim().split(/\s+/).map(Number.parseFloat);
}

/**
 * The logical properties that can name the same box side as a physical one: which one does
 * depends on the writing mode, so every candidate counts (CANVAS-EDIT-019).
 */
export function logicalNames(name: string): string[] {
  let m: RegExpExecArray | null;
  if ((m = /^(min-|max-)?(width|height)$/.exec(name))) {
    const prefix = m[1] ?? '';
    return [prefix + 'inline-size', prefix + 'block-size'];
  }
  if ((m = /^(margin|padding)-(top|right|bottom|left)$/.exec(name))) {
    const box = m[1] ?? '';
    return ['block-start', 'block-end', 'inline-start', 'inline-end'].map(
      (side) => `${box}-${side}`,
    );
  }
  if ((m = /^border-(top|right|bottom|left)-(width|style|color)$/.exec(name))) {
    const part = m[2] ?? '';
    return ['block-start', 'block-end', 'inline-start', 'inline-end'].map(
      (side) => `border-${side}-${part}`,
    );
  }
  if (/^(top|right|bottom|left)$/.test(name)) {
    return ['inset-block-start', 'inset-block-end', 'inset-inline-start', 'inset-inline-end'];
  }
  if (/^border-(top|bottom)-(left|right)-radius$/.test(name)) {
    return ['start-start', 'start-end', 'end-start', 'end-end'].map(
      (corner) => `border-${corner}-radius`,
    );
  }
  return [];
}

/** `flow-start` and `flow-end` read as `flex-start` and `flex-end` (CANVAS-EDIT-005). */
export function flexAlignment(value: string): string {
  return value.replace(/flow-(start|end)/, 'flex-$1');
}

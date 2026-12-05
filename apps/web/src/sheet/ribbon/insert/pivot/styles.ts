import type { CSSProperties } from 'react';
import type { TableStylePreset } from '@usual-office/core/sheets';
import { presetColor } from '../../../table/tableStyles.ts';

export const families = ['light', 'medium', 'dark'] as const;
export function pivotStyle(
  style: TableStylePreset = { family: 'light', index: 16 },
): CSSProperties {
  const color = presetColor({ ...style, index: 1 + ((style.index - 1) % 7) });
  const block = Math.floor((style.index - 1) / 7);
  const dark = style.family === 'dark';
  const medium = style.family === 'medium';
  const mix = (percent: number) => `color-mix(in srgb, ${color} ${percent}%, white)`;
  return {
    '--pivot-head': dark ? color : medium ? mix(42 + block * 10) : mix(9 + block * 5),
    '--pivot-ink': dark ? '#fff' : '#000',
    '--pivot-rule': mix(42 + block * 10),
    '--pivot-band': mix(9 + block * 5),
    '--pivot-label': medium ? mix(18) : dark ? mix(42) : 'transparent',
  } as CSSProperties;
}

import { describe, expect, it } from 'vitest';

import { familiesIn, rangeCovers } from './fontFaces.ts';

describe('CANVAS-IO-007: the families a frame names', () => {
  it('reads font-family lists, quoted in attributes, and the font shorthand', () => {
    expect(
      familiesIn(
        `<p style="font-family: &quot;Space Mono&quot;, monospace">a</p>` +
          `<style>h1 { font: italic 700 16px/1.5 'Press Start 2P', serif } b { font-family: Inter !important }</style>`,
      ),
    ).toEqual(['Space Mono', 'Press Start 2P', 'Inter']);
  });
  it('leaves out generic families and variables', () => {
    expect(familiesIn('<p style="font-family: var(--body), sans-serif">a</p>')).toEqual([]);
  });
});

describe('CANVAS-IO-007: a face is carried only for characters the frame has', () => {
  it('matches ranges, single points and wildcards', () => {
    expect(rangeCovers('U+0000-00FF, U+0131', new Set([0x41]))).toBe(true);
    expect(rangeCovers('U+0400-045F', new Set([0x41]))).toBe(false);
    expect(rangeCovers('U+4??', new Set([0x430]))).toBe(true);
  });
});

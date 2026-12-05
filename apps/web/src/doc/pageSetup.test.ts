import { describe, expect, test } from 'vitest';

import {
  changesPage,
  MARGIN_PRESETS,
  marginsFit,
  orientPaper,
  PAPER_PRESETS,
  sameMargins,
  samePaper,
} from './pageSetup.ts';
import { LETTER } from './pages.ts';

describe('[DOCS-LAYOUT-001] paper', () => {
  test('presets have Word’s dimensions', () => {
    expect(MARGIN_PRESETS.map(({ margins }) => margins)).toEqual([
      { top: 72, bottom: 72, left: 72, right: 72 },
      { top: 36, bottom: 36, left: 36, right: 36 },
      { top: 72, bottom: 72, left: 54, right: 54 },
      { top: 72, bottom: 72, left: 144, right: 144 },
    ]);
    expect(
      PAPER_PRESETS.map(({ width, height }) => [Math.round(width), Math.round(height)]),
    ).toEqual([
      [612, 792],
      [612, 1008],
      [522, 756],
      [595, 842],
      [420, 595],
      [792, 1224],
    ]);
  });

  test('orientation swaps the edges and a rounded, imported A4 still matches', () => {
    expect(orientPaper(LETTER, true)).toEqual({ width: 792, height: 612 });
    expect(orientPaper({ width: 792, height: 612 }, false)).toEqual({ width: 612, height: 792 });
    const a4 = PAPER_PRESETS.find(({ label }) => label === 'A4');
    if (a4 === undefined) throw new Error('Missing A4 preset');
    expect(samePaper({ width: 595.3, height: 841.9 }, a4)).toBe(true);
    expect(samePaper(LETTER, a4)).toBe(false);
  });

  test('custom margins must leave one inch of usable paper in both dimensions', () => {
    const margins = { left: 270, right: 270, top: 360, bottom: 360 };
    expect(marginsFit(LETTER, margins)).toBe(true);
    expect(marginsFit(LETTER, { ...margins, right: 270.01 })).toBe(false);
    expect(marginsFit(LETTER, { ...margins, top: 361 })).toBe(false);
    expect(marginsFit(LETTER, { ...margins, top: -1 })).toBe(false);
    expect(marginsFit(LETTER, { ...margins, left: NaN })).toBe(false);
    expect(sameMargins(margins, LETTER.margins)).toBe(false);
  });
});

test('[DOCS-LAYOUT-001] reapplying the current settings leaves history alone', () => {
  expect(
    changesPage(LETTER, {
      width: LETTER.width,
      margins: { ...LETTER.margins },
      color: null,
      border: null,
    }),
  ).toBe(false);
  expect(changesPage(LETTER, { color: '#123456' })).toBe(true);
  const colored = { ...LETTER, color: '#ABCDEF' };
  expect(changesPage(colored, { color: '#abcdef' })).toBe(false);
  expect(changesPage(colored, { color: null })).toBe(true);
});

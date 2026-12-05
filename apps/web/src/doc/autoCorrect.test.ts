import type { Run } from '@usual-office/core';
import { expect, test } from 'vitest';
import { autoCorrect } from './autoCorrect.ts';
import { caretAt, lengthOf } from './model.ts';

function correction(runs: Run[], input: string) {
  const paragraph = { id: 'p', style: 'Normal', runs };
  const at = lengthOf(paragraph);
  const place = { paragraph: paragraph.id, at };
  return autoCorrect(
    paragraph,
    place,
    input,
    caretAt({ ...place, at: at + input.length }),
    undefined,
    true,
  );
}

test('[DOCS-AUTO-001] closing a pair of quotes uses the closing mark', () => {
  expect(correction([{ text: '“', bold: true }], '"')).toEqual({
    ops: [
      { type: 'deleteText', paragraph: 'p', from: 1, to: 2 },
      { type: 'insertText', paragraph: 'p', at: 1, text: '”', marks: { bold: true } },
    ],
    selection: caretAt({ paragraph: 'p', at: 2 }),
  });
});

test('[DOCS-AUTO-001] case correction preserves valid UTF-16 offsets and marks', () => {
  expect(correction([{ text: '𐐷', italic: true }, { text: 'word' }], ' ')).toEqual({
    ops: [
      { type: 'deleteText', paragraph: 'p', from: 0, to: 2 },
      { type: 'insertText', paragraph: 'p', at: 0, text: '𐐏', marks: { italic: true } },
    ],
    selection: caretAt({ paragraph: 'p', at: 7 }),
  });
});

test.each([
  ['---', 'single'],
  ['===', 'double'],
  ['___', 'single'],
  ['***', 'dotted'],
  ['~~~', 'wave'],
  ['###', 'thinThickThinSmallGap'],
])('[DOCS-AUTO-002] Enter after %s creates a %s paragraph border', (text, style) => {
  const p = { id: 'p', style: 'Normal', runs: [{ text }] };
  expect(
    autoCorrect(
      p,
      { paragraph: 'p', at: 3 },
      undefined,
      caretAt({ paragraph: 'next', at: 0 }),
      undefined,
      true,
    )?.ops,
  ).toEqual([
    { type: 'deleteText', paragraph: 'p', from: 0, to: 3 },
    {
      type: 'setParagraph',
      paragraph: 'p',
      settings: { borders: { bottom: expect.objectContaining({ style }) } },
    },
  ]);
});

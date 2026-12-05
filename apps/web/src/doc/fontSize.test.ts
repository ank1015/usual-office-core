import { expect, test } from 'vitest';

import { fontBoxText, parseDocSize, stepDocSize } from './fontSize.ts';

test('the Font box names the theme’s fonts as Word does, and is blank for several', () => {
  expect(fontBoxText('Calibri')).toBe('Calibri (Body)');
  expect(fontBoxText('Calibri Light')).toBe('Calibri Light (Headings)');
  expect(fontBoxText('Georgia')).toBe('Georgia');
  expect(fontBoxText(undefined)).toBe('');
});

test('Increase and Decrease Font Size step through Word’s list, 10.5 in it', () => {
  expect(stepDocSize(10, 1)).toBe(10.5);
  expect(stepDocSize(10.5, 1)).toBe(11);
  expect(stepDocSize(11, 1)).toBe(12);
  expect(stepDocSize(11, -1)).toBe(10.5);
  expect(stepDocSize(10.5, -1)).toBe(10);
  expect(stepDocSize(28, 1)).toBe(36);
  expect(stepDocSize(36, -1)).toBe(28);
});

test('a size between two of the list goes to the next one', () => {
  expect(stepDocSize(13, 1)).toBe(14);
  expect(stepDocSize(13, -1)).toBe(12);
  expect(stepDocSize(10.25, 1)).toBe(10.5);
});

test('past 72 sizes step by ten up to 1638, and under 8 by one down to 1', () => {
  expect(stepDocSize(72, 1)).toBe(80);
  expect(stepDocSize(80, -1)).toBe(72);
  expect(stepDocSize(1630, 1)).toBe(1638);
  expect(stepDocSize(1638, 1)).toBe(1638);
  expect(stepDocSize(1638, -1)).toBe(1630);
  expect(stepDocSize(8, -1)).toBe(7);
  expect(stepDocSize(7, 1)).toBe(8);
  expect(stepDocSize(1, -1)).toBe(1);
});

test('[DOCS-FONT-006] typed sizes clamp to 1–1638 points and accept half points', () => {
  expect(parseDocSize('11')).toBe(11);
  expect(parseDocSize(' 10.5 ')).toBe(10.5);
  expect(parseDocSize('1638')).toBe(1638);
  expect(parseDocSize('2000')).toBe(1638);
  expect(parseDocSize('0')).toBe(1);
  expect(parseDocSize('0.5')).toBe(1);
  expect(parseDocSize('big')).toBeUndefined();
});

import { expect, test } from 'vitest';

import { stepSize } from './format.ts';

test('Grow Font and Shrink Font step through Excel’s list, from a size between to the next', () => {
  expect(stepSize(11, 1)).toBe(12);
  expect(stepSize(12, 1)).toBe(14);
  expect(stepSize(28, 1)).toBe(36);
  expect(stepSize(13, 1)).toBe(14);
  expect(stepSize(13, -1)).toBe(12);
  expect(stepSize(10.5, 1)).toBe(11);
  expect(stepSize(10.5, -1)).toBe(10);
  expect(stepSize(14, -1)).toBe(12);
});

test('past the list, sizes step by ten up to 400, and below it by one down to 1', () => {
  expect(stepSize(72, 1)).toBe(80);
  expect(stepSize(75, 1)).toBe(80);
  expect(stepSize(80, -1)).toBe(72);
  expect(stepSize(75, -1)).toBe(72);
  expect(stepSize(395, 1)).toBe(400);
  expect(stepSize(400, 1)).toBe(400);
  expect(stepSize(400, -1)).toBe(390);
  expect(stepSize(8, -1)).toBe(7);
  expect(stepSize(7, 1)).toBe(8);
  expect(stepSize(6.5, 1)).toBe(7);
  expect(stepSize(1, -1)).toBe(1);
});

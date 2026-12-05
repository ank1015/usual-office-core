import { expect, test } from 'vitest';

import { LETTER, pageAt, pageStatus, pageTop, pixels } from './pages.ts';

test('Letter is 816 × 1056 pixels at 100%, its margins 96', () => {
  expect(pixels(LETTER.width)).toBe(816);
  expect(pixels(LETTER.height)).toBe(1056);
  expect(pixels(LETTER.margins.left)).toBe(96);
});

test('pages are one under the other, 16 pixels apart', () => {
  expect(pageTop(0)).toBe(0);
  expect(pageTop(1)).toBe(1072);
  expect(pageTop(2)).toBe(2144);
});

test('a place is on the page it is in, or before whose gap it is', () => {
  expect(pageAt(0, 3)).toBe(0);
  expect(pageAt(1055, 3)).toBe(0);
  expect(pageAt(1060, 3)).toBe(0);
  expect(pageAt(1072, 3)).toBe(1);
  expect(pageAt(2200, 3)).toBe(2);
});

test('a place above the first page or below the last is on them', () => {
  expect(pageAt(-40, 3)).toBe(0);
  expect(pageAt(99_999, 3)).toBe(2);
  expect(pageAt(500, 0)).toBe(0);
});

test('the status bar says the page of all of them', () => {
  expect(pageStatus(1, 1)).toBe('Page 1 of 1');
  expect(pageStatus(2, 5)).toBe('Page 2 of 5');
});

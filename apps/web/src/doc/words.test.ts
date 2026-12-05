import { expect, test } from 'vitest';

import { countWords, wordStatus } from './words.ts';

test('a word is what is between spaces', () => {
  expect(countWords('')).toBe(0);
  expect(countWords('   ')).toBe(0);
  expect(countWords('one')).toBe(1);
  expect(countWords('one two  three ')).toBe(3);
  expect(countWords('  led and trailed  ')).toBe(3);
});

test('what is not a space is part of a word: punctuation, numbers, joined words', () => {
  expect(countWords('Hello, world!')).toBe(2);
  expect(countWords('well-known e.g. 3.14')).toBe(3);
  expect(countWords('— dash')).toBe(2);
  expect(countWords('café naïve')).toBe(2);
});

test('paragraphs on lines of their own, tabs and no-break spaces split words too', () => {
  expect(countWords('one\ntwo\n\nthree')).toBe(3);
  expect(countWords('a\tb')).toBe(2);
  expect(countWords('a b')).toBe(2);
});

test('the status bar says the words, and how many are selected', () => {
  expect(wordStatus(0)).toBe('0 words');
  expect(wordStatus(1)).toBe('1 word');
  expect(wordStatus(12)).toBe('12 words');
  expect(wordStatus(12, 3)).toBe('3 of 12 words');
  expect(wordStatus(12, 0)).toBe('0 of 12 words');
});

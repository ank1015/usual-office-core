import { expect, test } from 'vitest';

import { NUMBER_FORMATS, numberLabel } from './lists.ts';

test('the Numbering Library’s tiles count 1, 2, 3 in each format', () => {
  expect(NUMBER_FORMATS.map((format) => numberLabel(format, 3))).toEqual([
    'III.',
    'C.',
    '3.',
    'c.',
    'iii.',
    'III)',
    'C)',
    '3)',
    'c)',
    'iii)',
    '(III)',
    '(C)',
    '(3)',
    '(c)',
    '(iii)',
  ]);
});

test('letters go on past z as Word’s do, and Roman numbers past three', () => {
  expect(numberLabel('a.', 26)).toBe('z.');
  expect(numberLabel('a.', 27)).toBe('aa.');
  expect(numberLabel('A)', 28)).toBe('BB)');
  expect(numberLabel('i.', 4)).toBe('iv.');
  expect(numberLabel('I.', 1994)).toBe('MCMXCIV.');
});

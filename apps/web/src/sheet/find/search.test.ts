import type { CellView } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { makeMatcher, type Matcher, PLAIN, sheetMatches, step } from './search.ts';

const text = (row: number, col: number, input: string): CellView => ({
  row,
  col,
  input,
  value: { type: 'text', value: input.replace(/^'/, '') },
  display: input.replace(/^'/, ''),
});

function matcher(options: Partial<Parameters<typeof makeMatcher>[0]>): Matcher {
  const made = makeMatcher({ query: '', ...PLAIN, ...options });
  if (made === undefined || 'error' in made) throw new Error('No matcher');
  return made;
}

test('plain finding ignores case and finds numbers by what they show', () => {
  const cells: CellView[] = [
    text(0, 0, 'Apple'),
    { row: 0, col: 1, input: '1.50', value: { type: 'number', value: 1.5 }, display: '1.5' },
    { row: 1, col: 0, input: '=A1', value: { type: 'text', value: 'Apple' }, display: 'Apple' },
  ];
  expect(sheetMatches('s', cells, matcher({ query: 'apple' })).map((m) => m.col)).toEqual([0, 0]);
  expect(sheetMatches('s', cells, matcher({ query: '1.5' }))).toHaveLength(1);
  expect(sheetMatches('s', cells, matcher({ query: '1.50' }))).toHaveLength(0);
  expect(sheetMatches('s', cells, matcher({ query: 'a1', formulas: true }))).toHaveLength(1);
  expect(makeMatcher({ query: '', ...PLAIN })).toBeUndefined();
  expect(makeMatcher({ query: '(', ...PLAIN, regex: true })).toEqual({
    error: 'Invalid regular expression: (',
  });
});

test('replacing keeps formulas unless searching within them, and $ as typed', () => {
  const formula: CellView = {
    row: 0,
    col: 0,
    input: '="cat"',
    value: { type: 'text', value: 'cat' },
    display: 'cat',
  };
  expect(matcher({ query: 'cat' }).replace(formula, 'dog')).toBeUndefined();
  expect(matcher({ query: 'cat', formulas: true }).replace(formula, 'dog')).toBe('="dog"');
  expect(matcher({ query: 'cat' }).replace(text(0, 0, 'Cat cat'), '$1')).toBe('$1 $1');
  expect(matcher({ query: 'cat', matchCase: true }).replace(text(0, 0, 'Cat cat'), 'x')).toBe(
    'Cat x',
  );
  expect(matcher({ query: '(c)at', regex: true }).replace(text(0, 0, 'cat'), '$1ow')).toBe('cow');
  expect(matcher({ query: 'cat', entireCell: true }).replace(text(0, 0, 'cats'), 'x')).toBe(
    undefined,
  );
  expect(matcher({ query: '1' }).replace(text(0, 0, "'123"), '9')).toBe("'923");
});

test('stepping goes round, by sheet, row then column', () => {
  const places = [
    { sheet: 0, row: 2, col: 0 },
    { sheet: 0, row: 2, col: 3 },
    { sheet: 1, row: 0, col: 0 },
  ];
  expect(step(places, { sheet: 0, row: 2, col: 0 }, 1)).toBe(1);
  expect(step(places, { sheet: 0, row: 2, col: 0 }, 1, true)).toBe(0);
  expect(step(places, { sheet: 1, row: 5, col: 0 }, 1)).toBe(0);
  expect(step(places, { sheet: 0, row: 0, col: 0 }, -1)).toBe(2);
  expect(step([], { sheet: 0, row: 0, col: 0 }, 1)).toBe(-1);
});

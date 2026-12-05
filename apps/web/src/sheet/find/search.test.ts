import type { CellView } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { cellSubject, type FindOptions, makeMatcher, type Matcher, step } from './search.ts';

const text = (input: string): CellView => ({
  row: 0,
  col: 0,
  input,
  value: { type: 'text', value: input.replace(/^'/, '') },
  display: input.replace(/^'/, ''),
});

const defaults: FindOptions = {
  query: '',
  matchCase: false,
  entireCell: false,
  regex: false,
  lookIn: 'values',
};

function matcher(options: Partial<FindOptions>): Matcher {
  const made = makeMatcher({ ...defaults, ...options });
  if (made === undefined || 'error' in made) throw new Error('No matcher');
  return made;
}

test('SHEETS-FIND-002: values, formulas and regex use their own search text', () => {
  const number: CellView = {
    row: 0,
    col: 1,
    input: '1.50',
    value: { type: 'number', value: 1.5 },
    display: '1.5',
  };
  const formula = { ...text('Apple'), input: '=A1' };
  expect(matcher({ query: 'apple' }).test(cellSubject(formula, 'values'))).toBe(true);
  expect(matcher({ query: 'a1' }).test(cellSubject(formula, 'formulas'))).toBe(true);
  expect(matcher({ query: '1.50' }).test(cellSubject(number, 'values'))).toBe(false);
  expect(makeMatcher(defaults)).toBeUndefined();
  expect(makeMatcher({ ...defaults, query: '(', regex: true })).toEqual({
    error: 'Invalid regular expression: (',
  });
});

test('SHEETS-FIND-002: Excel wildcards can be escaped and combine with the search options', () => {
  expect(matcher({ query: '?lde*' }).test('Elder')).toBe(true);
  expect(matcher({ query: 'sm?th', entireCell: true }).test('Smiths')).toBe(false);
  expect(matcher({ query: 'sm?th', matchCase: true }).test('Smith')).toBe(false);
  expect(matcher({ query: 'a?b', entireCell: true }).test('a💚b')).toBe(true);
  expect(matcher({ query: 'a?b', entireCell: true }).test('a\nb')).toBe(true);
  expect(matcher({ query: 'sm*', entireCell: true }).test('sm')).toBe(true);
  expect(matcher({ query: '~?~*~~' }).test('?*~')).toBe(true);
  expect(matcher({ query: 'a~b' }).test('a~b')).toBe(true);
  expect(matcher({ query: 'foo', entireCell: true }).test('foo\n')).toBe(false);
  expect(matcher({ query: '\\?', regex: true }).test('?')).toBe(true);
});

test('SHEETS-FIND-002: replacing preserves formula and text semantics', () => {
  const formula = { ...text('cat'), input: '="cat"' };
  expect(matcher({ query: 'cat' }).replace(formula, 'dog')).toBeUndefined();
  expect(matcher({ query: 'cat', lookIn: 'formulas' }).replace(formula, 'dog')).toBe('="dog"');
  expect(matcher({ query: 'cat' }).replace(text('Cat cat'), '$1')).toBe('$1 $1');
  expect(matcher({ query: 'cat', matchCase: true }).replace(text('Cat cat'), 'x')).toBe('Cat x');
  expect(matcher({ query: '(c)at', regex: true }).replace(text('cat'), '$1ow')).toBe('cow');
  expect(matcher({ query: 'cat', entireCell: true }).replace(text('cats'), 'x')).toBeUndefined();
  expect(matcher({ query: '1' }).replace(text("'123"), '9')).toBe("'923");
  expect(matcher({ query: '*' }).replace(text('abc'), 'x')).toBe('x');
  expect(matcher({ query: '~*' }).replace(text('a*b'), '-')).toBe('a-b');
  expect(matcher({ query: 'a*b*c' }).replace(text('1aabbcc2'), 'x')).toBe('1x2');
  expect(matcher({ query: '*a'.repeat(20) + '*b' }).test('a'.repeat(1_000))).toBe(false);
});

test('SHEETS-FIND-002: stepping wraps by sheet and compares cells by the chosen axis', () => {
  const top = { sheet: 0, row: 0, col: 1 };
  const bottom = { sheet: 0, row: 1, col: 0 };
  const onNext = { sheet: 1, row: 0, col: 0 };
  expect(step([top, bottom, onNext], top, 1, 'rows')).toBe(1);
  expect(step([bottom, top, onNext], top, 1, 'columns')).toBe(2);
  expect(step([bottom, top, onNext], onNext, 1, 'columns')).toBe(0);
  expect(step([bottom, top, onNext], bottom, -1, 'columns')).toBe(2);
  expect(step([], bottom, 1, 'rows')).toBe(-1);
});

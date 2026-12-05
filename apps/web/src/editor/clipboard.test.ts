import { test, expect } from 'vitest';
import { fromTsv } from './clipboard.ts';
test('is read back, quotes undone and a last line break ignored', () => {
  expect(fromTsv('a\tb\r\nc\t\n')).toEqual([
    ['a', 'b'],
    ['c', ''],
  ]);
  expect(fromTsv('"two\nlines"\t"a ""quote"""')).toEqual([['two\nlines', 'a "quote"']]);
});

test('a cell that only starts with a quote is not quoted', () => {
  expect(fromTsv('"hello" world\tnext')).toEqual([['"hello" world', 'next']]);
  expect(fromTsv('"open')).toEqual([['"open']]);
});

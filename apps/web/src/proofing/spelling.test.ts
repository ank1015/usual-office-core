import { expect, test } from 'vitest';
import { suggestions } from './spelling.ts';

test('SHEETS-REVIEW-010 ranks common missing-letter and transposition corrections before obscure words', () => {
  expect(suggestions('Soth')[0]).toBe('South');
  expect(suggestions('recieve')[0]).toBe('receive');
});

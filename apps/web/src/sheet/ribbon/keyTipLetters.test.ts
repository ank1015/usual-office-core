// A7, SHEETS-RIBBON-011
import { expect, test } from 'vitest';
import { allocateKeyTips, matchKeyTip } from './keyTipLetters.ts';

test('known tips reserve their full sequences before other controls get a letter', () => {
  const output = allocateKeyTips([
    { label: 'Help', preferred: 'Y1' },
    { label: 'Year' },
    { label: 'Home', preferred: 'H' },
    { label: 'Freeze First Column' },
  ]);
  expect(output).toEqual(['Y1', 'E', 'H', 'FFC']);
  expect(
    matchKeyTip(
      output.map((key) => ({ key })),
      'Y',
    ),
  ).toEqual({
    match: undefined,
    pending: true,
  });
});

test('every item in a large gallery gets a reachable, unambiguous sequence', () => {
  const output = allocateKeyTips(
    Array.from({ length: 144 }, (_, i) => ({ label: `Light ${i + 1}` })),
  );
  expect(output).not.toContain('');
  expect(new Set(output).size).toBe(144);
  expect(
    output.some((tip, index) =>
      output.some((other, candidate) => candidate !== index && other.startsWith(tip)),
    ),
  ).toBe(false);
});

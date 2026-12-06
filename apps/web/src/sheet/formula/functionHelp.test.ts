import { functionCatalog } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { argumentsOf } from '../ribbon/formulas/functions.ts';
import { syntaxParts } from './catalog.ts';
import { argumentHelp } from './functionHelp.ts';

// The function help lists every argument, the one being typed highlighted, as Excel's does:
// each needs its own description, never the first argument's.
test('[SHEETS-FORMULA-037] every argument of every function has help', () => {
  const missing = functionCatalog().flatMap(({ name, syntax }) => {
    const written = syntaxParts(syntax).args.flatMap((arg) =>
      arg.replace(/^\[|\]$/g, '').split(','),
    );
    const boxes = argumentsOf(syntax).fixed.map((a) => a.name);
    return [...written, ...boxes]
      .map((arg) => arg.trim())
      .filter((arg) => arg !== '' && !/^(…|\.\.\.)$/.test(arg))
      .filter((arg) => argumentHelp(name, arg) === undefined)
      .map((arg) => `${name}: ${arg}`);
  });
  expect([...new Set(missing)]).toEqual([]);
});

test('help follows the function, then the argument without its number', () => {
  expect(argumentHelp('SUM', 'number2')).toBe('The number or range of cells to add.');
  expect(argumentHelp('ROUND', 'num_digits')).toMatch(/digits to round to/);
  expect(argumentHelp('TEXTSPLIT', '[row_delimiter]')).toMatch(/splits into rows/);
  expect(argumentHelp('TEXTSPLIT', '[pad_with]')).toMatch(/#N\/A/);
  expect(argumentHelp('BETA.DIST', '[A]')).toMatch(/lower bound/);
  expect(argumentHelp('ADDRESS', '[a1]')).toMatch(/A1 style/);
});

import type { CellView } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import * as dictionary from '../../proofing/spelling.ts';
import { between, single } from '../gridSelection.ts';
import { nextIssue, replaceWord, spellingOrder } from './spellCheck.ts';

function cell(row: number, col: number, input: string, value: CellView['value']): CellView {
  return { row, col, input, value, display: String('value' in value ? value.value : '') };
}

test('[SHEETS-REVIEW-010] check order wraps and handles sparse disjoint selections', () => {
  const word = { type: 'text', value: 'recieve' } as const;
  const cells = [
    cell(0, 0, 'recieve', word),
    cell(0, 1, '="recieve"', word),
    cell(0, 2, '', word),
    cell(1, 0, '12%', { type: 'number', value: 0.12 }),
    cell(12, 2, 'recieve', word),
    cell(1_048_575, 0, 'recieve', word),
  ];
  const start = { row: 12, col: 2 };
  expect(spellingOrder(cells, single(start), [])).toEqual([
    start,
    { row: 1_048_575, col: 0 },
    { row: 0, col: 0 },
  ]);
  expect(
    spellingOrder(
      cells,
      { ...single(start), prior: [between({ row: 0, col: 0 }, { row: 1, col: 2 })] },
      [],
    ),
  ).toEqual([start, { row: 0, col: 0 }]);
});

test('[SHEETS-REVIEW-010] replacing earlier occurrences preserves the cursor and text type', () => {
  const input = "'mispelled mispelled recieve";
  const ignored = new Set<string>();
  const issue = nextIssue([input], { index: 0, offset: 2 }, dictionary, ignored);
  if (!issue) throw new Error('Second misspelling was not found');
  const corrected = replaceWord(input, issue, 'misspelled', dictionary, true);
  expect(corrected.input).toBe("'misspelled misspelled recieve");
  expect(
    nextIssue([corrected.input], { index: 0, offset: corrected.offset }, dictionary, ignored),
  ).toMatchObject({ word: 'recieve' });

  const boolean = nextIssue(['ture'], { index: 0, offset: 0 }, dictionary, ignored);
  if (!boolean) throw new Error('Misspelling of true was not found');
  expect(replaceWord('ture', boolean, 'true', dictionary, false)).toEqual({
    input: "'true",
    offset: 5,
  });
});

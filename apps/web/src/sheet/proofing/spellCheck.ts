import type { CellRef, CellView, Range } from '@usual-office/core/sheets';

import type * as Spelling from '../../proofing/spelling.ts';
import { cellArea, contains, sameRange, type Selection } from '../gridSelection.ts';

export type Dictionary = typeof Spelling;
export type Cursor = { index: number; offset: number };

function compare(a: CellRef, b: CellRef) {
  return a.row - b.row || a.col - b.col;
}

export function spellingInput(cell: CellView | undefined) {
  return cell?.value.type === 'text' && !cell.input.startsWith('=') ? cell.input : '';
}

/** Starts at the active cell and wraps. Walks occupied cells even for a full-row selection. */
export function spellingOrder(cells: CellView[], selection: Selection, merges: Range[]) {
  const { active, last, prior } = selection;
  const ranges = prior.length || !sameRange(last, cellArea(merges, active)) ? [...prior, last] : [];
  const ordered = cells
    .filter(
      (cell) =>
        spellingInput(cell) &&
        (!ranges.length || ranges.some((range) => contains(range, cell.row, cell.col))),
    )
    .map(({ row, col }) => ({ row, col }));
  const start = ordered.findIndex((cell) => compare(cell, active) >= 0);
  return start > 0 ? [...ordered.slice(start), ...ordered.slice(0, start)] : ordered;
}

export type Issue = { index: number; at: number; word: string; input: string };

export function nextIssue(
  inputs: string[],
  { index, offset }: Cursor,
  dictionary: Dictionary,
  ignored: ReadonlySet<string>,
): Issue | undefined {
  for (let i = index; i < inputs.length; i++) {
    const input = inputs[i];
    if (!input) continue;
    const match = dictionary
      .markedWords(input, ignored)
      .find((word) => i > index || word.at >= offset);
    if (match) return { index: i, input, ...match };
  }
}

const noIgnoredWords = new Set<string>();

/** Adjusts the resume point by the length changes of earlier corrections in this cell. */
export function replaceWord(
  input: string,
  issue: Issue,
  suggestion: string,
  dictionary: Dictionary,
  all: boolean,
) {
  const key = dictionary.normalizeWord(issue.word);
  const matches = all
    ? dictionary
        .markedWords(input, noIgnoredWords)
        .filter(({ word }) => dictionary.normalizeWord(word) === key)
    : [issue];
  if (!matches.length) return { input, offset: 0 };

  let corrected = '';
  let start = 0;
  let offset = 0;
  for (const { at, word } of matches) {
    const first = suggestion.charAt(0);
    const replacement = /^[A-Z]/.test(word)
      ? first.toUpperCase() + suggestion.slice(1)
      : first.toLowerCase() + suggestion.slice(1);
    corrected += input.slice(start, at) + replacement;
    start = at + word.length;
    if (at <= issue.at) offset = corrected.length;
  }
  corrected += input.slice(start);
  // Keep a text correction such as "ture" → "true" from becoming a Boolean cell.
  if (/^(true|false)$/i.test(corrected.trim()))
    return { input: "'" + corrected, offset: offset + 1 };
  return { input: corrected, offset };
}

// Finding cells and replacing in them, as Sheets does: by what a cell shows, or by its formula
// when searching within formulas.

import type { CellView, Range, Value } from '@usual-office/core/sheets';

import { contains } from '../gridSelection.ts';

/** What a cell shows, as the grid draws it. */
export function shownText(value: Value): string {
  switch (value.type) {
    case 'number':
      return String(value.value);
    case 'bool':
      return value.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return '';
    case 'error':
    case 'text':
      return value.value;
  }
}

export type FindOptions = {
  query: string;
  matchCase: boolean;
  /** The whole of what is searched must match, not a part. */
  entireCell: boolean;
  regex: boolean;
  /** Formulas are searched by their text, not by what they show; and replaced in. */
  formulas: boolean;
};

export const PLAIN: Omit<FindOptions, 'query'> = {
  matchCase: false,
  entireCell: false,
  regex: false,
  formulas: false,
};

export type Matcher = {
  test: (cell: CellView) => boolean;
  /** The cell's new input, or `undefined` when it is not to change. */
  replace: (cell: CellView, replacement: string) => string | undefined;
};

const isFormula = (cell: CellView) => cell.input.startsWith('=');

function subject(cell: CellView, formulas: boolean) {
  return formulas && isFormula(cell) ? cell.input : cell.display;
}

/**
 * A matcher for the options, `undefined` for an empty query, or the reason a regular expression
 * is not one.
 */
export function makeMatcher(options: FindOptions): Matcher | { error: string } | undefined {
  const { query, matchCase, entireCell, regex, formulas } = options;
  if (query === '') return;
  let source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (entireCell) source = `^(?:${source})$`;
  const flags = matchCase ? 'g' : 'gi';
  let pattern: RegExp;
  try {
    pattern = new RegExp(source, flags);
  } catch {
    return { error: `Invalid regular expression: ${query}` };
  }
  const test = (text: string) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  };
  return {
    test: (cell) => test(subject(cell, formulas)),
    replace: (cell, replacement) => {
      // Sheets replaces in a formula only when searching within formulas; a spilled value has no
      // input to replace in.
      if ((isFormula(cell) && !formulas) || cell.input === '') return;
      const text = subject(cell, formulas);
      if (!test(text)) return;
      // `$1` names a group only in a regular expression search.
      const by = regex ? replacement : replacement.replaceAll('$', '$$$$');
      pattern.lastIndex = 0;
      const next = text.replace(pattern, by);
      // A text typed with a leading apostrophe stays text.
      return cell.value.type === 'text' && cell.input.startsWith("'") ? `'${next}` : next;
    },
  };
}

export type Match = { sheet: string; row: number; col: number };

/** The matching cells of a sheet, by rows then columns, in `range` if given. */
export function sheetMatches(
  sheet: string,
  cells: CellView[],
  matcher: Matcher,
  range?: Range,
): Match[] {
  const found: Match[] = [];
  for (const cell of cells) {
    if (range !== undefined && !contains(range, cell.row, cell.col)) continue;
    if (matcher.test(cell)) found.push({ sheet, row: cell.row, col: cell.col });
  }
  return found;
}

/** Where a cell is in the order of a search: the sheet's place, then its row, then its column. */
export type Place = { sheet: number; row: number; col: number };

function compare(a: Place, b: Place) {
  return a.sheet - b.sheet || a.row - b.row || a.col - b.col;
}

/**
 * The index of the match after `from` (or at it, with `inclusive`), or before it going
 * backwards, wrapping round; `-1` when there are none.
 */
export function step(places: Place[], from: Place, direction: 1 | -1, inclusive = false): number {
  if (places.length === 0) return -1;
  if (direction === 1) {
    const i = places.findIndex(
      (p) => compare(p, from) > 0 || (inclusive && compare(p, from) === 0),
    );
    return i === -1 ? 0 : i;
  }
  const i = places.findLastIndex(
    (p) => compare(p, from) < 0 || (inclusive && compare(p, from) === 0),
  );
  return i === -1 ? places.length - 1 : i;
}

import type { CellView, Range, Workbook } from '@usual-office/core/sheets';

import { isFormula } from '../formula/tokens.ts';
import { contains } from '../gridSelection.ts';
import { cellKey } from '../editor.tsx';

export type LookIn = 'values' | 'formulas' | 'notes' | 'comments';
export type Order = 'rows' | 'columns';

export type FindOptions = {
  query: string;
  matchCase: boolean;
  entireCell: boolean;
  regex: boolean;
  lookIn: LookIn;
};

export type Matcher = {
  test: (text: string) => boolean;
  /** The cell's new input, or `undefined` when it is not to change. */
  replace: (cell: CellView, replacement: string) => string | undefined;
};

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function wildcardParts(query: string) {
  const parts: string[] = [];
  let source = '';
  for (const [token] of query.matchAll(/~[?*~]|\*+|[^]/gu)) {
    if (token.startsWith('*')) {
      parts.push(source);
      source = '';
    } else if (token === '?') {
      source += '[\\s\\S]';
    } else {
      source += escapePattern(token.startsWith('~') && token.length === 2 ? token.slice(1) : token);
    }
  }
  return [...parts, source];
}

const END = '(?![\\s\\S])';

type TextMatcher = {
  test: (text: string) => boolean;
  replace: (text: string, by: string) => string | undefined;
};

/** Find each middle part as early as possible, so multiple stars cannot backtrack over each
 * other. The last star takes as much text as it can, giving a single replacement span. */
function glob(parts: string[], flags: string, entireCell: boolean): TextMatcher {
  const first = new RegExp(`${entireCell ? '^' : ''}${parts[0] ?? ''}`, flags);
  const middle = parts.slice(1, -1).map((part) => new RegExp(part, flags + 'g'));
  const last = new RegExp(`[\\s\\S]*${parts.at(-1) ?? ''}${entireCell ? END : ''}`, flags + 'y');

  function span(text: string) {
    const start = first.exec(text);
    if (!start) return;
    let offset = start.index + start[0].length;
    for (const part of middle) {
      part.lastIndex = offset;
      if (!part.test(text)) return;
      offset = part.lastIndex;
    }
    last.lastIndex = offset;
    if (last.test(text)) return { start: start.index, end: last.lastIndex };
  }

  return {
    test: (text) => span(text) !== undefined,
    replace: (text, by) => {
      const match = span(text);
      if (match) return text.slice(0, match.start) + by + text.slice(match.end);
    },
  };
}

function regular(source: string, flags: string, entireCell: boolean, regex: boolean): TextMatcher {
  const pattern = new RegExp(entireCell ? `^(?:${source})${END}` : source, flags + 'g');
  const test = (text: string) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  };
  return {
    test,
    replace: (text, by) => {
      if (!test(text)) return;
      pattern.lastIndex = 0;
      return regex ? text.replace(pattern, by) : text.replace(pattern, () => by);
    },
  };
}

export function cellSubject(cell: CellView, lookIn: LookIn) {
  if (lookIn === 'formulas') return cell.input.replace(/^'/, '');
  return cell.display;
}

/** Compiles Excel wildcards, or a regular expression when requested. */
export function makeMatcher(options: FindOptions): Matcher | { error: string } | undefined {
  const { query, matchCase, entireCell, regex, lookIn } = options;
  if (query === '') return;
  const parts = regex ? [query] : wildcardParts(query);
  const flags = `${matchCase ? '' : 'i'}${regex ? '' : 'u'}`;
  let matcher: TextMatcher;
  try {
    matcher =
      parts.length > 1
        ? glob(parts, flags, entireCell)
        : regular(parts[0] ?? '', flags, entireCell, regex);
  } catch {
    return { error: `Invalid regular expression: ${query}` };
  }
  return {
    test: matcher.test,
    replace: (cell, replacement) => {
      if (lookIn === 'notes' || lookIn === 'comments' || cell.input === '') return;
      if (lookIn === 'values' && isFormula(cell.input)) return;
      const next = matcher.replace(cellSubject(cell, lookIn), replacement);
      if (next === undefined) return;
      // A text typed with a leading apostrophe stays text.
      return cell.value.type === 'text' && cell.input.startsWith("'") ? `'${next}` : next;
    },
  };
}

export type Match = { sheet: string; row: number; col: number; cell?: CellView };
export type Place = { sheet: number; row: number; col: number };

function compareCells(a: Match | Place, b: Match | Place, order: Order) {
  return order === 'rows' ? a.row - b.row || a.col - b.col : a.col - b.col || a.row - b.row;
}

/** Returns one match per cell, including annotations on empty cells. */
export function sheetMatches(
  workbook: Workbook,
  sheet: string,
  matcher: Matcher,
  lookIn: LookIn,
  order: Order,
  range?: Range,
): Match[] {
  const cells = workbook.cells(sheet);
  const within = ({ row, col }: { row: number; col: number }) =>
    range === undefined || contains(range, row, col);

  if (lookIn === 'values' || lookIn === 'formulas') {
    const found = cells
      .filter(
        (cell) =>
          within(cell) &&
          (lookIn !== 'formulas' || cell.input !== '') &&
          matcher.test(cellSubject(cell, lookIn)),
      )
      .map((cell) => ({ sheet, row: cell.row, col: cell.col, cell }));
    // The engine already returns cells by row.
    return order === 'rows' ? found : found.toSorted((a, b) => compareCells(a, b, order));
  }

  const matches =
    lookIn === 'notes'
      ? workbook.notes(sheet).filter((note) => within(note) && matcher.test(note.text))
      : workbook
          .comments(sheet)
          .filter(
            (thread) =>
              within(thread) && thread.messages.some((message) => matcher.test(message.text)),
          );
  const inputs = new Map(cells.map((cell) => [cellKey(cell.row, cell.col), cell]));
  const found = new Map<string, Match>();
  for (const { row, col } of matches) {
    const address = cellKey(row, col);
    const cell = inputs.get(address);
    found.set(address, { sheet, row, col, ...(cell && { cell }) });
  }
  return [...found.values()].toSorted((a, b) => compareCells(a, b, order));
}

/** Steps from the active cell, wrapping at the ends of the search. */
export function step(places: Place[], from: Place, direction: 1 | -1, order: Order): number {
  if (places.length === 0) return -1;
  const compare = (p: Place) => p.sheet - from.sheet || compareCells(p, from, order);
  if (direction === 1) {
    const i = places.findIndex((p) => compare(p) > 0);
    return i === -1 ? 0 : i;
  }
  const i = places.findLastIndex((p) => compare(p) < 0);
  return i === -1 ? places.length - 1 : i;
}

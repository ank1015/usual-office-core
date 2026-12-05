// A formula as it is being typed, read the way the editor needs it: its references (to colour
// them and outline their cells), the function call around the caret (for its help), the name
// being typed (for suggestions), and whether a reference can go at the caret (for pointing).
// It reads unfinished formulas too (`=SUM(A1,`), which the engine's parser refuses; what a
// formula gives is still the engine's alone.

import { bracketEnd, NO_TABLES, type RefContext, tableArea, tableNamed } from './tableRefs.ts';

export type TokenKind =
  | 'number'
  | 'text'
  | 'error'
  | 'word'
  | 'sheet'
  /** A table reference with brackets: `Table1[Column]`, `[@Column]`; unclosed, to the end. */
  | 'table'
  | 'open'
  | 'close'
  | 'comma'
  | 'colon'
  | 'bang'
  | 'operator'
  | 'space'
  | 'other';

export type Token = { kind: TokenKind; start: number; end: number; text: string };

/** The largest row and column numbers, past which a reference is not one. */
const MAX_ROWS = 1_048_576;
const MAX_COLS = 18_278;

const ERRORS = [
  '#NULL!',
  '#SPILL!',
  '#CALC!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#N/A',
  '#NUM!',
];

const nameChar = (c: string) => /[\p{L}\p{N}_]/u.test(c);
const wordChar = (c: string) => nameChar(c) || c === '$' || c === '.';

export const isFormula = (text: string | undefined): text is string =>
  text !== undefined && text.startsWith('=');

/** The formula's tokens, after its `=`; spaces are tokens too, so the spans cover the text. */
export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = input.startsWith('=') ? 1 : 0;
  const push = (kind: TokenKind, end: number) => {
    tokens.push({ kind, start: i, end, text: input.slice(i, end) });
    i = end;
  };
  while (i < input.length) {
    const rest = input.slice(i);
    const c = rest[0] ?? '';
    const space = /^\s+/.exec(rest);
    if (space) {
      push('space', i + space[0].length);
      continue;
    }
    const two = rest.slice(0, 2);
    if (two === '<>' || two === '<=' || two === '>=') {
      push('operator', i + 2);
      continue;
    }
    if (c === '#') {
      const error = ERRORS.find((e) => rest.toUpperCase().startsWith(e));
      push(error === undefined ? 'other' : 'error', i + (error?.length ?? 1));
      continue;
    }
    if (c === '"' || c === "'") {
      // Unclosed, it runs to the end: the person is still typing it.
      let end = i + 1;
      for (;;) {
        const next = input.indexOf(c, end);
        if (next === -1) {
          end = input.length;
          break;
        }
        end = next + 1;
        if (input[end] !== c) break;
        end++;
      }
      const after = input.slice(end).trimStart();
      push(c === "'" && after.startsWith('!') ? 'sheet' : c === "'" ? 'other' : 'text', end);
      continue;
    }
    if (nameChar(c)) {
      let end = i;
      while (end < input.length && nameChar(input[end] ?? '')) end++;
      if (input.slice(end).trimStart().startsWith('!')) {
        push('sheet', end);
        continue;
      }
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(rest[1] ?? ''))) {
      const number = /^\d*\.?\d*(?:[eE][+-]?\d+)?/.exec(rest)?.[0] ?? c;
      push('number', i + Math.max(1, number.length));
      continue;
    }
    if (wordChar(c)) {
      let end = i;
      while (end < input.length && wordChar(input[end] ?? '')) end++;
      if (input[end] === '[') push('table', bracketEnd(input, end));
      else push('word', end);
      continue;
    }
    if (c === '[') {
      push('table', bracketEnd(input, i));
      continue;
    }
    const single: Record<string, TokenKind> = {
      '(': 'open',
      ')': 'close',
      ',': 'comma',
      ':': 'colon',
      '!': 'bang',
    };
    push(single[c] ?? ('+-*/^&=<>%'.includes(c) ? 'operator' : 'other'), i + 1);
  }
  return tokens;
}

/** One end of a reference: a cell, a whole column or a whole row. */
type Part =
  | { kind: 'cell'; row: number; col: number; rowAbs: boolean; colAbs: boolean }
  | { kind: 'col'; col: number; colAbs: boolean }
  | { kind: 'row'; row: number; rowAbs: boolean };

export type Area = { startRow: number; startCol: number; endRow: number; endCol: number };

export type Reference = {
  start: number;
  end: number;
  text: string;
  /**
   * The sheet named before `!`, unquoted, or a table's sheet; `undefined` for the formula's own
   * sheet.
   */
  sheet: string | undefined;
  /** Where the sheet's name ends: the address starts after the `!`. */
  addressStart: number;
  /** The cells, 0-based; a whole column or row reaches the sheet's edge (`MAX_ROWS`). */
  area: Area;
  /** The ends of a cell or range reference; none for a table's. */
  parts: Part[];
};

function columnNumber(letters: string) {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n;
}

export function columnLetters(col: number) {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function readPart(text: string, inRange: boolean): Part | undefined {
  const cell = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(text);
  if (cell) {
    const col = columnNumber(cell[2] ?? '');
    const row = Number(cell[4]);
    if (row < 1 || row > MAX_ROWS || col > MAX_COLS) return undefined;
    return {
      kind: 'cell',
      row: row - 1,
      col: col - 1,
      colAbs: cell[1] === '$',
      rowAbs: cell[3] === '$',
    };
  }
  if (!inRange) return undefined;
  const column = /^(\$?)([A-Za-z]{1,3})$/.exec(text);
  if (column) {
    const col = columnNumber(column[2] ?? '');
    return col > MAX_COLS ? undefined : { kind: 'col', col: col - 1, colAbs: column[1] === '$' };
  }
  const row = /^(\$?)(\d+)$/.exec(text);
  if (row) {
    const n = Number(row[2]);
    return n < 1 || n > MAX_ROWS ? undefined : { kind: 'row', row: n - 1, rowAbs: row[1] === '$' };
  }
  return undefined;
}

function areaOf(first: Part, second: Part | undefined): Area | undefined {
  const last = second ?? first;
  if (
    (first.kind === 'row' && last.kind === 'col') ||
    (first.kind === 'col' && last.kind === 'row')
  )
    return undefined;
  const top = (p: Part) => (p.kind === 'col' ? 0 : p.row);
  const bottom = (p: Part) => (p.kind === 'col' ? MAX_ROWS - 1 : p.row);
  const left = (p: Part) => (p.kind === 'row' ? 0 : p.col);
  const right = (p: Part) => (p.kind === 'row' ? MAX_COLS - 1 : p.col);
  return {
    startRow: Math.min(top(first), top(last)),
    endRow: Math.max(bottom(first), bottom(last)),
    startCol: Math.min(left(first), left(last)),
    endCol: Math.max(right(first), right(last)),
  };
}

const unquote = (name: string) =>
  name.startsWith("'")
    ? name.slice(1, name.endsWith("'") ? -1 : undefined).replaceAll("''", "'")
    : name;

/** A sheet's name as a formula writes it: quoted unless it is only letters, digits and `_`. */
export function sheetPrefix(name: string) {
  return /^[\p{L}\p{N}_]+$/u.test(name) ? `${name}!` : `'${name.replaceAll("'", "''")}'!`;
}

/**
 * The references in a formula's tokens, in the order they are written: to cells, and to tables
 * of `context` (`Table1[Column]`, a table's name alone).
 */
export function references(tokens: Token[], context: RefContext = NO_TABLES): Reference[] {
  const found: Reference[] = [];
  const at = (i: number) => tokens[i];
  for (let i = 0; i < tokens.length; i++) {
    const table = tableReference(tokens, i, context);
    if (table !== undefined) {
      found.push(table);
      continue;
    }
    let j = i;
    let sheet: string | undefined;
    const first = at(j);
    if (first?.kind === 'sheet') {
      if (at(j + 1)?.kind === 'bang') {
        sheet = unquote(first.text);
        j += 2;
      } else if (at(j + 1)?.kind === 'space' && at(j + 2)?.kind === 'bang') {
        sheet = unquote(first.text);
        j += 3;
      } else continue;
    }
    const a = at(j);
    if (a === undefined || (a.kind !== 'word' && a.kind !== 'number')) continue;
    // Just before or after a name, it is part of something else (`Sheet1!` is read above).
    const before = at(i - 1);
    if (sheet === undefined && (before?.kind === 'colon' || before?.kind === 'bang')) continue;
    const ranged = at(j + 1)?.kind === 'colon' && /^(word|number)$/.test(at(j + 2)?.kind ?? '');
    const p1 = readPart(a.text, ranged);
    const p2 = ranged ? readPart(at(j + 2)?.text ?? '', true) : undefined;
    let end = j;
    let parts: Part[];
    if (p1 && p2) {
      parts = [p1, p2];
      end = j + 2;
    } else if (p1?.kind === 'cell') {
      parts = [p1];
    } else continue;
    // A name followed by `(` is a function (`LOG10(`), not a cell.
    const next = tokens.slice(end + 1).find((t) => t.kind !== 'space');
    if (next?.kind === 'open') continue;
    const area = areaOf(parts[0] as Part, parts[1]);
    const last = at(end);
    if (area === undefined || last === undefined) continue;
    found.push({
      start: first?.start ?? a.start,
      end: last.end,
      text: tokens
        .slice(i, end + 1)
        .map((t) => t.text)
        .join(''),
      sheet,
      addressStart: a.start,
      area,
      parts,
    });
    i = end;
  }
  return found;
}

/** The table reference at token `i`: one with brackets, or a table's name alone. */
function tableReference(tokens: Token[], i: number, context: RefContext): Reference | undefined {
  const token = tokens[i];
  if (token === undefined || context.tables.length === 0) return undefined;
  if (token.kind === 'word') {
    const before = significant(tokens.slice(0, i)).at(-1);
    const after = significant(tokens.slice(i + 1))[0];
    if (before?.kind === 'colon' || before?.kind === 'bang' || after?.kind === 'open') return;
    if (after?.kind === 'colon' || tableNamed(token.text, context) === undefined) return;
  } else if (token.kind !== 'table') return undefined;
  const named = tableArea(token.text, context);
  if (named === undefined) return undefined;
  return {
    start: token.start,
    end: token.end,
    text: token.text,
    sheet: named.sheet,
    addressStart: token.start,
    area: named.area,
    parts: [],
  };
}

/** The colours of references, as Sheets gives them: by the first appearance of each. */
export const REFERENCE_COLORS = [
  '#2b62c8',
  '#d93025',
  '#8e3fd1',
  '#188038',
  '#e8710a',
  '#12a4af',
  '#c5221f',
  '#b06000',
  '#1a73e8',
  '#e52592',
];

/** Each reference's colour: the same cells in the same sheet have the same colour. */
export function referenceColors(refs: Reference[]): string[] {
  const keys: string[] = [];
  return refs.map((ref) => {
    const { startRow, startCol, endRow, endCol } = ref.area;
    const key = `${ref.sheet?.toLowerCase() ?? ''}!${startRow},${startCol},${endRow},${endCol}`;
    let index = keys.indexOf(key);
    if (index === -1) index = keys.push(key) - 1;
    return REFERENCE_COLORS[index % REFERENCE_COLORS.length] ?? '';
  });
}

const significant = (tokens: Token[]) => tokens.filter((t) => t.kind !== 'space');

/**
 * Whether a reference can be put at the caret, by pointing at cells: right after `=`, `(`,
 * `,` or an operator, and before nothing, a `)`, a `,` or an operator.
 */
export function canPointAt(text: string, caret: number): boolean {
  if (!isFormula(text) || caret < 1) return false;
  const tokens = tokenize(text);
  const inside = tokens.find((t) => t.start < caret && caret < t.end && t.kind !== 'space');
  if (inside) return false;
  const before = significant(tokens.filter((t) => t.end <= caret)).at(-1);
  const after = significant(tokens.filter((t) => t.start >= caret))[0];
  const opensTerm =
    before === undefined ||
    before.kind === 'open' ||
    before.kind === 'comma' ||
    (before.kind === 'operator' && before.text !== '%');
  const closesTerm =
    after === undefined ||
    after.kind === 'close' ||
    after.kind === 'comma' ||
    (after.kind === 'operator' && after.text !== '%');
  return opensTerm && closesTerm;
}

/** The name being typed at the caret, where a function's name can go; `undefined` if none. */
export function nameAtCaret(
  text: string,
  caret: number,
): { start: number; name: string } | undefined {
  if (!isFormula(text)) return undefined;
  const tokens = tokenize(text);
  const index = tokens.findIndex((t) => t.end === caret && t.start < caret);
  const token = tokens[index];
  if (token?.kind !== 'word' || !/^[\p{L}_]/u.test(token.text)) return undefined;
  const before = significant(tokens.slice(0, index)).at(-1);
  if (before?.kind === 'colon' || before?.kind === 'bang') return undefined;
  if (tokens[index + 1]?.kind === 'open') return undefined;
  return { start: token.start, name: token.text };
}

/** The function call whose parentheses the caret is in, and which of its arguments. */
export function callAtCaret(
  text: string,
  caret: number,
): { name: string; argument: number } | undefined {
  if (!isFormula(text)) return undefined;
  const tokens = tokenize(text);
  const stack: { name: string | undefined; argument: number }[] = [];
  let previous: Token | undefined;
  for (const token of tokens) {
    if (token.end > caret || (token.kind === 'text' && token.end === caret && !closedText(token)))
      break;
    if (token.kind === 'open') {
      stack.push({ name: previous?.kind === 'word' ? previous.text : undefined, argument: 0 });
    } else if (token.kind === 'close') {
      stack.pop();
    } else if (token.kind === 'comma') {
      const top = stack.at(-1);
      if (top) top.argument++;
    }
    if (token.kind !== 'space') previous = token;
  }
  const call = stack.findLast((s) => s.name !== undefined);
  return call?.name === undefined
    ? undefined
    : { name: call.name.toUpperCase(), argument: call.argument };
}

function closedText(token: Token) {
  return token.text.length > 1 && token.text.endsWith('"');
}

/** The formula with the parentheses left open closed, as Sheets does on Enter. */
export function closeParentheses(text: string): string {
  if (!isFormula(text)) return text;
  let open = 0;
  for (const token of tokenize(text)) {
    if (token.kind === 'open') open++;
    else if (token.kind === 'close') open = Math.max(0, open - 1);
  }
  return text + ')'.repeat(open);
}

/** A reference's address with its `$` marks set by `state`: A1, $A$1, A$1, $A1. */
function writePart(part: Part, state: number) {
  const colAbs = state === 1 || state === 3;
  const rowAbs = state === 1 || state === 2;
  const col = part.kind === 'row' ? '' : `${colAbs ? '$' : ''}${columnLetters(part.col)}`;
  const row = part.kind === 'col' ? '' : `${rowAbs ? '$' : ''}${part.row + 1}`;
  return col + row;
}

function stateOf(part: Part): number {
  switch (part.kind) {
    case 'cell':
      return part.colAbs ? (part.rowAbs ? 1 : 3) : part.rowAbs ? 2 : 0;
    case 'col':
      return part.colAbs ? 1 : 0;
    case 'row':
      return part.rowAbs ? 1 : 0;
  }
}

/** Writes new endpoints while retaining each endpoint's absolute markers. */
export function resizeReference(ref: Reference, from: Area, to: Area): string {
  const [first, last] = ref.parts;
  if (first === undefined) return ref.text;
  const edge = (axis: 'row' | 'col', firstAt: number, other: boolean) => {
    const min = axis === 'row' ? 'startRow' : 'startCol';
    const max = axis === 'row' ? 'endRow' : 'endCol';
    return to[(firstAt === from[min]) !== other ? min : max];
  };
  const endpoint = (part: Part, other: boolean) =>
    writePart(
      {
        ...part,
        ...(part.kind !== 'col' && first.kind !== 'col'
          ? { row: edge('row', first.row, other) }
          : {}),
        ...(part.kind !== 'row' && first.kind !== 'row'
          ? { col: edge('col', first.col, other) }
          : {}),
      },
      stateOf(part),
    );
  const one = last === undefined && to.startRow === to.endRow && to.startCol === to.endCol;
  return (
    ref.text.slice(0, ref.addressStart - ref.start) +
    endpoint(first, false) +
    (one ? '' : ':' + endpoint(last ?? first, true))
  );
}

/**
 * F4: the reference at the caret with its `$` marks cycled (A1 → $A$1 → A$1 → $A1 → A1), both
 * ends of a range alike. Returns the new text and where the reference now ends.
 */
export function cycleReference(
  text: string,
  caret: number,
): { text: string; start: number; end: number } | undefined {
  const ref = references(tokenize(text)).find((r) => r.start <= caret && caret <= r.end);
  if (ref === undefined) return undefined;
  const first = ref.parts[0];
  if (first === undefined) return undefined;
  const next = (stateOf(first) + 1) % 4;
  const address = ref.parts.map((p) => writePart(p, next)).join(':');
  const written = text.slice(ref.start, ref.addressStart) + address;
  return {
    text: text.slice(0, ref.start) + written + text.slice(ref.end),
    start: ref.start,
    end: ref.start + written.length,
  };
}

/** A range's address: `B3`, `B3:C9`, a whole column `B:B` or a whole row `3:3`. */
export function addressOf(area: Area, kind: 'cell' | 'row' | 'col'): string {
  if (kind === 'col') return `${columnLetters(area.startCol)}:${columnLetters(area.endCol)}`;
  if (kind === 'row') return `${area.startRow + 1}:${area.endRow + 1}`;
  const first = `${columnLetters(area.startCol)}${area.startRow + 1}`;
  if (area.startRow === area.endRow && area.startCol === area.endCol) return first;
  return `${first}:${columnLetters(area.endCol)}${area.endRow + 1}`;
}

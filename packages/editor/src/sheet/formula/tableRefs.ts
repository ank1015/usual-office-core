// Table references as a formula being typed has them, read as the engine reads them
// (`crates/sheets/src/formula/structured.rs`): `Table1` (its data), `Table1[Column]`,
// `Table1[[Col1]:[Col2]]`, `Table1[#All]`, `Table1[#Headers]`, `Table1[[#Headers],[Column]]`,
// `Table1[@Column]` (the formula's own row) and `[@Column]` (in the formula's own table). Here
// only to outline the cells they name and to suggest tables and columns; what they give is the
// engine's.

import type { Area } from './tokens.ts';

/** A table, as references to it are read: by name, on its sheet (by name). */
export type FormulaTable = {
  name: string;
  sheet: string;
  /** All of it, its header row included. */
  area: Area;
  hasHeader: boolean;
  /** Its columns' names, left to right. */
  columns: string[];
};

/** What references are read in: the tables, and the cell the formula is in. */
export type RefContext = {
  tables: FormulaTable[];
  /** The defined names the formula's sheet sees, for suggesting: what each refers to. */
  names?: { name: string; refersTo: string; comment?: string | undefined }[] | undefined;
  at?: { sheet: string; row: number; col: number } | undefined;
};

export const NO_TABLES: RefContext = { tables: [] };

/** Where a bracketed part that starts at `open` ends, after its `]`; unclosed, the text's end. */
export function bracketEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === "'") i++;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return i + 1;
  }
  return text.length;
}

/** A column's name as written in brackets: `'` makes the next character itself. */
const unescape = (text: string) => text.replace(/'(.)/gu, '$1').trim();

/** A column's name as a reference writes it. */
export const escapeColumn = (name: string) => name.replace(/[[\]#'@]/gu, "'$&");

/** The items of `[a],[b]:[c]`, split at top-level commas. */
function items(inner: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "'") i++;
    else if (c === '[') depth++;
    else if (c === ']') depth--;
    else if (c === ',' && depth === 0) {
      out.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(inner.slice(start).trim());
  return out;
}

type Rows = { headers: boolean; data: boolean; thisRow: boolean };

/** A column's name, bracketed or not. */
function oneColumn(part: string) {
  const p = part.trim();
  if (!p.startsWith('[')) return unescape(p);
  return p.endsWith(']') ? unescape(p.slice(1, -1)) : undefined;
}

/** A column range item: `[a]`, `[a]:[b]`, or a bare name. */
function columnItem(item: string): [string, string] | undefined {
  if (!item.startsWith('[')) {
    const name = oneColumn(item);
    return name === undefined ? undefined : [name, name];
  }
  const end = bracketEnd(item, 0);
  const first = oneColumn(item.slice(0, end));
  const rest = item.slice(end).trim();
  if (first === undefined) return undefined;
  if (rest === '') return [first, first];
  const last = rest.startsWith(':') ? oneColumn(rest.slice(1)) : undefined;
  return last === undefined ? undefined : [first, last];
}

function specifier(text: string, rows: Rows): boolean {
  switch (text.trim().toLowerCase()) {
    case '#all':
      rows.headers = rows.data = true;
      return true;
    case '#data':
      rows.data = true;
      return true;
    case '#headers':
      rows.headers = true;
      return true;
    case '#this row':
      rows.thisRow = true;
      return true;
    default:
      return false;
  }
}

/** A reference's table name, and what is in its brackets: `undefined` when unclosed. */
export function splitTableRef(text: string): { table: string; inner: string | undefined } {
  const open = text.indexOf('[');
  const end = bracketEnd(text, open);
  const closed = text[end - 1] === ']' && end === text.length;
  return { table: text.slice(0, open), inner: closed ? text.slice(open + 1, -1) : undefined };
}

/** The table a reference names: by its name, or the one the formula is in. */
export function tableNamed(name: string, context: RefContext): FormulaTable | undefined {
  if (name === '') {
    const at = context.at;
    if (at === undefined) return undefined;
    return context.tables.find(
      (t) =>
        t.sheet.toLowerCase() === at.sheet.toLowerCase() &&
        t.area.startRow <= at.row &&
        at.row <= t.area.endRow &&
        t.area.startCol <= at.col &&
        at.col <= t.area.endCol,
    );
  }
  const lower = name.toLowerCase();
  return context.tables.find((t) => t.name.toLowerCase() === lower);
}

/** The cells a table reference names, and the table's sheet; `undefined` when it names none. */
export function tableArea(
  text: string,
  context: RefContext,
): { sheet: string; area: Area } | undefined {
  const { table: name, inner: raw } = text.includes('[')
    ? splitTableRef(text)
    : { table: text, inner: '' };
  if (raw === undefined) return undefined;
  const table = tableNamed(name, context);
  if (table === undefined) return undefined;
  const rows: Rows = { headers: false, data: false, thisRow: false };
  let columns: [string, string] | undefined;
  const inner = raw.trim();
  if (inner.startsWith('@')) {
    rows.thisRow = true;
    const rest = inner.slice(1).trim();
    if (rest !== '') columns = columnItem(rest);
    if (rest !== '' && columns === undefined) return undefined;
  } else if (inner.startsWith('[')) {
    for (const item of items(inner)) {
      const bracketed = item.startsWith('[') && item.endsWith(']') ? item.slice(1, -1) : undefined;
      if (bracketed?.startsWith('#') && !bracketed.includes(']')) {
        if (!specifier(bracketed, rows)) return undefined;
      } else {
        if (columns !== undefined) return undefined;
        if (item.startsWith('@')) rows.thisRow = true;
        columns = columnItem(item.startsWith('@') ? item.slice(1).trim() : item);
        if (columns === undefined) return undefined;
      }
    }
  } else if (inner.startsWith('#')) {
    if (!specifier(inner, rows)) return undefined;
  } else if (inner !== '') {
    columns = [unescape(inner), unescape(inner)];
  }
  const { area } = table;
  const index = (n: string) => table.columns.findIndex((c) => c.toLowerCase() === n.toLowerCase());
  let [firstCol, lastCol] = [area.startCol, area.endCol];
  if (columns !== undefined) {
    const [a, b] = [index(columns[0]), index(columns[1])];
    if (a === -1 || b === -1) return undefined;
    [firstCol, lastCol] = [area.startCol + Math.min(a, b), area.startCol + Math.max(a, b)];
  }
  const dataFirst = area.startRow + (table.hasHeader ? 1 : 0);
  let firstRow: number;
  let lastRow: number;
  if (rows.thisRow) {
    const row = context.at?.row;
    if (row === undefined || row < dataFirst || row > area.endRow) return undefined;
    [firstRow, lastRow] = [row, row];
  } else if (rows.headers && rows.data) {
    [firstRow, lastRow] = [area.startRow, area.endRow];
  } else if (rows.headers) {
    if (!table.hasHeader) return undefined;
    [firstRow, lastRow] = [area.startRow, area.startRow];
  } else {
    if (dataFirst > area.endRow) return undefined;
    [firstRow, lastRow] = [dataFirst, area.endRow];
  }
  return {
    sheet: table.sheet,
    area: { startRow: firstRow, endRow: lastRow, startCol: firstCol, endCol: lastCol },
  };
}

/**
 * The column name being typed at the caret inside a table reference's brackets (`Sales[Un`,
 * `Sales[[#All],[Un`, `[@Un`): the table it is of, where the name starts and what is typed.
 */
export function columnAtCaret(
  text: string,
  token: { start: number; text: string },
  caret: number,
): { table: string; start: number; typed: string } | undefined {
  const open = token.text.indexOf('[');
  const at = caret - token.start;
  if (open === -1 || at <= open) return undefined;
  const before = token.text.slice(0, at);
  // The innermost bracket open at the caret.
  let depth = 0;
  let last = -1;
  for (let i = open; i < before.length; i++) {
    const c = before[i];
    if (c === "'") i++;
    else if (c === '[') {
      depth++;
      last = i;
    } else if (c === ']') {
      depth--;
      if (depth === 0) return undefined;
    }
  }
  let start = last + 1;
  if (before[start] === '@') start++;
  const typed = before.slice(start);
  if (/[[\],:]/u.test(typed)) return undefined;
  return { table: token.text.slice(0, open), start: token.start + start, typed };
}

// Addresses as people write them ("B3", "A1:D20", "A:C", "2:5", "'My sheet'!A1") and the
// engine's ranges (rows and columns from 0), both ways.

import type { Range } from '@usual-office/core';

/** An address split at its `!`: the sheet it names (unquoted), if any, and the rest. */
export function splitSheet(address: string): { sheet?: string; rest: string } {
  const text = address.trim();
  const bang = text.lastIndexOf('!');
  if (bang === -1) return { rest: text };
  const raw = text.slice(0, bang).trim();
  const sheet = /^'(.*)'$/s.test(raw) ? raw.slice(1, -1).replaceAll("''", "'") : raw;
  return { sheet, rest: text.slice(bang + 1).trim() };
}

/** A sheet's name as an address writes it: quoted when it is not a plain word. */
export function sheetPrefix(name: string): string {
  const plain = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name);
  return plain ? name : `'${name.replaceAll("'", "''")}'`;
}

/** A column's letters ("A", "AB") from its number (from 0). */
export function columnLetters(col: number): string {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** A column's number (from 0) from its letters, or undefined when they are not letters. */
export function columnNumber(letters: string): number | undefined {
  if (!/^[A-Za-z]{1,3}$/.test(letters)) return undefined;
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

const CELL = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/;
const COLUMNS = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/;
const ROWS = /^\$?(\d{1,7}):\$?(\d{1,7})$/;

function cell(text: string): { row: number; col: number } | undefined {
  const match = CELL.exec(text);
  if (match === null) return undefined;
  const col = columnNumber(match[1] ?? '');
  const row = Number(match[2]) - 1;
  if (col === undefined || row < 0) return undefined;
  return { row, col };
}

/**
 * The range a reference without its sheet names ("B3", "A1:D20", "A:C", "2:5"), on a sheet of
 * `size`; undefined when it is not one (it may be a defined name).
 */
export function parseArea(
  text: string,
  size: { rows: number; columns: number },
): Range | undefined {
  const t = text.trim();
  const one = cell(t);
  if (one !== undefined) {
    return { startRow: one.row, startCol: one.col, endRow: one.row, endCol: one.col };
  }
  const parts = t.split(':');
  if (parts.length === 2) {
    const a = cell(parts[0] ?? '');
    const b = cell(parts[1] ?? '');
    if (a !== undefined && b !== undefined) {
      return {
        startRow: Math.min(a.row, b.row),
        startCol: Math.min(a.col, b.col),
        endRow: Math.max(a.row, b.row),
        endCol: Math.max(a.col, b.col),
      };
    }
  }
  const columns = COLUMNS.exec(t);
  if (columns !== null) {
    const a = columnNumber(columns[1] ?? '') ?? 0;
    const b = columnNumber(columns[2] ?? '') ?? 0;
    return {
      startRow: 0,
      startCol: Math.min(a, b),
      endRow: size.rows - 1,
      endCol: Math.max(a, b),
    };
  }
  const rows = ROWS.exec(t);
  if (rows !== null) {
    const a = Number(rows[1]) - 1;
    const b = Number(rows[2]) - 1;
    if (a < 0 || b < 0) return undefined;
    return {
      startRow: Math.min(a, b),
      startCol: 0,
      endRow: Math.max(a, b),
      endCol: size.columns - 1,
    };
  }
  return undefined;
}

/** A range as people write it, whole columns as "A:C" and whole rows as "2:5". */
export function areaText(range: Range, size: { rows: number; columns: number }): string {
  const allRows = range.startRow === 0 && range.endRow === size.rows - 1;
  const allColumns = range.startCol === 0 && range.endCol === size.columns - 1;
  if (allRows && !allColumns) {
    return `${columnLetters(range.startCol)}:${columnLetters(range.endCol)}`;
  }
  if (allColumns && !allRows) return `${range.startRow + 1}:${range.endRow + 1}`;
  const start = `${columnLetters(range.startCol)}${range.startRow + 1}`;
  if (range.startRow === range.endRow && range.startCol === range.endCol) return start;
  return `${start}:${columnLetters(range.endCol)}${range.endRow + 1}`;
}

/** A range as cells, "A1:C9" (or "B3"), however large: what the engine's readRange takes. */
export function rangeA1(range: Range): string {
  const start = cellText(range.startRow, range.startCol);
  if (range.startRow === range.endRow && range.startCol === range.endCol) return start;
  return `${start}:${cellText(range.endRow, range.endCol)}`;
}

/** A cell's address ("B3"). */
export function cellText(row: number, col: number): string {
  return `${columnLetters(col)}${row + 1}`;
}

/** The rows "4:6" (or "4") names, from 0. */
export function parseLines(text: string, what: 'rows' | 'columns'): [number, number] | undefined {
  const parts = text.trim().split(':');
  if (parts.length > 2) return undefined;
  const ends = parts.map((p) =>
    what === 'rows'
      ? /^\$?\d{1,7}$/.test(p.trim())
        ? Number(p.trim().replace('$', '')) - 1
        : undefined
      : columnNumber(p.trim().replace('$', '')),
  );
  const [a, b = a] = ends;
  if (a === undefined || b === undefined || a < 0 || b < 0) return undefined;
  return [Math.min(a, b), Math.max(a, b)];
}

/** A column given as letters ("C") or a number counted from 1 (3), from 0. */
export function columnOf(at: string | number): number | undefined {
  if (typeof at === 'number') return Number.isInteger(at) && at >= 1 ? at - 1 : undefined;
  return columnNumber(at.trim());
}

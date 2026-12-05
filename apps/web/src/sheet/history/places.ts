// The places Show Changes names: a range typed in its filter ("B2:D9", "Sheet2!A1"), and the
// range a change was in, to select when its card is clicked.

import { CoreError, fromA1, type Range, type SheetInfo } from '@usual-office/core';
import type { HistoryEntry } from '@usual-office/core/history';

/** A1 or A1:B2, as a range; undefined when it is not one. */
export function rangeOfAddress(address: string): Range | undefined {
  const [a, b, ...rest] = address.replaceAll('$', '').trim().split(':');
  if (a === undefined || a === '' || b === '' || rest.length > 0) return undefined;
  try {
    const start = fromA1(a);
    const end = fromA1(b ?? a);
    return {
      startRow: Math.min(start.row, end.row),
      startCol: Math.min(start.col, end.col),
      endRow: Math.max(start.row, end.row),
      endCol: Math.max(start.col, end.col),
    };
  } catch (error) {
    if (error instanceof CoreError) return undefined;
    throw error;
  }
}

/**
 * A range typed in the filter, on the sheet it names (`Sheet2!B2`, `'My data'!A1`) or the open
 * one: the sheet's ID and the range as the server is asked for it (`B2:D9`).
 */
export function typedRange(
  typed: string,
  sheets: readonly SheetInfo[],
  open: string,
): { sheet: string; range: string } | undefined {
  const text = typed.trim().replace(/^=/, '');
  const bang = text.lastIndexOf('!');
  const address = bang === -1 ? text : text.slice(bang + 1);
  let sheet = open;
  if (bang !== -1) {
    const quoted = text.slice(0, bang).match(/^'(.*)'$/);
    const name = quoted?.[1]?.replaceAll("''", "'") ?? text.slice(0, bang);
    const found = sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (found === undefined) return undefined;
    sheet = found.id;
  }
  const range = rangeOfAddress(address);
  if (range === undefined) return undefined;
  return { sheet, range: address.replaceAll('$', '').toUpperCase() };
}

const FIRST_ADDRESS = /(?<![\w$])\$?[A-Z]{1,3}\$?[1-9]\d*(?::\$?[A-Z]{1,3}\$?[1-9]\d*)?(?![\w(])/;

/** Where a change was: the first of its parts that names a sheet and a range. */
export function placeOf(entry: HistoryEntry): { sheet: string; range: Range } | undefined {
  for (const item of entry.items) {
    if (item.sheet === undefined) continue;
    const address = item.kind === 'cells' ? item.range : item.text.match(FIRST_ADDRESS)?.[0];
    const range = address === undefined ? undefined : rangeOfAddress(address);
    if (range !== undefined) return { sheet: item.sheet, range };
  }
  return undefined;
}

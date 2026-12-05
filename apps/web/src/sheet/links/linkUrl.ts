// What a link's URL opens, and the URLs a cell's text is made a link by.
//
// A link to a place in this workbook is written `#gid=<sheet ID>&range=<range>`, after Sheets'
// own: the sheet's ID (URL-encoded) and an A1 range on it (`A1`, `B2:D9`, `C:C`, `3:5`). Either
// part may be left out: without `gid`, the place is on the sheet the link is on; without
// `range`, it is the sheet itself (its A1). Any other URL opens in a new tab.

import type { Op, Range, SheetInfo, Workbook } from '@usual-office/core/sheets';

import { parseSelection } from '../gridSelection.ts';
import { addressOf, sheetPrefix } from '../formula/tokens.ts';

type SetCell = Extract<Op, { type: 'setCell' }>;

/** A place in the workbook, as a link names it. */
export type Place = { sheet: string | undefined; range: string | undefined };

/** The place an internal link (`#…`) names; `undefined` for a link out of the workbook. */
export function placeOf(url: string): Place | undefined {
  if (!url.startsWith('#')) return;
  const params = new URLSearchParams(url.slice(1));
  const sheet = params.get('gid') ?? undefined;
  const range = params.get('range') ?? undefined;
  return { sheet: sheet === '' ? undefined : sheet, range: range === '' ? undefined : range };
}

/** The link to a sheet, or to a range on it. */
export function placeUrl(sheet: string, range?: Range, kind: 'cell' | 'row' | 'col' = 'cell') {
  const at = range === undefined ? '' : `&range=${addressOf(range, kind)}`;
  return `#gid=${encodeURIComponent(sheet)}${at}`;
}

/** What a place link points at, found in the workbook: `undefined` when its sheet is gone. */
export function resolvePlace(workbook: Workbook, sheets: SheetInfo[], from: string, url: string) {
  const place = placeOf(url);
  if (place === undefined) return;
  const sheet = sheets.find((s) => s.id === (place.sheet ?? from));
  if (sheet === undefined) return;
  const { rowCount, columnCount } = workbook.layout(sheet.id);
  const range =
    place.range === undefined ? undefined : parseSelection(place.range, rowCount, columnCount);
  return { sheet, range };
}

/** How a link is named where it is shown: a web address as written, a place by sheet and range. */
export function linkLabel(workbook: Workbook, sheets: SheetInfo[], from: string, url: string) {
  if (!url.startsWith('#')) return url;
  const found = resolvePlace(workbook, sheets, from, url);
  if (found === undefined) return 'Sheet not found';
  const range = placeOf(url)?.range;
  if (range === undefined) return found.sheet.name;
  return `${sheetPrefix(found.sheet.name)}${range.toUpperCase()}`;
}

/** A scheme, as `mailto:`, but not a host's port, as `localhost:8080`. */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

/** The address a browser opens for a link out of the workbook: without a scheme, https. */
export function hrefOf(url: string): string {
  return SCHEME.test(url) ? url : `https://${url}`;
}

// The top-level domains a bare host (`example.com`) is taken as a link with, when typed: the
// common ones, so that a file name (`notes.txt`) or a version (`v1.2`) stays text.
const DOMAINS =
  'com|org|net|edu|gov|mil|int|io|co|ai|app|dev|info|biz|me|us|uk|ca|au|de|fr|es|it|nl|se|no|fi|dk|ch|at|be|pl|pt|ie|jp|cn|in|br|mx|ru|nz|za|kr|sg|hk|tv|ly|so';
const WEB = /^(?:https?|ftp):\/\/[^\s/?#]+\S*$/i;
const WWW = /^www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#]\S*)?$/i;
const HOST = new RegExp(`^(?:[a-z0-9-]+\\.)+(?:${DOMAINS})(?::\\d+)?(?:[/?#]\\S*)?$`, 'i');
const MAIL = /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i;

/** Excel's longest link, which the engine keeps to. */
const MAX_URL = 2079;

/**
 * The link a cell's typed or pasted text makes, as Sheets makes one: a web or mail address, the
 * whole text and nothing else.
 */
export function typedLink(input: string): string | undefined {
  const text = input.trim();
  if (text.length === 0 || text.length > MAX_URL) return;
  if (WEB.test(text) || WWW.test(text) || HOST.test(text) || MAIL.test(text)) return text;
}

/** How the range picker writes a range: with its sheet, as a reference to it is written. */
export function rangeText(sheetName: string, range: Range, rows: number, columns: number) {
  const allRows = range.startRow === 0 && range.endRow === rows - 1;
  const allColumns = range.startCol === 0 && range.endCol === columns - 1;
  const kind = allRows ? 'col' : allColumns ? 'row' : 'cell';
  return `${sheetPrefix(sheetName)}${addressOf(range, kind)}`;
}

/**
 * The link to the range a person typed in the range picker (`Sheet2!A1:B4`, or `A1:B4` on the
 * sheet `current`); `undefined` when it names no range of the workbook.
 */
export function placeFromText(
  workbook: Workbook,
  sheets: SheetInfo[],
  current: string,
  input: string,
): string | undefined {
  const text = input.trim();
  const named = /^(?:'((?:[^']|'')+)'|([^'!]+))!(.+)$/.exec(text);
  const name = named === null ? undefined : (named[1]?.replaceAll("''", "'") ?? named[2]);
  const address = named === null ? text : (named[3] ?? '');
  const sheet =
    name === undefined
      ? sheets.find((s) => s.id === current)
      : sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (sheet === undefined || address === '') return;
  const { rowCount, columnCount } = workbook.layout(sheet.id);
  const range = parseSelection(address, rowCount, columnCount);
  if (range === undefined) return;
  const kind = /^[a-z]+:[a-z]+$/i.test(address)
    ? 'col'
    : /^\d+:\d+$/.test(address)
      ? 'row'
      : 'cell';
  return placeUrl(sheet.id, range, kind);
}

/** Putting text in a cell, made a link too when the text is an address. */
export function withTypedLink(op: SetCell): Op[] {
  const url = typedLink(op.input);
  if (url === undefined) return [op];
  return [op, { type: 'setLink', sheet: op.sheet, row: op.row, col: op.col, url }];
}

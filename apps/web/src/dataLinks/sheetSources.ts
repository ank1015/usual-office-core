// A sheet as a link's source (LINK-SHEET-001): its values, its places and the text form of a
// reference to it, read from a workbook's engine, the page's own or one read from storage.

import type { LinkReference } from '@usual-office/core';
import { fromA1, toA1, type Range, type Workbook } from '@usual-office/core/sheets';
import type { Place, Resolution } from './sources.ts';

/** A sheet tab of the workbook: its record's ID (a reference's `part`), name and sheet ID. */
export type SheetTab = { id: string; name: string; sheet: string };

/** A part's name as the text form writes it (LINK-REF-002): quoted unless letters and digits. */
export function partName(name: string) {
  return /^[\p{L}\p{N}]+$/u.test(name) ? name : "'" + name.replaceAll("'", "''") + "'";
}

export function rangeAddress(range: Range) {
  const from = toA1(range.startRow, range.startCol);
  const to = toA1(range.endRow, range.endCol);
  return from === to ? from : from + ':' + to;
}

/** `B4` or `B4:D20` (with or without `$`), as a range; undefined when it is not one. */
export function parseRange(address: string): Range | undefined {
  const parts = address.replaceAll('$', '').trim().split(':');
  const [first, last = first] = parts;
  if (parts.length > 2 || !first || !last || !parts.every((p) => /^[a-z]{1,3}\d+$/i.test(p)))
    return undefined;
  try {
    const a = fromA1(first),
      b = fromA1(last);
    return {
      startRow: Math.min(a.row, b.row),
      endRow: Math.max(a.row, b.row),
      startCol: Math.min(a.col, b.col),
      endCol: Math.max(a.col, b.col),
    };
  } catch {
    return undefined;
  }
}

/** A typed sheet address, `Summary!B4:D20` or `'Cost plan'!B4`: the tab's name and the range. */
export function parseSheetAddress(text: string) {
  const match = /^(?:'((?:[^']|'')+)'|([^'!#]+))!(.+)$/su.exec(text.trim());
  const range = match?.[3] && parseRange(match[3]);
  if (!match || !range) return undefined;
  return { name: match[1]?.replaceAll("''", "'") ?? match[2] ?? '', range };
}

/** The Sheet Tables and visible names of a sheet a document can link to, in order. */
export function sheetPlaces(workbook: Workbook, tab: SheetTab): Place[] {
  return workbook
    .linkSources(tab.sheet)
    .map((s) => ({ id: s.id, name: s.name, kind: s.kind === 'Table' ? 'Table' : 'Name' }));
}

/**
 * The text form of a reference into a sheet, with the names as they are now: `Summary#Totals`
 * for a Sheet Table or a visible name, and for a hidden `_Link` name or an address the cells,
 * `Summary!B4:D20`.
 */
function sheetShown(workbook: Workbook, tab: SheetTab, at: LinkReference['at']) {
  if ('range' in at) return partName(tab.name) + '!' + at.range;
  const named = workbook.linkSources(tab.sheet).find((s) => s.id === at.anchor);
  if (named) return partName(tab.name) + '#' + named.name;
  const area = workbook.linkAnchorArea(at.anchor);
  return area ? partName(tab.name) + '!' + rangeAddress(area.range) : undefined;
}

/** A reference into a sheet, resolved against a workbook (LINK-VALUE-003). */
export function resolveSheet(workbook: Workbook, tab: SheetTab, ref: LinkReference): Resolution {
  try {
    const value = workbook.linkValue(tab.sheet, ref.at);
    const shown = sheetShown(workbook, tab, ref.at);
    return { value, ...(shown && { shown }) };
  } catch {
    return { error: 'missingAddress' };
  }
}

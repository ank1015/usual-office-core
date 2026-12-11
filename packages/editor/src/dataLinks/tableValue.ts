// A linked table's header row (LINK-VALUE-001): its column names are shown only when they are
// the source's own header row, not names made up for a table without one.

import type { LinkValue } from '@usual-office/core/links';

type TableValue = Extract<LinkValue, { type: 'table' }>;

/**
 * Whether the column names are a header row: the value's flag, or for one cached before the flag
 * was kept, unless the names are exactly `Column 1`, `Column 2`, ….
 */
export function hasHeader(value: TableValue) {
  return value.header ?? !value.columns.every((c, i) => c.name === 'Column ' + (i + 1));
}

/** The table's rows as text, its header row first when it has one. */
export function tableRows(value: TableValue) {
  const rows = value.rows.map((r) => r.map((c) => c.text));
  return hasHeader(value) ? [value.columns.map((c) => c.name), ...rows] : rows;
}

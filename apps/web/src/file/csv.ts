import { type Op, Workbook } from '@usual-office/core';

import { envelope } from '../sheet/changes.ts';

/** RFC 4180 fields, including doubled quotes and newlines inside quoted fields. */
export function csvWorkbook(text: string): string {
  using book = Workbook.create();
  const initial = book.sheets()[0];
  if (!initial) throw new Error('The new workbook has no sheet.');
  const sheet = initial.id;
  const cells: Op[] = [];
  let row = 0,
    col = 0,
    at = 0;
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
  while (at < text.length) {
    field.lastIndex = at;
    const match = field.exec(text);
    if (!match) throw new Error('Invalid CSV field.');
    const input = match[1]?.replaceAll('""', '"') ?? match[2] ?? '';
    if (input !== '') cells.push({ type: 'setCell', sheet, row, col, input });
    if (match[3] === ',') col++;
    else {
      row++;
      col = 0;
    }
    at = field.lastIndex;
  }
  if (cells.length) book.applyEnvelope(envelope(cells));
  return book.toJson();
}

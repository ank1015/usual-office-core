import type { Editor } from './editor.tsx';
/** A CSV field, quoted when it must be. */
const quote = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** The open sheet as CSV, as it shows (Excel's CSV UTF-8, with its byte order mark). */
export function sheetCsv(editor: Pick<Editor, 'workbook' | 'sheet'>): string {
  const cells = editor.workbook.cells(editor.sheet);
  const rows = new Map<number, Map<number, string>>();
  let lastCol = -1;
  for (const cell of cells) {
    if (cell.display === '') continue;
    let row = rows.get(cell.row);
    if (row === undefined) rows.set(cell.row, (row = new Map()));
    row.set(cell.col, cell.display);
    lastCol = Math.max(lastCol, cell.col);
  }
  const lastRow = Math.max(-1, ...rows.keys());
  const lines: string[] = [];
  for (let r = 0; r <= lastRow; r++) {
    const row = rows.get(r);
    const fields: string[] = [];
    for (let c = 0; c <= lastCol; c++) fields.push(quote(row?.get(c) ?? ''));
    lines.push(fields.join(','));
  }
  return `﻿${lines.join('\r\n')}${lines.length > 0 ? '\r\n' : ''}`;
}

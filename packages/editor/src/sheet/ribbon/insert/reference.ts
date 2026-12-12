// References typed in the Insert tab's dialogs, as Excel writes them: `Sheet1!$A$1:$C$10`,
// `'My sheet'!B2`, `=$A$1:$D$5`, or a table's name.

import { type Range, toA1 } from '@usual-office/core/sheets';

import type { Editor } from '../../editor.tsx';
import { parseSelection } from '../../gridSelection.ts';

/** A sheet's name as a reference writes it: quoted when it has more than letters and digits. */
export function sheetPrefix(name: string) {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`;
}

/** A cell as an absolute reference: $A$1. */
const cell = (row: number, col: number) => toA1(row, col).replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2');

/** A range as Excel's dialogs show it: absolute, with its sheet when `sheet` is given. */
export function absolute(range: Range, sheet?: string) {
  const one = range.startRow === range.endRow && range.startCol === range.endCol;
  const text = one
    ? cell(range.startRow, range.startCol)
    : `${cell(range.startRow, range.startCol)}:${cell(range.endRow, range.endCol)}`;
  return sheet === undefined ? text : `${sheetPrefix(sheet)}!${text}`;
}

/** The sheet and range a reference names, on the open sheet when it names none. */
export function parseReference(
  editor: Pick<Editor, 'sheets' | 'sheet' | 'workbook'>,
  input: string,
  allowGrowth = false,
): { sheet: string; range: Range } | undefined {
  const text = input.trim().replace(/^=/, '');
  const bang = text.lastIndexOf('!');
  let sheet = editor.sheet;
  let address = text;
  if (bang !== -1) {
    const raw = text.slice(0, bang);
    const name = /^'(.*)'$/.test(raw) ? raw.slice(1, -1).replaceAll("''", "'") : raw;
    const found = editor.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (found === undefined) return;
    sheet = found.id;
    address = text.slice(bang + 1);
  }
  const { rowCount, columnCount } = editor.workbook.layout(sheet);
  const range = parseSelection(address.replaceAll('$', ''), rowCount, columnCount, allowGrowth);
  return range === undefined ? undefined : { sheet, range };
}

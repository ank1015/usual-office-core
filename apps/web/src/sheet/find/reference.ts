import { type CellRef, type DefinedName, type Range, toA1 } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';
import { sheetPrefix } from '../formula/tokens.ts';
import { parseSelection } from '../gridSelection.ts';

export type Reference = { sheet: string; range: Range };
type Source = Pick<Editor, 'workbook' | 'sheets' | 'sheet'>;

const SHEET_REFERENCE = /^(?:'((?:[^']|'')+)'|([^'!]+))!(.+)$/;
const ADDRESS = /^(?:\$?[a-z]+\$?\d+(?::\$?[a-z]+\$?\d+)?|\$?[a-z]+:\$?[a-z]+|\$?\d+:\$?\d+)$/i;

export function resolveReference(
  { workbook, sheets, sheet }: Source,
  input: string,
  names = workbook.definedNames(),
): Reference | undefined {
  return resolve(input, sheet, new Set());

  function resolve(text: string, from: string, seen: Set<string>): Reference | undefined {
    const bare = text.trim().replace(/^=/, '').trim();
    const qualified = SHEET_REFERENCE.exec(bare);
    const sheetName = qualified?.[1]?.replaceAll("''", "'") ?? qualified?.[2]?.trim();
    const target =
      sheetName === undefined
        ? sheets.find((s) => s.id === from)
        : sheets.find((s) => s.name.toLowerCase() === sheetName.toLowerCase());
    if (!target) return;

    const address = (qualified?.[3] ?? bare).trim();
    if (ADDRESS.test(address)) {
      if (target.hidden) return;
      const { rowCount, columnCount } = workbook.layout(target.id);
      const range = parseSelection(address.replaceAll('$', ''), rowCount, columnCount);
      if (range !== undefined) return { sheet: target.id, range };
    }

    const named = names.filter((n) => n.name.toLowerCase() === address.toLowerCase());
    const definition =
      named.find((n) => n.scope === target.id) ?? named.find((n) => n.scope === undefined);
    if (!definition || seen.has(definition.id)) return;
    seen.add(definition.id);
    return resolve(definition.refersTo, definition.sheet, seen);
  }
}

/** Resolves a definition read from the workbook without looking it up by name again. */
export function resolveName(source: Source, definition: DefinedName, names: DefinedName[]) {
  return resolveReference({ ...source, sheet: definition.sheet }, definition.refersTo, names);
}

export function absoluteCell({ row, col }: CellRef) {
  return `$${toA1(row, col).replace(/\d+$/, (digits) => `$${digits}`)}`;
}

export function referenceText(sheet: string, range: Range) {
  const first = absoluteCell({ row: range.startRow, col: range.startCol });
  const last = absoluteCell({ row: range.endRow, col: range.endCol });
  return `${sheetPrefix(sheet)}${first === last ? first : `${first}:${last}`}`;
}

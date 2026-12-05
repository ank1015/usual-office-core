// The workbook's tables as formulas being typed read them: to outline what a table reference
// names and to suggest tables and their columns. Read once per change of the workbook.

import type { Workbook } from '@usual-office/core/sheets';

import { type Editor, useEditor } from '../editor.tsx';
import type { FormulaTable, RefContext } from './tableRefs.ts';

let cache: { workbook: Workbook; version: number; tables: FormulaTable[] } | undefined;

/** Every table of the workbook, on every sheet. */
export function formulaTables(editor: Pick<Editor, 'workbook' | 'version' | 'sheets'>) {
  const { workbook, version, sheets } = editor;
  if (cache?.workbook === workbook && cache.version === version) return cache.tables;
  const tables = sheets.flatMap((sheet) =>
    workbook.tables(sheet.id).map((t): FormulaTable => ({
      name: t.name,
      sheet: sheet.name,
      area: t.range,
      hasHeader: t.hasHeader,
      columns: t.columns.map((c) => c.name),
    })),
  );
  cache = { workbook, version, tables };
  return tables;
}

/**
 * What the formula being edited reads its references in: the tables, the defined names its
 * sheet sees, and its cell.
 */
export function refContext(editor: Editor): RefContext {
  const session = editor.edit.get();
  const origin = session?.origin;
  const sheet = editor.sheets.find((s) => s.id === origin?.sheet)?.name;
  const on = origin?.sheet ?? editor.sheet;
  const names = editor.workbook
    .definedNames()
    .filter((n) => n.scope === undefined || n.scope === on)
    .map((n) => ({ name: n.name, refersTo: n.refersTo, comment: n.comment }));
  return {
    tables: formulaTables(editor),
    names,
    at:
      origin === undefined || sheet === undefined
        ? undefined
        : { sheet, row: origin.row, col: origin.col },
  };
}

export function useRefContext(): RefContext {
  return refContext(useEditor());
}

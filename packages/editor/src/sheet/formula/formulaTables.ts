// The workbook's tables as formulas being typed read them: to outline what a table reference
// names and to suggest tables and their columns. Read once per table/sheet change of the workbook.

import type { DefinedName, Sheets } from '@usual-office/core/sheets';

import { type Editor, type PartVersions, useEditor } from '../editor.tsx';
import type { FormulaTable, RefContext } from './tableRefs.ts';

// Shared by every editor on the page: kept by workbook and versions, read again for another.
let tablesCache:
  | {
      workbook: Sheets;
      tablesVersion: number;
      sheetsVersion: number;
      version: number;
      hasParts: boolean;
      tables: FormulaTable[];
    }
  | undefined;

// Shared by every editor on the page: kept by workbook and version, read again for another.
let namesCache:
  | {
      workbook: Sheets;
      version: number;
      names: DefinedName[];
    }
  | undefined;

/** Every table of the workbook, on every sheet. */
export function formulaTables(
  editor: Pick<Editor, 'workbook' | 'version' | 'sheets'> & {
    parts?: Pick<PartVersions, 'tables' | 'sheets'>;
  },
) {
  const { workbook, version, sheets, parts } = editor;
  const hasParts = parts !== undefined;
  const tablesVersion = parts?.tables ?? version;
  const sheetsVersion = parts?.sheets ?? version;
  if (
    tablesCache?.workbook === workbook &&
    tablesCache.hasParts === hasParts &&
    (hasParts
      ? tablesCache.tablesVersion === tablesVersion && tablesCache.sheetsVersion === sheetsVersion
      : tablesCache.version === version)
  ) {
    return tablesCache.tables;
  }
  const tables = sheets.flatMap((sheet) =>
    sheet.hasTables === false
      ? []
      : workbook.tables(sheet.id).map((t): FormulaTable => ({
          name: t.name,
          sheet: sheet.name,
          area: t.range,
          hasHeader: t.hasHeader,
          columns: t.columns.map((c) => c.name),
        })),
  );
  tablesCache = { workbook, tablesVersion, sheetsVersion, version, hasParts, tables };
  return tables;
}

/** Workbook defined names, cached per `(workbook, version)` so formula keystrokes avoid repeated WASM calls. */
export function cachedDefinedNames(workbook: Sheets, version: number): DefinedName[] {
  if (namesCache?.workbook === workbook && namesCache.version === version) {
    return namesCache.names;
  }
  const names = workbook.definedNames();
  namesCache = { workbook, version, names };
  return names;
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
  const names = cachedDefinedNames(editor.workbook, editor.version)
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

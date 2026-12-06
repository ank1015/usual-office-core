// The workbook file (DOCS-BOOK-010): Download a copy writes the whole workbook as one `.uoffice`
// file, and opening one makes a new workbook with the same tabs.

import { fileName, saveBlob } from '../editor/ribbon/download.ts';
import { openWorkbookFile, type WorkbookFile, workbookFile } from '../storage.ts';

export const WORKBOOK_EXTENSION = 'uoffice';
const REFUSED = "This file isn't a Usual Office workbook.";

/** Downloads the whole workbook, its open edits saved first. */
export async function downloadWorkbook(book: string, flush?: () => Promise<void>) {
  await flush?.();
  const file = await workbookFile(book);
  saveBlob(
    new Blob([JSON.stringify(file)], { type: 'application/json' }),
    fileName(file.name, WORKBOOK_EXTENSION),
  );
}

/** Whether this is a workbook file's name. */
export function isWorkbookFile(name: string) {
  return name.toLowerCase().endsWith('.' + WORKBOOK_EXTENSION);
}

function valid(file: unknown): file is WorkbookFile {
  if (file === null || typeof file !== 'object') return false;
  const f = file as Partial<WorkbookFile>;
  return (
    f.format === 'usual-office-workbook' &&
    f.version === 1 &&
    typeof f.id === 'string' &&
    typeof f.name === 'string' &&
    Array.isArray(f.tabs) &&
    f.tabs.length > 0 &&
    (f.sheets === null || typeof f.sheets === 'string') &&
    f.tabs.every(
      (t) =>
        typeof t.id === 'string' &&
        typeof t.name === 'string' &&
        ((t.kind === 'document' && typeof t.content === 'string') ||
          (t.kind === 'sheet' && typeof t.sheet === 'string' && typeof f.sheets === 'string')),
    )
  );
}

/** Opens a workbook file as a new workbook, or refuses it. */
export async function openWorkbook(file: File) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error(REFUSED);
  }
  if (!valid(parsed)) throw new Error(REFUSED);
  return openWorkbookFile(parsed);
}

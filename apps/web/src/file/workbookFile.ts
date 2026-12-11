// The workbook file (DOCS-BOOK-010): Download a copy writes the whole workbook as one `.uoffice`
// file, Export some of its tabs, and opening one makes a new workbook with the same tabs.

import { Canvas, loadCanvas } from '@usual-office/core/canvas';
import { loadBook } from '@usual-office/core/book';
import { loadSheets } from '@usual-office/core/sheets';

import { fileName, saveBlob } from '../editor/ribbon/download.ts';
import { namedAssets } from '@usual-office/core';

import { openWorkbookFile, type WorkbookFile, workbookFile } from '../storage.ts';
import { chosenSheetsJson } from './exportSheets.ts';

export const WORKBOOK_EXTENSION = 'uoffice';
const REFUSED = "This file isn't a Usual Office workbook.";

/** Only these tabs of a workbook file, under this name; their sheets keep what they read. */
function chosen(file: WorkbookFile, ids: ReadonlySet<string>, name: string): WorkbookFile {
  const tabs = file.tabs.filter((t) => ids.has(t.id));
  const keep = new Set(tabs.flatMap((t) => (t.sheet ? [t.sheet] : [])));
  const sheets = keep.size && file.sheets !== null ? chosenSheetsJson(file.sheets, keep) : null;
  // Only the pictures the chosen tabs name.
  const named = new Set(
    namedAssets([...tabs.map((t) => t.content ?? ''), sheets ?? ''].join('\n')),
  );
  const assets = Object.fromEntries(
    Object.entries(file.assets ?? {}).filter(([asset]) => named.has(asset)),
  );
  const { assets: _all, ...rest } = file;
  return { ...rest, name, tabs, sheets, ...(Object.keys(assets).length && { assets }) };
}

/**
 * Downloads the workbook, its open edits saved first: every tab, or only the tabs chosen, the
 * file then named as given (DOCS-BOOK-010).
 */
export async function downloadWorkbook(
  book: string,
  flush?: () => Promise<void>,
  only?: { ids: ReadonlySet<string>; name: string },
) {
  await Promise.all([loadBook(), flush?.()]);
  const whole = await workbookFile(book);
  if (
    only &&
    whole.sheets !== null &&
    whole.tabs.some((t) => only.ids.has(t.id) && t.sheet !== undefined)
  ) {
    await loadSheets();
  }
  const file = only ? chosen(whole, only.ids, only.name) : whole;
  saveBlob(
    new Blob([JSON.stringify(file)], { type: 'application/json' }),
    fileName(file.name, WORKBOOK_EXTENSION),
  );
}

/** Whether this is a workbook file's name. */
export function isWorkbookFile(name: string) {
  return name.toLowerCase().endsWith('.' + WORKBOOK_EXTENSION);
}

/** Whether a canvas tab's file is a canvas's native file (CANVAS-IO-011). */
function validCanvas(json: string): boolean {
  try {
    using canvas = Canvas.fromJson(json);
    return canvas.pages().length > 0;
  } catch {
    return false;
  }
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
    (f.assets === undefined ||
      (typeof f.assets === 'object' &&
        f.assets !== null &&
        Object.values(f.assets).every((bytes) => typeof bytes === 'string'))) &&
    f.tabs.every(
      (t) =>
        typeof t.id === 'string' &&
        typeof t.name === 'string' &&
        ((t.kind === 'document' && typeof t.content === 'string') ||
          (t.kind === 'sheet' && typeof t.sheet === 'string' && typeof f.sheets === 'string') ||
          ((t.kind === 'canvas' || t.kind === 'html') &&
            typeof t.canvas === 'string' &&
            validCanvas(t.canvas)) ||
          (t.kind === 'slides' && typeof t.slides === 'string')),
    )
  );
}

/** Opens a workbook file as a new workbook, or refuses it. */
export async function openWorkbook(file: File) {
  const [text] = await Promise.all([file.text(), loadBook()]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(REFUSED);
  }
  if (
    parsed !== null &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { tabs?: unknown }).tabs) &&
    (parsed as { tabs: { kind?: unknown }[] }).tabs.some(
      (t) => t?.kind === 'canvas' || t?.kind === 'html',
    )
  ) {
    await loadCanvas();
  }
  if (!valid(parsed)) throw new Error(REFUSED);
  return openWorkbookFile(parsed);
}

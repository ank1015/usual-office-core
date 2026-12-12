// The workbook file (DOCS-BOOK-010): Download a copy writes the whole workbook as one `.uoffice`
// file, Export some of its tabs, and opening one makes a new workbook with the same tabs. The
// format is `@usual-office/core/io`'s; this is the editor's glue to its backend.

import { load } from '@usual-office/core';
import { Canvas } from '@usual-office/core/canvas';
import {
  chooseWorkbookTabs,
  readWorkbookFile,
  WORKBOOK_FILE_EXTENSION,
  writeWorkbookFile,
  type WorkbookFile,
} from '@usual-office/core/io';

import { fileName, saveBlob } from '../editor/ribbon/download.ts';
import type { Backend } from '@usual-office/core/backend';
import type { Session } from '@usual-office/session';
import { openWorkbookFile, workbookFile } from '../workbook/create.ts';
import { chosenSheetsJson } from './exportSheets.ts';

export const WORKBOOK_EXTENSION = WORKBOOK_FILE_EXTENSION;
const REFUSED = "This file isn't a Usual Office workbook.";

/**
 * Downloads the workbook, its open edits saved first: every tab, or only the tabs chosen, the
 * file then named as given (DOCS-BOOK-010).
 */
export async function downloadWorkbook(
  session: Session,
  flush?: () => Promise<void>,
  only?: { ids: ReadonlySet<string>; name: string },
) {
  await Promise.all([load({ engines: ['book'] }), flush?.()]);
  const whole = await workbookFile(session);
  if (
    only &&
    whole.sheets !== null &&
    whole.tabs.some((t) => only.ids.has(t.id) && t.part !== undefined)
  ) {
    await load({ engines: ['sheets'] });
  }
  // The chosen sheets keep what they read (DOCS-BOOK-009).
  const file = only
    ? chooseWorkbookTabs(whole, only.ids, { name: only.name, keepSheets: chosenSheetsJson })
    : whole;
  saveBlob(
    new Blob([writeWorkbookFile(file)], { type: 'application/json' }),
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

/** Opens a workbook file as a new workbook in `backend`, or refuses it. */
export async function openWorkbook(backend: Backend, file: File) {
  const [text] = await Promise.all([file.text(), load({ engines: ['book'] })]);
  let read: WorkbookFile;
  try {
    read = readWorkbookFile(text);
  } catch {
    throw new Error(REFUSED);
  }
  const canvases = read.tabs.flatMap((t) => (t.canvas === undefined ? [] : [t.canvas]));
  if (canvases.length) {
    await load({ engines: ['canvas'] });
    if (!canvases.every(validCanvas)) throw new Error(REFUSED);
  }
  return openWorkbookFile(backend, read);
}

// The tab just added on this page (SLIDES-TAB-003, for every tab kind): while nothing else has
// changed the workbook here since, one undo in it, with nothing of its own to undo, takes it away.
let added: { book: string; tab: string; sheet?: string | undefined } | undefined;

/** A New Document, Sheet, Canvas, HTML Page or Presentation tab was added. */
export function noteAdded(book: string, tab: string, sheet?: string): void {
  added = { book, tab, sheet };
}

/** Another change was made here: the added tab stays. */
export function forgetAdded(): void {
  added = undefined;
}

/** Whether `tab` (a tab's ID, or a sheet tab's grid sheet) is the one just added. */
export const canUndoAdded = (tab: string | undefined) =>
  !!tab && (added?.tab === tab || added?.sheet === tab);

/** Takes the tab away when it is the one just added; whether it did. */
export async function undoAdded(tab: string | undefined): Promise<boolean> {
  if (!tab || !canUndoAdded(tab) || !added) return false;
  const { book, tab: id } = added;
  added = undefined;
  const { removeDocument } = await import('./indexeddb/storage.ts');
  await removeDocument(book, id);
  return true;
}

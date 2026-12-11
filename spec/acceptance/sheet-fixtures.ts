import { expect, type Page } from '@playwright/test';
import { newDocument } from './doc-fixtures.ts';

export async function addGrid(page: Page) {
  const previous = page.url();
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Sheet', exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(previous);
  const active = page
    .getByRole('tablist', { name: 'Documents' })
    .getByRole('tab', { selected: true });
  await expect(active).toHaveAttribute('data-sheet-id', /.+/);
  const sheet = await active.getAttribute('data-sheet-id');
  await expect(page.locator('.sheet-surface')).toHaveAttribute('data-sheet', sheet ?? '');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
}

export async function newSheetWorkbook(page: Page) {
  await newDocument(page);
  await addGrid(page);
}

/** Grid fixtures exercise the shipped native snapshot and the same workbook route as the tab bar. */
export async function openSheetFixture(page: Page, native: string) {
  await newDocument(page);
  const workbookId = page.url().split('#/book/')[1]?.split('/')[0];
  if (!workbookId) throw new Error('Workbook did not open');
  const tabId = await page.evaluate(
    async ({ book, content }) => {
      const sheets = JSON.parse(content).sheets as {
        id: string;
        name: string;
        color?: string;
        hidden?: boolean;
      }[];
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('usual-office-documents');
        req.addEventListener('success', () => resolve(req.result));
        req.addEventListener('error', () => reject(req.error));
      });
      const tx = db.transaction(['workbooks', 'tabs', 'checkpoints', 'chunks'], 'readwrite');
      const workbooks = tx.objectStore('workbooks');
      const tabs = tx.objectStore('tabs');
      const checkpoints = tx.objectStore('checkpoints');
      const chunks = tx.objectStore('chunks');
      const common = {
        book,
        bookName: 'Untitled workbook',
        createdAt: 1,
        updatedAt: 1,
        lastOpenedAt: 1,
      };
      const ids = sheets.map(() => crypto.randomUUID());
      const bookReq = workbooks.get(book);
      bookReq.addEventListener('success', () => {
        const bookRec = bookReq.result as
          | {
              id: string;
              revision: number;
              book: {
                id: string;
                name: string;
                timezone: string;
                tabs: {
                  id: string;
                  kind: string;
                  name: string;
                  sheet?: string;
                  color?: string;
                  hidden?: boolean;
                }[];
              };
              contents: Record<string, number>;
            }
          | undefined;
        if (!bookRec) return;
        const offset = bookRec.book.tabs.length;
        sheets.forEach((sheet, i) => {
          const id = ids[i] ?? crypto.randomUUID();
          bookRec.book.tabs.push({
            id,
            kind: 'sheet',
            name: sheet.name,
            sheet: sheet.id,
            ...(sheet.color && { color: sheet.color }),
            ...(sheet.hidden && { hidden: true }),
          });
          tabs.put({
            ...common,
            id,
            name: sheet.name,
            kind: 'sheet',
            sheet: sheet.id,
            ...(sheet.color && { color: sheet.color }),
            ...(sheet.hidden && { hidden: true }),
            tab: offset + i,
          });
        });
        bookRec.contents['sheets'] = bookRec.revision;
        workbooks.put(bookRec);
        const owner = book + '/sheets';
        checkpoints.put({
          id: owner,
          book,
          engine: 'sheets',
          revision: bookRec.revision,
          json: content,
          updatedAt: 1,
        });
        const cursorReq = chunks.index('by_owner').openKeyCursor(IDBKeyRange.only(owner));
        cursorReq.addEventListener('success', () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          chunks.delete(cursor.primaryKey);
          cursor.continue();
        });
      });
      await new Promise<void>((resolve, reject) => {
        tx.addEventListener('complete', () => resolve());
        tx.addEventListener('abort', () => reject(tx.error));
      });
      db.close();
      return ids[0];
    },
    { book: workbookId, content: native },
  );
  // Loaded again: the page's open copy of the workbook still has the book that was replaced.
  await page.goto('/#/book/' + workbookId + '/' + tabId);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet', exact: true })).toBeVisible();
}

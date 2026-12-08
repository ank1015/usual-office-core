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
        const req = indexedDB.open('usual-office-documents', 1);
        req.addEventListener('success', () => resolve(req.result));
        req.addEventListener('error', () => reject(req.error));
      });
      const tx = db.transaction('documents', 'readwrite');
      const store = tx.objectStore('documents');
      const common = {
        book,
        bookName: 'Untitled workbook',
        createdAt: 1,
        updatedAt: 1,
        lastOpenedAt: 1,
      };
      // Written as a workbook saved before the log: its book is worked out from these records
      // when it opens (spec/changes CHANGE-LOG-009).
      store.delete(book + '/book');
      store.add({ ...common, id: book + '/sheets', kind: 'sheets', name: '', tab: -1, content });
      const ids = sheets.map((sheet, i) => {
        const id = crypto.randomUUID();
        store.add({
          ...common,
          ...sheet,
          sheet: sheet.id,
          id,
          kind: 'sheet',
          tab: i + 1,
          content: '',
        });
        return id;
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

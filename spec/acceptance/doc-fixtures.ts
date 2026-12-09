import { expect, type Page } from '@playwright/test';

export const text = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });
export const paragraphs = (page: Page) => text(page).getByRole('paragraph');

export async function newDocument(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  // The first workbook of a page waits for the engine to compile, which on CI's runners, with
  // four browsers at once, can take longer than an assertion's usual five seconds.
  await expect(text(page)).toBeFocused({ timeout: 15_000 });
}
export async function addDocument(page: Page) {
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(text(page)).toBeFocused();
}
export async function openFixture(page: Page, name: string, content: string, sourceUrl?: string) {
  if (sourceUrl) {
    await page.goto(sourceUrl);
    await newTab(page);
  } else await newDocument(page);
  const id = page.url().split('/').at(-1);
  if (!id) throw new Error('Missing document ID');
  await page.evaluate(
    async (record) => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('success', () => {
          const db = open.result,
            tx = db.transaction('documents', 'readwrite');
          // Written as a workbook saved before the log: its book is worked out from its records
          // when it opens (spec/changes CHANGE-LOG-009).
          tx.objectStore('documents').delete(record.book + '/book');
          tx.objectStore('documents').put({
            ...record,
            createdAt: 1,
            updatedAt: 1,
            lastOpenedAt: 1,
          });
          tx.addEventListener('complete', () => {
            db.close();
            resolve();
          });
          tx.addEventListener('error', () => reject(tx.error));
        });
        open.addEventListener('error', () => reject(open.error));
      });
    },
    {
      id,
      name,
      content,
      book: page.url().split('/').at(-2),
      bookName: sourceUrl ? 'Untitled workbook' : name,
      tab: sourceUrl ? 1 : 0,
    },
  );
  await page.reload();
}

export async function newTab(page: Page) {
  const url = page.url();
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Document', exact: true }).click();
  await expect(page).not.toHaveURL(url);
  await expect(text(page)).toBeFocused();
}

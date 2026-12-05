import { expect, type Page } from '@playwright/test';

export const text = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });
export const paragraphs = (page: Page) => text(page).getByRole('paragraph');

export async function newDocument(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New document', exact: true }).click();
  await expect(text(page)).toBeFocused();
}
export async function addDocument(page: Page) {
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByRole('button', { name: 'New document', exact: true }).click();
  await expect(text(page)).toBeFocused();
}
export async function openFixture(page: Page, name: string, content: string) {
  await newDocument(page);
  const id = page.url().split('/').at(-1);
  if (!id) throw new Error('Missing document ID');
  await page.evaluate(
    async (record) => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('success', () => {
          const db = open.result,
            tx = db.transaction('documents', 'readwrite');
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
    { id, name, content },
  );
  await page.reload();
}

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
          const db = open.result;
          const tx = db.transaction(['workbooks', 'tabs', 'checkpoints', 'chunks'], 'readwrite');
          const workbooks = tx.objectStore('workbooks');
          const tabs = tx.objectStore('tabs');
          const checkpoints = tx.objectStore('checkpoints');
          const chunks = tx.objectStore('chunks');
          const bookReq = workbooks.get(record.book);
          bookReq.addEventListener('success', () => {
            const bookRec = bookReq.result as
              | {
                  id: string;
                  revision: number;
                  book: { id: string; name: string; tabs: { id: string; name: string }[] };
                  contents: Record<string, number>;
                  updatedAt: number;
                }
              | undefined;
            if (!bookRec) return;
            if (!record.keepBookName) bookRec.book.name = record.bookName;
            const entry = bookRec.book.tabs.find((t) => t.id === record.id);
            if (entry) entry.name = record.name;
            bookRec.contents[record.id] = bookRec.revision;
            workbooks.put(bookRec);
            checkpoints.put({
              id: record.id,
              book: record.book,
              engine: 'document',
              revision: bookRec.revision,
              json: record.content,
              updatedAt: 1,
            });
            const cursorReq = chunks.index('by_owner').openKeyCursor(IDBKeyRange.only(record.id));
            cursorReq.addEventListener('success', () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              chunks.delete(cursor.primaryKey);
              cursor.continue();
            });
          });
          const tabReq = tabs.get(record.id);
          tabReq.addEventListener('success', () => {
            const prev = (tabReq.result as Record<string, unknown> | undefined) ?? {};
            tabs.put({
              ...prev,
              id: record.id,
              book: record.book,
              bookName: record.keepBookName
                ? ((prev['bookName'] as string | undefined) ?? record.bookName)
                : record.bookName,
              name: record.name,
              tab: (prev['tab'] as number | undefined) ?? record.tab,
              createdAt: 1,
              updatedAt: 1,
              lastOpenedAt: 1,
            });
          });
          tx.addEventListener('complete', () => {
            db.close();
            resolve();
          });
          tx.addEventListener('abort', () => reject(tx.error));
          tx.addEventListener('error', () => reject(tx.error));
        });
        open.addEventListener('error', () => reject(open.error));
      });
    },
    {
      id,
      name,
      content,
      book: page.url().split('/').at(-2) ?? '',
      bookName: sourceUrl ? 'Untitled workbook' : name,
      keepBookName: Boolean(sourceUrl),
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

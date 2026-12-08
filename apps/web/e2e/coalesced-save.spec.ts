import { expect, type Page, test } from '@playwright/test';
import { newDocument, paragraphs, text } from '../../../spec/acceptance/doc-fixtures.ts';

// DOCS-TAB-005, DOCS-PERF-BOUNDARY-001: exercise the real database and the lifecycle transition before the save timer.
test('a burst writes one complete history and closing immediately preserves the last edit', async ({
  page,
  context,
}) => {
  await newDocument(page);
  // Writes are counted by transaction: a change's commit, then its fold (CHANGE-LOG-006).
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof original>) {
      if (args[1] === 'readwrite')
        document.body.dataset['writes'] = String(Number(document.body.dataset['writes'] ?? 0) + 1);
      return original.apply(this, args);
    };
  });
  await text(page).evaluate((el) => {
    for (const key of 'draft')
      el.dispatchEvent(
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: key,
        }),
      );
  });
  await expect(page.getByRole('status').first()).toHaveText('Saved to this device');
  // One commit for the burst's five changes, one fold of the content they leave.
  await expect(page.locator('body')).toHaveAttribute('data-writes', '2');
  const url = page.url();
  await page.keyboard.insertText('!');
  await page.close({ runBeforeUnload: true });
  const reopened = await context.newPage();
  await reopened.goto(url);
  await expect(paragraphs(reopened)).toHaveText('draft!');
  // Six keystrokes in one paragraph are one change in Show Changes, kept with their count, once
  // the record is brought up to the log.
  await expect.poll(() => history(reopened, url)).toEqual(['insertText ×6']);
});

function history(reopened: Page, url: string) {
  return reopened.evaluate(
    async (id) =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('usual-office-documents');
        open.onsuccess = () => {
          const get = open.result.transaction('documents').objectStore('documents').get(id);
          get.onsuccess = () => {
            resolve(
              get.result.history.map(
                (entry: { action: string; count?: number }) =>
                  `${entry.action} ×${entry.count ?? 1}`,
              ),
            );
            open.result.close();
          };
        };
      }),
    url.split('/').at(-1) ?? '',
  );
}

// Decision 0004: the database the previous build wrote opens as it is, with no upgrade.
test('a version-one database opens unchanged, keeping its history', async ({ page }) => {
  await page.goto('/favicon.svg');
  const content = JSON.stringify({
    version: 1,
    doc: {
      page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
      blocks: [{ id: 'p1', style: 'Normal', runs: [{ text: 'Version one' }] }],
    },
  });
  await page.evaluate(
    async (json) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents', 1);
        open.addEventListener('upgradeneeded', () =>
          open.result.createObjectStore('documents', { keyPath: 'id' }),
        );
        open.addEventListener('success', () => {
          const tx = open.result.transaction('documents', 'readwrite');
          tx.objectStore('documents').put({
            id: 'old',
            book: 'test',
            bookName: 'Original title',
            tab: 0,
            name: 'Original title',
            content: json,
            createdAt: 1,
            lastOpenedAt: 1,
            updatedAt: 1,
            history: [{ at: 1, action: 'Imported' }],
          });
          tx.addEventListener('complete', () => {
            open.result.close();
            resolve();
          });
          tx.addEventListener('abort', () => reject(tx.error));
        });
      }),
    content,
  );
  await page.goto('/#/book/test/old');
  await expect(paragraphs(page)).toHaveText('Version one');
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Original title');
  await paragraphs(page).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('!');
  await page.close({ runBeforeUnload: true });
  const reopened = await page.context().newPage();
  await reopened.goto('/#/book/test/old');
  await expect(paragraphs(reopened)).toHaveText('Version one!');
  const stored = await reopened.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('success', () => {
          const db = open.result;
          const document = db.transaction('documents').objectStore('documents').get('old');
          document.addEventListener('success', () => {
            resolve({
              version: db.version,
              stores: [...db.objectStoreNames],
              name: document.result.name,
              history: document.result.history.map((h: { action: string }) => h.action),
            });
            db.close();
          });
        });
      }),
  );
  expect(stored).toEqual({
    version: 1,
    stores: ['documents'],
    name: 'Original title',
    history: ['Imported', 'insertText'],
  });
});

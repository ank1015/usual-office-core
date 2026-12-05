import { expect, test } from '@playwright/test';
import { newDocument, paragraphs, text } from '../../../spec/acceptance/doc-fixtures.ts';

// DOCS-TAB-005, DOCS-PERF-BOUNDARY-001: exercise the real database and the lifecycle transition before the save timer.
test('a burst writes one complete history and closing immediately preserves the last edit', async ({
  page,
  context,
}) => {
  await newDocument(page);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof original>) {
      if (this.name === 'documents')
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
  await expect(page.locator('body')).toHaveAttribute('data-writes', '1');
  const url = page.url();
  await page.keyboard.insertText('!');
  await page.close({ runBeforeUnload: true });
  const reopened = await context.newPage();
  await reopened.goto(url);
  await expect(paragraphs(reopened)).toHaveText('draft!');
  const actions = await reopened.evaluate(
    async (id) =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('usual-office-documents');
        open.onsuccess = () => {
          const get = open.result.transaction('documents').objectStore('documents').get(id);
          get.onsuccess = () => {
            resolve(get.result.history.map((entry: { action: string }) => entry.action));
            open.result.close();
          };
        };
      }),
    url.split('/').at(-1) ?? '',
  );
  expect(actions).toEqual(Array<string>(6).fill('insertText'));
});

test('upgrading a version-one database preserves the file, its history and concurrent title', async ({
  page,
}) => {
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
  await page.goto('/#/doc/old');
  await expect(paragraphs(page)).toHaveText('Version one');
  await page.evaluate(
    async (json) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('success', () => {
          const tx = open.result.transaction(['documents', 'pendingSaves'], 'readwrite');
          const files = tx.objectStore('documents');
          const file = files.get('old');
          file.addEventListener('success', () =>
            files.put({ ...file.result, name: 'Concurrent title' }),
          );
          tx.objectStore('pendingSaves').put({
            id: 'old',
            content: json.replace('Version one', 'Recovered'),
            history: [
              { at: 1, action: 'Imported' },
              { at: 2, action: 'insertText' },
            ],
            updatedAt: 2,
          });
          tx.addEventListener('complete', () => {
            open.result.close();
            resolve();
          });
        });
      }),
    content,
  );
  await page.reload();
  await expect(paragraphs(page)).toHaveText('Recovered');
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Concurrent title');
  const stored = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('success', () => {
          const db = open.result;
          const tx = db.transaction(['documents', 'pendingSaves']);
          const document = tx.objectStore('documents').get('old');
          const checkpoints = tx.objectStore('pendingSaves').count();
          tx.addEventListener('complete', () => {
            resolve({
              version: db.version,
              history: document.result.history,
              checkpoints: checkpoints.result,
            });
            db.close();
          });
        });
      }),
  );
  expect(stored).toEqual({
    version: 2,
    history: [
      { at: 1, action: 'Imported' },
      { at: 2, action: 'insertText' },
    ],
    checkpoints: 0,
  });
});

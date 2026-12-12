import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { load } from '../../../packages/core/src/index.ts';
import { docFromDocx } from '../../../packages/core/src/docs.ts';
import { newDocument, paragraphs } from '../../../spec/acceptance/doc-fixtures.ts';
import { readStoredTab, type StoredDocument } from '../../../spec/acceptance/idb.ts';

/** The stored record, read the way another tab would, with the database's version. */
function stored(page: Page, id: string) {
  return readStoredTab(page, id);
}

const idOf = (page: Page) => page.url().split('/').at(-1) ?? '';
const saved = (page: Page) =>
  expect(page.getByRole('status').first()).toHaveText('Saved to this device');

async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

// DOCS-TAB-005, decision 0038: upgrading from IndexedDB v1 to v2 waits cleanly if an older tab
// holds v1 open, shows a clear alert, and finishes upgrading automatically once the old tab closes.
test('upgrading from v1 to v2 waits for an older tab and continues automatically once it closes', async ({
  page,
  context,
}) => {
  const previous = await context.newPage();
  await previous.goto('/favicon.svg');
  await previous.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents', 1);
        open.addEventListener('upgradeneeded', () => {
          open.result.createObjectStore('documents', { keyPath: 'id' });
        });
        open.addEventListener('success', () => {
          Object.assign(globalThis, { v1Db: open.result });
          resolve();
        });
        open.addEventListener('error', () => reject(open.error));
      }),
  );
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('Close other Usual Office tabs');
  await previous.evaluate(() => {
    (globalThis as unknown as { v1Db?: IDBDatabase }).v1Db?.close();
  });
  await expect(page.getByRole('button', { name: 'New workbook', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeFocused({
    timeout: 15_000,
  });
  await page.keyboard.insertText('Current build');
  await saved(page);
  expect(await stored(page, idOf(page))).toMatchObject({
    version: 3,
    stores: ['assets', 'checkpoints', 'chunks', 'logs', 'versions', 'workbooks'],
  });
});

// DOCS-TAB-005, DOCS-PERF-BOUNDARY-001: hiding the tab writes pending edits without waiting for
// the save window.
test('hiding the tab saves at once', async ({ page, context }) => {
  await newDocument(page);
  const id = idOf(page);
  const other = await context.newPage();
  await other.goto('/favicon.svg');

  // The change is committed and the tab's checkpoint folded from it (CHANGE-LOG-006).
  await page.keyboard.insertText('Regular');
  await saved(page);
  await expect.poll(async () => (await stored(other, id)).file?.content).toContain('Regular');

  await page.keyboard.insertText(' then hidden');
  await hide(page);
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(other, id)).file?.content ?? '{}').doc.blocks[0].runs[0].text,
    )
    .toBe('Regular then hidden');
  await saved(page);
});

test('leaving the editor saves the last edit at once', async ({ page }) => {
  await newDocument(page);
  const id = idOf(page);
  await page.keyboard.insertText('Left behind');
  await page.getByRole('button', { name: 'Back to the workspace' }).click();
  // Committed as the editor closes, and folded once accepted.
  await expect
    .poll(async () => {
      const file = (await stored(page, id)).file;
      return [
        JSON.parse(file?.content ?? '{}').doc?.blocks[0].runs[0]?.text,
        file?.history.map((h) => h.action),
      ];
    })
    .toEqual(['Left behind', ['insertText']]);
});

// A closing save writes the whole record without reading it first; it must still keep what
// other tabs changed in the meantime.
test('a closing save keeps a rename from another tab and never brings a deleted file back', async ({
  page,
  context,
}) => {
  await newDocument(page);
  const url = page.url();
  const id = idOf(page);
  const other = await context.newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'More actions for Untitled workbook' }).click();
  await other.getByRole('menuitem', { name: 'Rename' }).click();
  await other.getByRole('textbox', { name: 'Workbook name' }).fill('Renamed elsewhere');
  await other.keyboard.press('Enter');
  await expect(other.getByRole('link', { name: 'Renamed elsewhere' })).toBeVisible();

  await page.keyboard.insertText('Edited');
  await saved(page);
  await page.keyboard.insertText('!');
  await page.close({ runBeforeUnload: true });
  expect((await stored(other, id)).file?.bookName).toBe('Renamed elsewhere');

  // The last change is in the log, committed as the page closed or kept for the next page to
  // commit (CHANGE-LOG-011); the record is brought up to it when the tab is next open.
  const editor = await context.newPage();
  await editor.goto(url);
  await expect(paragraphs(editor)).toHaveText('Edited!');
  await expect
    .poll(async () => {
      const file = (await stored(other, id)).file;
      return [file?.bookName, JSON.parse(file?.content ?? '{}').doc.blocks[0].runs[0].text];
    })
    .toEqual(['Renamed elsewhere', 'Edited!']);
  await other.getByRole('button', { name: 'More actions for Renamed elsewhere' }).click();
  await other.getByRole('menuitem', { name: 'Delete' }).click();
  await other
    .getByRole('dialog', { name: 'Delete Renamed elsewhere?' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(other.getByRole('link', { name: 'Renamed elsewhere' })).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'New workbook' })).toBeVisible();
  await editor.close({ runBeforeUnload: true });
  expect((await stored(other, id)).file).toBeUndefined();
});

// The worker writes the Word file from the last snapshot and the edits since, so a download in
// the save window has the latest text.
test('Download as Word has edits made since the last save', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.insertText('Saved part');
  await saved(page);
  await page.keyboard.insertText(', unsaved part');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Document', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download as Word Document (.docx)' }).click();
  const download = await downloading;
  await load();
  const read = docFromDocx(readFileSync(await download.path()));
  const first = read.doc.blocks[0];
  expect(first?.kind === 'paragraph' && first.runs?.map((r) => r.text).join('')).toBe(
    'Saved part, unsaved part',
  );
});

// A crash fires no page events, so what it can lose is what is not yet written. An edit is written
// once its burst is committed (the app's batch: at most 500 ms after its first edit) and its frame
// has painted, not after a save window: within a second another tab reads it.
test('an edit is stored soon after it paints, so a crash would keep it', async ({
  page,
  context,
}) => {
  await newDocument(page);
  const id = idOf(page);
  const other = await context.newPage();
  await other.goto('/favicon.svg');
  await page.bringToFront();
  await page.keyboard.insertText('Before the crash');
  await saved(page);
  await page.keyboard.insertText('!');
  await expect(async () => {
    const file = (await stored(other, id)).file;
    expect(JSON.parse(file?.content ?? '{}').doc.blocks[0].runs[0].text).toBe('Before the crash!');
    expect(file?.history.map((h) => [h.action, h.count ?? 1])).toEqual([['insertText', 2]]);
  }).toPass({ intervals: [100], timeout: 1000 });
});

/**
 * A checkpoint folded late by a page closing in another tab: it goes into `checkpoints` unless
 * the workbook was deleted. The book (names, order) is in `workbooks`, which it does not touch.
 */
function closingWrite(page: Page, record: StoredDocument) {
  return page.evaluate(
    (file) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const tx = db.transaction(['workbooks', 'checkpoints', 'chunks'], 'readwrite');
          const updatedAt = Date.now();
          const bookReq = tx.objectStore('workbooks').get(file.book);
          bookReq.addEventListener('success', () => {
            const bookRec = bookReq.result as { deleted?: true; revision?: number } | undefined;
            if (!bookRec || bookRec.deleted) return;
            tx.objectStore('checkpoints').put({
              id: file.id,
              book: file.book,
              engine: 'document',
              revision: bookRec.revision ?? 0,
              json: file.content,
              ...(file.history?.length && { history: file.history }),
              updatedAt,
            });
            const chunks = tx.objectStore('chunks');
            const cursorReq = chunks.index('by_owner').openKeyCursor(IDBKeyRange.only(file.id));
            cursorReq.addEventListener('success', () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              chunks.delete(cursor.primaryKey);
              cursor.continue();
            });
          });
          tx.addEventListener('complete', () => {
            db.close();
            resolve();
          });
          tx.addEventListener('abort', () => reject(tx.error));
          tx.addEventListener('error', () => reject(tx.error));
        });
      }),
    record,
  );
}

// A closing write that lands just after a rename or delete in another tab does not undo it.
test('a closing write that lands after a rename or delete elsewhere does not undo it', async ({
  page,
  context,
}) => {
  await newDocument(page);
  const id = idOf(page);
  await page.keyboard.insertText('Closing content');
  await saved(page);
  // The record once the accepted change is folded into it (CHANGE-LOG-006).
  await expect
    .poll(async () => (await stored(page, id)).file?.content)
    .toContain('Closing content');
  const before = (await stored(page, id)).file as StoredDocument;
  await page.close();

  const workspace = await context.newPage();
  await workspace.goto('/');
  await workspace.getByRole('button', { name: 'More actions for Untitled workbook' }).click();
  await workspace.getByRole('menuitem', { name: 'Rename' }).click();
  await workspace.getByRole('textbox', { name: 'Workbook name' }).fill('Renamed just now');
  await workspace.keyboard.press('Enter');
  await expect(workspace.getByRole('link', { name: 'Renamed just now' })).toBeVisible();

  const closing = await context.newPage();
  await closing.goto('/favicon.svg');
  await closingWrite(closing, before);
  await expect
    .poll(async () => (await stored(closing, id)).file?.bookName)
    .toBe('Renamed just now');
  expect(
    JSON.parse((await stored(closing, id)).file?.content ?? '{}').doc.blocks[0].runs[0].text,
  ).toBe('Closing content');

  await workspace.getByRole('button', { name: 'More actions for Renamed just now' }).click();
  await workspace.getByRole('menuitem', { name: 'Delete' }).click();
  await workspace
    .getByRole('dialog', { name: 'Delete Renamed just now?' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(workspace.getByRole('link', { name: 'Renamed just now' })).toHaveCount(0);
  await closingWrite(closing, { ...before, bookName: 'Renamed just now' });
  await expect.poll(async () => (await stored(closing, id)).file).toBeUndefined();
});

test('[DOCS-BOOK-003] a stale checkpoint cannot undo tab order, document name or workbook name', async ({
  page,
  context,
}) => {
  await newDocument(page);
  const id = idOf(page);
  await page.keyboard.insertText('Pending text');
  await saved(page);
  const stale = (await stored(page, id)).file as StoredDocument;
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Document', exact: true }).click();
  const tab = page.getByRole('tab', { name: 'Document 1', exact: true });
  await tab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Document name' }).fill('First draft');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'First draft' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move Right' }).click();
  await page.getByRole('textbox', { name: 'File name' }).fill('Drafts');
  await page.keyboard.press('Enter');
  const metadata = { bookName: 'Drafts', name: 'First draft', tab: 1 };
  await expect.poll(async () => (await stored(page, id)).file).toMatchObject(metadata);
  const closing = await context.newPage();
  await closing.goto('/favicon.svg');
  await closingWrite(closing, stale);
  await expect
    .poll(async () => (await stored(closing, id)).file)
    .toMatchObject({ ...metadata, content: stale.content });
});

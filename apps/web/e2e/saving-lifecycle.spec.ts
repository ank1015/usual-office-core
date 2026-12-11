import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { docFromDocx, load } from '../../../packages/core/src/node.ts';
import { newDocument, paragraphs } from '../../../spec/acceptance/doc-fixtures.ts';
import { readStoredTab } from '../../../spec/acceptance/idb-v2.ts';
import type { StoredDocument } from '@usual-office/session/indexeddb';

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
    version: 2,
    stores: ['assets', 'checkpoints', 'chunks', 'logs', 'tabs', 'versions', 'workbooks'],
  });
});

// DOCS-TAB-005, DOCS-PERF-BOUNDARY-001: hiding the tab writes pending edits without waiting for
// the save window, and every save announces the stored time to other tabs and data links.
test('hiding the tab saves at once and announces the stored time', async ({ page, context }) => {
  await newDocument(page);
  const id = idOf(page);
  const other = await context.newPage();
  await other.goto('/favicon.svg');
  await other.evaluate(() => {
    const channel = new BroadcastChannel('usual-office-documents:saves');
    const notices: { file: string; updatedAt: number }[] = [];
    Object.assign(globalThis, { notices });
    channel.addEventListener('message', ({ data }) => notices.push(data));
  });
  const notices = () =>
    other.evaluate(() => (globalThis as unknown as { notices: { updatedAt: number }[] }).notices);

  // The change is committed at once and the record folded from it (CHANGE-LOG-006); the last
  // notice is of the record as stored.
  const announced = async () =>
    (await notices()).at(-1)?.updatedAt === (await stored(other, id)).file?.updatedAt;
  await page.keyboard.insertText('Regular');
  await saved(page);
  await expect.poll(announced).toBe(true);

  await page.keyboard.insertText(' then hidden');
  await hide(page);
  await expect
    .poll(
      async () =>
        JSON.parse((await stored(other, id)).file?.content ?? '{}').doc.blocks[0].runs[0].text,
    )
    .toBe('Regular then hidden');
  await expect.poll(announced).toBe(true);
  await saved(page);
});

test('leaving the editor saves the last edit at once', async ({ page }) => {
  await newDocument(page);
  const id = idOf(page);
  await page.keyboard.insertText('Left behind');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  const file = (await stored(page, id)).file;
  expect(JSON.parse(file?.content ?? '{}').doc.blocks[0].runs[0].text).toBe('Left behind');
  expect(file?.history.map((h) => h.action)).toEqual(['insertText']);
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
// once its frame has painted, not after a save window: 150 ms later another tab reads it.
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
  await page.waitForTimeout(150);
  const file = (await stored(other, id)).file;
  expect(JSON.parse(file?.content ?? '{}').doc.blocks[0].runs[0].text).toBe('Before the crash!');
  expect(file?.history.map((h) => [h.action, h.count ?? 1])).toEqual([['insertText', 2]]);
});

/**
 * What a page closing in another tab does in IndexedDB v2: it folds its checkpoint into
 * `checkpoints` (respecting the `workbooks` tombstone and never touching `tabs`), and announces.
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
          let wrote = false;
          const bookReq = tx.objectStore('workbooks').get(file.book);
          bookReq.addEventListener('success', () => {
            const bookRec = bookReq.result as { deleted?: true; revision?: number } | undefined;
            if (!bookRec || bookRec.deleted) return;
            wrote = true;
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
            if (wrote) {
              const channel = new BroadcastChannel('usual-office-documents:saves');
              const notice = { file: file.id, book: file.book, updatedAt, content: true };
              // BroadcastChannel sends only to listeners in this origin.
              // oxlint-disable-next-line unicorn/require-post-message-target-origin
              channel.postMessage(notice);
              channel.close();
            }
            resolve();
          });
          tx.addEventListener('abort', () => reject(tx.error));
          tx.addEventListener('error', () => reject(tx.error));
        });
      }),
    record,
  );
}

// A closing write that lands just after a rename or delete in another tab, before that tab's
// notice reached it, is repaired by the tab that made the change.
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

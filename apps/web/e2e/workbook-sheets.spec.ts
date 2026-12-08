import { expect, test, type Page } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';
import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import type { StoredDocument } from '../src/storage.ts';

const tab = (p: Page, name: string) =>
  p.getByRole('tablist', { name: 'Documents' }).getByRole('tab', { name, exact: true });
const menu = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true });
const cell = (p: Page, address = 'A1') => p.getByRole('gridcell', { name: address, exact: true });
const input = (p: Page) => p.getByRole('textbox', { name: 'Cell input' });
async function write(p: Page, value: string) {
  await cell(p).click();
  await input(p).fill(value);
  await input(p).press('Enter');
}
async function select(p: Page, name: string) {
  const target = tab(p, name);
  await target.click();
  const sheet = await target.getAttribute('data-sheet-id');
  if (sheet) await expect(p.locator('.sheet-surface')).toHaveAttribute('data-sheet', sheet);
  else await expect(p.getByRole('group', { name: 'Document status' })).toBeVisible();
}
async function command(p: Page, name: string, action: string) {
  await tab(p, name).click({ button: 'right' });
  await menu(p, action).click();
}
async function records(p: Page) {
  return p.evaluate(
    () =>
      new Promise<StoredDocument[]>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents', 1);
        open.addEventListener('success', () => {
          const db = open.result,
            read = db.transaction('documents').objectStore('documents').getAll();
          read.addEventListener('success', () => {
            db.close();
            // The tabs' and grids' records: not the workbook's book and log (CHANGE-LOG-008).
            resolve((read.result as StoredDocument[]).filter((r) => typeof r.book === 'string'));
          });
          read.addEventListener('error', () => reject(read.error));
        });
        open.addEventListener('error', () => reject(open.error));
      }),
  );
}

test('New Sheet opens a grid and document and sheet switches preserve the workbook frame', async ({
  page,
}) => {
  await newDocument(page);
  const chrome = await page.locator('.editor-header, .doc-status, .doc-tabs').elementHandles();
  expect(chrome).toHaveLength(3);
  await addGrid(page);
  await write(page, '7');
  await addGrid(page);
  await write(page, '=Sheet1!A1*6');
  await expect(cell(page)).toHaveText('42');
  await select(page, 'Document 1');
  await command(page, 'Sheet1', 'Rename…');
  const rename = page.getByRole('textbox', { name: 'Sheet name' });
  await rename.fill('Sales');
  await rename.press('Enter');
  await expect(tab(page, 'Sales')).toBeVisible();
  await select(page, 'Sheet2');
  await cell(page).click();
  await expect(input(page)).toHaveValue('=Sales!A1*6');
  for (const node of chrome) expect(await node.evaluate((el) => el.isConnected)).toBe(true);
  await page.reload();
  await expect(cell(page)).toHaveText('42');
  await page.keyboard.press('Control+PageUp');
  await expect(tab(page, 'Sales')).toHaveAttribute('aria-selected', 'true');
});

test('moving and grouping a sheet from a document keeps the stored grids and mixed tabs in order', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await addGrid(page);
  await select(page, 'Document 1');
  await command(page, 'Sheet2', 'Reorder…');
  const reorder = page.getByRole('dialog', { name: 'Reorder selected sheet' });
  await reorder.getByRole('listbox', { name: 'Before sheet' }).selectOption({ label: 'Sheet1' });
  await reorder.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('tablist', { name: 'Documents' }).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet2',
    'Sheet1',
  ]);
  await page.getByRole('button', { name: 'Add Document' }).click();
  await menu(page, 'New Group…').click();
  const dialog = page.getByRole('dialog', { name: 'New Group' });
  await dialog.getByRole('checkbox', { name: 'Document 1' }).check();
  await dialog.getByRole('checkbox', { name: 'Sheet1' }).check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(tab(page, 'Group 1: Document 1')).toBeVisible();
  const rows = await records(page);
  const grids = rows.filter((r) => r.kind === 'sheet').toSorted((a, b) => a.tab - b.tab);
  expect(grids.map((r) => r.name)).toEqual(['Sheet1', 'Sheet2']);
  expect(grids.every((r) => r.content === '')).toBe(true);
  expect(grids[0]?.group?.id).toBe(rows.find((r) => r.name === 'Document 1')?.group?.id);
  const snapshots = rows.filter((r) => r.kind === 'sheets');
  expect(snapshots).toHaveLength(1);
  expect(JSON.parse(snapshots[0]?.content ?? '').sheets.map((s: { id: string }) => s.id)).toEqual(
    grids.map((g) => g.sheet),
  );
});

test('Create a Copy includes grids and Delete removes only the copied workbook', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await write(page, 'Original');
  const original = page.url().split('/').at(-2);
  const file = page.getByRole('button', { name: 'File', exact: true });
  await file.click();
  await menu(page, 'Create a Copy').click();
  await menu(page, 'Create a copy on this device').click();
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue(
    'Copy of Untitled workbook',
  );
  await expect(cell(page)).toHaveText('Original');
  const copy = page.url().split('/').at(-2);
  expect(copy).not.toBe(original);
  expect((await records(page)).filter((r) => r.book === copy)).toHaveLength(3);
  await file.click();
  await menu(page, 'Delete').click();
  await page
    .getByRole('dialog', { name: 'Delete Copy of Untitled workbook?' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();
  const remaining = await records(page);
  expect(remaining).toHaveLength(3);
  expect(remaining.every((r) => r.book === original)).toBe(true);
});

test('a second browser tab follows a sheet rename, cell edit and last sheet deletion', async ({
  page,
  context,
}) => {
  await newSheetWorkbook(page);
  const reader = await context.newPage();
  await reader.goto(page.url());
  await expect(cell(reader)).toBeVisible();
  await write(page, 'shared');
  await expect(cell(reader)).toHaveText('shared');
  await command(page, 'Sheet1', 'Rename…');
  const name = page.getByRole('textbox', { name: 'Sheet name' });
  await name.fill('Sales');
  await name.press('Enter');
  await expect(tab(reader, 'Sales')).toBeVisible();
  await command(page, 'Sales', 'Delete');
  await page
    .getByRole('dialog', { name: 'Delete Sales?' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(reader.getByRole('group', { name: 'Document status' })).toBeVisible();
  expect((await records(reader)).map((r) => r.name)).toEqual(['Document 1']);
  await addGrid(page);
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
});

test('undo and redo travel through cell edits across worksheets and visits to documents', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await addGrid(page);
  await select(page, 'Sheet1');
  await write(page, 'first');
  await select(page, 'Sheet2');
  await write(page, 'second');
  await select(page, 'Document 1');
  await select(page, 'Sheet1');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page)).toBeEmpty();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page)).toBeEmpty();
  await input(page).press('ControlOrMeta+Shift+z');
  await expect(cell(page)).toHaveText('first');
});
test('closing a sheet immediately after committing a cell preserves the edit', async ({
  page,
  context,
}) => {
  await newSheetWorkbook(page);
  const url = page.url();
  const reader = await context.newPage();
  await reader.goto(url);
  await cell(page).click();
  await input(page).fill('last edit');
  await input(page).press('Enter');
  await page.close({ runBeforeUnload: true });
  await reader.reload();
  await expect(cell(reader)).toHaveText('last edit');
});

test('a committed cell survives when the closing page cannot finish its deferred save', async ({
  page,
  context,
}) => {
  await newSheetWorkbook(page);
  const reader = await context.newPage();
  await reader.goto(page.url());
  await expect(cell(reader)).toBeVisible();

  await cell(page).click();
  await input(page).fill('committed before teardown');
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1_000);
  await page.evaluate(() => {
    // Simulate teardown before the browser receives the IndexedDB write or runs a callback.
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      if (mode === 'readwrite' && options?.durability === 'strict') {
        return {
          objectStore: () => ({ put: () => undefined }),
          commit: () => undefined,
          addEventListener: () => undefined,
        } as unknown as IDBTransaction;
      }
      return transaction.call(this, stores, mode, options);
    };
    for (const [target, name] of [
      [document, 'visibilitychange'],
      [window, 'pagehide'],
    ] as const)
      target.addEventListener(name, (event: Event) => event.stopImmediatePropagation(), {
        capture: true,
      });
  });
  await input(page).press('Enter');
  await page.close();

  await cell(reader, 'B1').click();
  await input(reader).fill('committed in the other tab');
  await input(reader).press('Enter');
  await reader.reload();
  await expect(cell(reader)).toHaveText('committed before teardown');
  await expect(cell(reader, 'B1')).toHaveText('committed in the other tab');
});

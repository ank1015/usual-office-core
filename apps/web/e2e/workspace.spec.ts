import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

test.use({ timezoneId: 'UTC' });

for (const version of [1, 2, 3, 4, 5]) {
  test(`a version ${version} workspace keeps its files on upgrade and rename does not reopen them`, async ({
    page,
  }) => {
    // Start on the same origin without running the app, so this creates the old database.
    await page.goto('/icon.svg');
    await page.evaluate(async (oldVersion) => {
      const changed = Date.UTC(2025, 9, 28, 9);
      const created = indexedDB.open('usual-office', oldVersion);
      created.addEventListener('upgradeneeded', () => {
        const files = created.result.createObjectStore('files', { keyPath: 'id' });
        // Version 3 added the store that orders files opened at the same moment.
        if (oldVersion >= 3) {
          const sequence = created.result.createObjectStore('openSequence', {
            autoIncrement: true,
          });
          sequence.add(0);
          sequence.delete(1);
        }
        // Version 4 added the files' versions, each a whole file, kept on upgrade.
        if (oldVersion >= 4) {
          const versions = created.result.createObjectStore('versions', { keyPath: 'id' });
          versions.createIndex('fileId', 'fileId');
          versions.put({
            id: 'old-version',
            fileId: 'kept',
            at: changed,
            content: JSON.stringify({
              format: 'usual-office/workbook',
              version: 1,
              sheets: [
                { id: 'sheet-1', name: 'Sheet1', cells: [{ row: 0, col: 0, input: 'old' }] },
              ],
            }),
          });
        }
        // Version 5 added the changes after a file's saved copy.
        if (oldVersion >= 5) {
          created.result.createObjectStore('changes', { keyPath: ['fileId', 'seq'] }).put({
            fileId: 'kept',
            seq: 1,
            envelope: {
              id: 'change-of-v5',
              device: 'old-device',
              count: 0,
              time: { unixMs: changed, utcOffsetMinutes: 0 },
              author: { id: 'local', name: 'You' },
              engine: '0.1.0',
              ops: [{ type: 'setCell', sheet: 'sheet-1', row: 2, col: 0, input: 'since' }],
            },
          });
        }
        files.put({
          id: 'kept',
          kind: 'sheet',
          name: 'Before upgrade',
          createdAt: changed,
          updatedAt: oldVersion === 1 ? changed : Date.UTC(2026, 10, 28, 9),
          ...(oldVersion === 1 ? {} : { lastOpenedAt: changed }),
          ...(oldVersion >= 3 ? { openSequence: 1 } : {}),
          ...(oldVersion >= 5 ? { seq: 0, lastSeq: 1 } : {}),
          content: JSON.stringify({
            format: 'usual-office/workbook',
            version: 1,
            sheets: [{ id: 'sheet-1', name: 'Sheet1', cells: [{ row: 0, col: 0, input: 'kept' }] }],
          }),
        });
      });
      await new Promise<void>((resolve, reject) => {
        created.addEventListener('success', () => {
          created.result.close();
          resolve();
        });
        created.addEventListener('error', () => reject(created.error));
      });
    }, version);

    await page.clock.install({ time: new Date('2026-11-28T10:00:00Z') });
    await page.goto('/');
    await page.getByRole('button', { name: 'More actions for Before upgrade' }).click();
    await page
      .getByRole('menu', { name: 'Actions for Before upgrade' })
      .getByRole('menuitem', { name: 'Rename' })
      .click();
    const name = page.getByRole('textbox', { name: 'Workbook name' });
    await name.fill('After upgrade');
    await name.press('Enter');
    await expect(page.getByRole('link', { name: 'After upgrade' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('cell', { name: 'Oct 28, 2025' })).toBeVisible();
    await expect(page.getByRole('cell', { name: /^Today,/ })).toHaveCount(0);
    await page.getByRole('link', { name: 'After upgrade' }).click();
    await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('kept');
    if (version >= 5) {
      await expect(page.getByRole('gridcell', { name: 'A3', exact: true })).toHaveText('since');
    }

    // Version 4 keeps versions beside the files: the first change keeps the file as it was.
    await page.getByRole('textbox', { name: 'Name box' }).fill('B1');
    await page.keyboard.press('Enter');
    await page.keyboard.type('changed\n');
    await expect(page.getByRole('status')).toHaveText('All changes saved');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page
      .getByRole('menu', { name: 'File', exact: true })
      .getByRole('menuitem', { name: 'Version History' })
      .click();
    const versions = page
      .getByRole('complementary', { name: 'Version History' })
      .getByRole('button', { name: /^Version of/ });
    await expect(versions).toHaveCount(version >= 4 ? 2 : 1);
    if (version >= 4) {
      // The version a version 4 database kept still opens.
      await versions.last().click();
      await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('old');
      await page.getByRole('button', { name: 'Back' }).click();
    }

    // Version 5 keeps the changes after the file's saved copy: they are there after a reload.
    await page.reload();
    await expect(page.getByRole('gridcell', { name: 'B1', exact: true })).toHaveText('changed');
    await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('kept');
  });
}

async function create(page: Page, name: string) {
  await newSheet(page);
  const title = page.getByRole('textbox', { name: 'File name' });
  await title.fill(name);
  await title.press('Enter');
  await expect(page.getByRole('status')).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
}

async function menu(page: Page, name: string) {
  await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  return page.getByRole('menu', { name: `Actions for ${name}`, exact: true });
}

test('a blocked database upgrade explains how to unblock it and recovers without a reload', async ({
  page,
  context,
}) => {
  const oldTab = await context.newPage();
  await oldTab.goto('/icon.svg');
  await oldTab.evaluate(async () => {
    const request = indexedDB.open('usual-office', 1);
    request.addEventListener('upgradeneeded', () =>
      request.result.createObjectStore('files', { keyPath: 'id' }),
    );
    await new Promise<void>((resolve, reject) => {
      // Keep the same connection the old app would keep until its tab closes.
      request.addEventListener('success', () => {
        window.addEventListener('pagehide', () => request.result.close());
        resolve();
      });
      request.addEventListener('error', () => reject(request.error));
    });
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('Close other Usual Office tabs');
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeDisabled();
  await oldTab.close();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('No workbooks yet')).toBeVisible();
  await create(page, 'Recovered');
});

test('a copy uses the source’s latest saved contents, even from another tab', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await create(page, 'Budget');
  const other = await context.newPage();
  const href = await page.getByRole('link', { name: 'Budget', exact: true }).getAttribute('href');
  await other.goto(`/${href}`);
  await other.getByRole('gridcell', { name: 'A1', exact: true }).click();
  await other.keyboard.type('saved elsewhere\n');
  await expect(other.getByRole('status')).toHaveText('All changes saved');

  await (await menu(page, 'Budget')).getByRole('menuitem', { name: 'Make a copy' }).click();
  await page.getByRole('link', { name: 'Copy of Budget', exact: true }).click();
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText(
    'saved elsewhere',
  );
});

test('an open workspace updates open dates at local midnight', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-28T23:55:00Z') });
  await page.goto('/');
  await create(page, 'Yesterday');
  await expect(page.getByRole('cell', { name: /^Today,/ })).toBeVisible();
  await page.clock.fastForward(10 * 60_000);
  await expect(page.getByRole('cell', { name: 'Nov 28', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: /^Today,/ })).toHaveCount(0);
  await (await menu(page, 'Yesterday')).getByRole('menuitem', { name: 'Make a copy' }).click();
  await expect(page.getByRole('cell', { name: /^Today,/ })).toBeVisible();
  await expect(page.getByRole('row').nth(1)).toContainText('Copy of Yesterday');
});

test('the last actual open wins even with identical timestamps', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-28T10:00:00Z'));
  await page.goto('/');
  await create(page, 'First');
  await create(page, 'Second');
  // Whichever order the table started in, open its second file first.
  const names = await page
    .getByRole('table', { name: 'Workbooks' })
    .getByRole('link')
    .allTextContents();
  const last = names.at(-1);
  if (last === undefined) throw new Error('The table did not list the files');
  await page.getByRole('link', { name: last, exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await expect(page.getByRole('table', { name: 'Workbooks' }).getByRole('link').first()).toHaveText(
    last,
  );
  await page.reload();
  await expect(page.getByRole('table', { name: 'Workbooks' }).getByRole('link').first()).toHaveText(
    last,
  );
});

test('search uses locale lowercasing and treats punctuation literally', async ({ page }) => {
  await page.goto('/');
  await create(page, 'ΛΟΓΟΣ [budget]');
  const search = page.getByRole('searchbox', { name: 'Search workbooks' });
  await search.fill('ΛΟΓΟΣ [');
  await expect(page.getByRole('link', { name: 'ΛΟΓΟΣ [budget]' })).toBeVisible();
  await search.fill('ς [');
  await expect(page.getByRole('link', { name: 'ΛΟΓΟΣ [budget]' })).toBeVisible();
  await search.fill('σ [');
  await expect(page.getByText('No workbooks match')).toBeVisible();
});

test.describe('with a Turkish browser locale', () => {
  test.use({ locale: 'tr-TR' });

  test('search honors dotted and dotless I without conflating them', async ({ page }) => {
    await page.goto('/');
    await create(page, 'ISPARTA');
    await create(page, 'İZMİR');
    const search = page.getByRole('searchbox', { name: 'Search workbooks' });
    await search.fill('ısparta');
    await expect(page.getByRole('link', { name: 'ISPARTA', exact: true })).toBeVisible();
    await search.fill('izmir');
    await expect(page.getByRole('link', { name: 'İZMİR', exact: true })).toBeVisible();
    await search.fill('isparta');
    await expect(page.getByText('No workbooks match')).toBeVisible();
  });
});

test('file actions open below their button when there is room', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await create(page, 'Budget');
  const trigger = page.getByRole('button', { name: 'More actions for Budget' });
  const popup = await menu(page, 'Budget');
  const button = await trigger.boundingBox();
  const panel = await popup.boundingBox();
  if (button === null || panel === null) throw new Error('The button and menu must be visible');
  expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height);
  expect(panel.y + panel.height).toBeLessThanOrEqual(720);
  expect(panel.x + panel.width).toBeCloseTo(button.x + button.width, 0);
  await trigger.click();
  await expect(popup).toHaveCount(0);
});

test('a stored version 2 upload survives the upgrade and downloads its original bytes', async ({
  page,
}) => {
  const bytes = [0, 13, 10, 36, 250, 255];
  await page.goto('/manifest.webmanifest');
  await page.evaluate(async (data) => {
    const request = indexedDB.open('usual-office', 2);
    request.addEventListener('upgradeneeded', () => {
      const files = request.result.createObjectStore('files', { keyPath: 'id' });
      files.add({
        id: 'notes',
        kind: 'upload',
        name: 'Notes.txt',
        createdAt: 1,
        updatedAt: 2,
        lastOpenedAt: 1,
        content: new File([Uint8Array.from(data)], 'Notes.txt', { type: 'text/plain' }),
      });
    });
    await new Promise<void>((resolve, reject) => {
      request.addEventListener('success', () => {
        request.result.close();
        resolve();
      });
      request.addEventListener('error', () => reject(request.error));
    });
  }, bytes);

  await page.goto('/');
  const file = page.getByRole('link', { name: 'Notes.txt', exact: true });
  await expect(file).toHaveAttribute('href', '#/file/notes');
  await expect(page.getByRole('row').filter({ has: file })).toContainText('Owned');
  await page.getByRole('button', { name: 'Owned', exact: true }).click();
  await file.click();
  await expect(page.getByRole('heading', { name: "Notes.txt can't be opened yet" })).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Notes.txt');
  expect(readFileSync(await download.path())).toEqual(Buffer.from(bytes));
});

/** What the database keeps of a spreadsheet: its saved copy, and the changes after it. */
async function kept(page: Page, id: string) {
  return page.evaluate(async (fileId) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('usual-office');
      request.addEventListener('success', () => resolve(request.result));
      request.addEventListener('error', () => reject(request.error));
    });
    const tx = db.transaction(['files', 'changes']);
    const file = tx.objectStore('files').get(fileId);
    const changes = tx
      .objectStore('changes')
      .getAll(IDBKeyRange.bound([fileId, -Infinity], [fileId, Infinity]));
    await new Promise((resolve) => tx.addEventListener('complete', resolve));
    db.close();
    const record = file.result as { content: string; seq?: number };
    return {
      copy: record.content,
      seq: record.seq ?? 0,
      changes: (changes.result as { seq: number }[]).map(({ seq }) => seq),
    };
  }, id);
}

test('a spreadsheet is kept as a saved copy and the changes after it, renewed on leaving', async ({
  page,
}) => {
  await page.goto('/');
  await newSheet(page);
  const cell = (name: string) => page.getByRole('gridcell', { name, exact: true });
  await cell('A1').click();
  await page.keyboard.type('one\n');
  await page.keyboard.type('two\n');
  await expect(page.getByRole('status')).toHaveText('All changes saved');
  const id = decodeURIComponent(new URL(page.url()).hash.replace('#/sheet/', ''));
  // The first change kept a version of the workbook as it opened, which is also its copy.
  const typed = await kept(page, id);
  expect(typed.copy).not.toContain('one');
  expect(typed.changes).toEqual([typed.seq + 1, typed.seq + 2]);

  // Opening applies the changes to the copy, then renews the copy with them.
  await page.reload();
  await expect(cell('A1')).toHaveText('one');
  await expect(cell('A2')).toHaveText('two');
  await expect(page.getByRole('status')).toHaveText('All changes saved');
  await expect.poll(async () => (await kept(page, id)).changes).toEqual([]);
  expect((await kept(page, id)).copy).toContain('two');

  // So does leaving the file.
  await page.keyboard.type('three\n');
  await expect(page.getByRole('status')).toHaveText('All changes saved');
  expect((await kept(page, id)).changes).toHaveLength(1);
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await expect.poll(async () => (await kept(page, id)).changes).toEqual([]);
  expect((await kept(page, id)).copy).toContain('three');
});

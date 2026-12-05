import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

import { legacyUpload, newSheet } from '../../../spec/acceptance/workbooks.ts';

async function actions(page: Page, name: string, action: string) {
  await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await page
    .getByRole('menu', { name: `Actions for ${name}`, exact: true })
    .getByRole('menuitem', { name: action, exact: true })
    .click();
}

test('a version 1 database is upgraded without losing its spreadsheets or their addresses', async ({
  page,
}) => {
  await page.route('**/before-upgrade', (route) =>
    route.fulfill({ body: '<title>Before upgrade</title>', contentType: 'text/html' }),
  );
  await page.goto('/before-upgrade');
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('usual-office', 1);
      request.addEventListener('upgradeneeded', () =>
        request.result.createObjectStore('files', { keyPath: 'id' }),
      );
      request.addEventListener('success', () => resolve(request.result));
      request.addEventListener('error', () => reject(request.error));
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put({
        id: 'legacy',
        kind: 'sheet',
        name: 'Legacy spreadsheet',
        createdAt: 1,
        updatedAt: 2,
        content: JSON.stringify({
          format: 'usual-office/workbook',
          version: 1,
          sheets: [
            { id: 'sheet-1', name: 'Sheet1', cells: [{ row: 0, col: 0, input: 'Legacy data' }] },
          ],
        }),
      });
      tx.addEventListener('complete', () => resolve());
      tx.addEventListener('abort', () => reject(tx.error));
    });
    db.close();
  });

  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Legacy spreadsheet' })).toHaveAttribute(
    'href',
    '#/sheet/legacy',
  );
  await page.goto('/#/sheet/legacy');
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('Legacy data');
});

test('a newer workbook stays unchanged, even if renamed, until deleted', async ({ page }) => {
  const bytes = Buffer.from('{"format":"usual-office/workbook","version":4294967295}\r\n');
  await legacyUpload(page, 'Newer.USHEET', bytes);
  await actions(page, 'Newer.USHEET', 'Rename');
  const title = page.getByRole('textbox', { name: 'Workbook name' });
  await title.fill('Renamed.usheet');
  await title.press('Enter');
  await expect(page.getByRole('link', { name: 'Renamed.usheet', exact: true })).toBeVisible();

  await page.reload();
  await page.getByRole('link', { name: 'Renamed.usheet', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: "Renamed.usheet can't be opened yet" }),
  ).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Newer.USHEET');
  expect(readFileSync(await download.path()).equals(bytes)).toBe(true);

  await page.getByRole('link', { name: 'Back to files' }).click();
  await actions(page, 'Renamed.usheet', 'Delete');
  const confirmation = page.getByRole('dialog', { name: 'Delete Renamed.usheet?' });
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('link', { name: 'Renamed.usheet', exact: true })).toBeVisible();
  await actions(page, 'Renamed.usheet', 'Delete');
  await confirmation.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('link', { name: 'Renamed.usheet', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('No workbooks yet')).toBeVisible();
});

for (const action of ['Download', 'Make a copy', 'Rename'] as const) {
  test(`${action} uses the workbook saved after the workspace loaded`, async ({
    page,
    context,
  }) => {
    await page.goto('/');
    await newSheet(page);
    await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
    const address = page.url();
    await page.getByRole('link', { name: 'Back to the workspace' }).click();
    const original = 'Untitled workbook';
    await expect(page.getByRole('link', { name: original, exact: true })).toBeVisible();

    const editor = await context.newPage();
    await editor.goto(address);
    await editor.getByRole('gridcell', { name: 'A1', exact: true }).click();
    await editor.keyboard.type('Edited in another tab\n');
    await expect(editor.getByRole('status')).toHaveText('All changes saved');

    if (action === 'Download') {
      const downloading = page.waitForEvent('download');
      await actions(page, original, action);
      const download = await downloading;
      expect(readFileSync(await download.path(), 'utf8')).toContain('Edited in another tab');
    } else {
      await actions(page, original, action);
      if (action === 'Rename') {
        const name = page.getByRole('textbox', { name: 'Workbook name' });
        await name.fill('Renamed');
        await name.press('Enter');
      }
      await page
        .getByRole('link', {
          name: action === 'Rename' ? 'Renamed' : `Copy of ${original}`,
          exact: true,
        })
        .click();
      await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText(
        'Edited in another tab',
      );
    }
  });
}

test('an open old tab blocks the upgrade with recovery instructions', async ({ page, context }) => {
  await page.route('**/old-tab', (route) =>
    route.fulfill({ body: '<title>Old tab</title>', contentType: 'text/html' }),
  );
  await page.goto('/old-tab');
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('usual-office', 1);
      request.addEventListener('upgradeneeded', () =>
        request.result.createObjectStore('files', { keyPath: 'id' }),
      );
      request.addEventListener('success', () => {
        // Like the first shipped app, keep the connection until this tab closes.
        const db = request.result;
        window.addEventListener('pagehide', () => db.close());
        resolve();
      });
      request.addEventListener('error', () => reject(request.error));
    });
  });

  const workspace = await context.newPage();
  await workspace.goto('/');
  const recovery = 'Close other Usual Office tabs';
  await expect(workspace.getByRole('alert')).toContainText(recovery);
  await expect(workspace.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await page.close();
  await workspace.reload();
  await expect(workspace.getByText('No workbooks yet')).toBeVisible();
});

test('the drop overlay appears in the top layer above an open actions menu', async ({ page }) => {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByRole('button', { name: 'More actions for Untitled workbook' }).click();
  const menu = page.getByRole('menu', { name: 'Actions for Untitled workbook' });
  await expect(menu).toBeVisible();
  await menu.evaluate((target) => {
    const data = new DataTransfer();
    data.items.add(new File(['dropped'], 'dropped.txt'));
    target.dispatchEvent(
      new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: data }),
    );
  });
  const overlay = page.getByText('Drop to import');
  await expect(overlay).toBeVisible();
  expect(await overlay.evaluate((node) => node.matches(':popover-open'))).toBe(true);
  await expect(menu).toBeVisible();
});

// The acceptance tests of spec/sheets/formulas.md that use the browser.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function formulaBar(page: Page) {
  return page.getByRole('textbox', { name: 'Cell input' });
}

async function writeCell(page: Page, address: string, input: string) {
  await cell(page, address).click();
  await formulaBar(page).fill(input);
  await formulaBar(page).press('Enter');
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

test('[SHEETS-FORMULA-007] a cell shows its formula’s value; the formula bar, the formula', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await writeCell(page, 'A1', '2');
  await writeCell(page, 'A2', '=A1*21');
  await cell(page, 'A2').click();
  await expect(formulaBar(page)).toHaveValue('=A1*21');
  // A1 is 2, so 2 × 21 = 42.
  await expect(cell(page, 'A2')).toHaveText('42');
});

test('[SHEETS-FORMULA-007] a formula error shows its code in the grid', async ({ page }) => {
  await newSpreadsheet(page);
  await writeCell(page, 'A1', '=1/0');
  await cell(page, 'A1').click();
  await expect(formulaBar(page)).toHaveValue('=1/0');
  await expect(cell(page, 'A1')).toHaveText('#DIV/0!');
});

test('[SHEETS-FORMULA-007] an empty formula value shows nothing, but the input is still there', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await writeCell(page, 'A1', '=Z99');
  await cell(page, 'A1').click();
  // Check that A1 really has the formula before accepting a blank grid cell.
  await expect(formulaBar(page)).toHaveValue('=Z99');
  await expect(cell(page, 'A1')).toBeEmpty();
});

test('[SHEETS-FORMULA-008] a saved formula and its updated value open in another tab a day later', async ({
  page,
  context,
}) => {
  await page.clock.install({ time: new Date('2026-11-28T23:55:00Z') });
  await newSpreadsheet(page);
  await writeCell(page, 'A1', '2');
  await writeCell(page, 'B1', '=A1*3');
  await saved(page);

  const reader = await context.newPage();
  await reader.goto(page.url());
  await cell(reader, 'B1').click();
  await expect(formulaBar(reader)).toHaveValue('=A1*3');
  // B1 starts at 2 × 3 = 6; after the edit it is 4 × 3 = 12.
  await expect.soft(cell(reader, 'B1')).toHaveText('6');

  await page.clock.fastForward(24 * 60 * 60_000);
  await writeCell(page, 'A1', '4');
  await saved(page);
  // Reopen the saved workbook; the requirement does not ask for live updates across tabs.
  await reader.reload();
  await expect(cell(reader, 'A1')).toHaveText('4');
  await cell(reader, 'B1').click();
  await expect(formulaBar(reader)).toHaveValue('=A1*3');
  await expect(cell(reader, 'B1')).toHaveText('12');
});

test('[SHEETS-FORMULA-008] an unsuccessful edit leaves the previously saved formula and value openable', async ({
  page,
  context,
}) => {
  await newSpreadsheet(page);
  await writeCell(page, 'A1', '=2+3');
  await saved(page);

  // Fail the next save in the editing tab without disturbing the saved workbook.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, value, key);
      this.transaction.abort();
      return request;
    };
  });
  await writeCell(page, 'A1', '=10+20');
  // Synchronize with the existing save mechanism before opening the file in the reader.
  await expect(page.getByRole('status')).toHaveText('Not saved');

  const reader = await context.newPage();
  await reader.goto(page.url());
  await cell(reader, 'A1').click();
  await expect(formulaBar(reader)).toHaveValue('=2+3');
  // Only the first sum, 2 + 3 = 5, was saved.
  await expect(cell(reader, 'A1')).toHaveText('5');
});

test('[SHEETS-FORMULA-008] formulas are worked out on opening inputs a previous app stored', async ({
  page,
}) => {
  // Before the app runs, make a v1 workbook in the browser, exactly as an earlier app kept
  // its inputs (including the text beginning with '=' that it did not yet calculate).
  await page.goto('/manifest.webmanifest');
  await page.evaluate(async () => {
    const content = JSON.stringify({
      format: 'usual-office/workbook',
      version: 1,
      sheets: [
        {
          id: 'sheet-1',
          name: 'Sheet1',
          cells: [
            { row: 0, col: 0, input: '4' },
            { row: 0, col: 1, input: '=A1+3' },
          ],
        },
      ],
    });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('usual-office', 1);
      request.addEventListener('upgradeneeded', () =>
        request.result.createObjectStore('files', { keyPath: 'id' }),
      );
      request.addEventListener('success', () => resolve(request.result));
      request.addEventListener('error', () => reject(request.error));
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.addEventListener('complete', () => resolve());
        tx.addEventListener('abort', () => reject(tx.error));
        tx.objectStore('files').put({
          id: 'from-before',
          kind: 'sheet',
          name: 'From before',
          createdAt: Date.UTC(2025, 9, 28),
          updatedAt: Date.UTC(2025, 9, 28),
          content,
        });
      });
    } finally {
      db.close();
    }
  });

  await page.goto('/');
  await page.getByRole('link', { name: 'From before', exact: true }).click();
  await cell(page, 'B1').click();
  await expect(formulaBar(page)).toHaveValue('=A1+3');
  // The stored A1 is 4, so the formula opens with 4 + 3 = 7.
  await expect(cell(page, 'B1')).toHaveText('7');
});

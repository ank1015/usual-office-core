import { load } from '../../packages/core/src/index.ts';
import { Sheets } from '../../packages/core/src/sheets.ts';
import { newSheetWorkbook, openSheetFixture } from './sheet-fixtures.ts';
// The acceptance tests of spec/sheets/formulas.md that use the browser.

import { expect, type Page, test } from '@playwright/test';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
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
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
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

test('[SHEETS-FORMULA-007] a formula naming an empty cell shows 0, as Excel does', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await writeCell(page, 'A1', '=Z99');
  await cell(page, 'A1').click();
  await expect(formulaBar(page)).toHaveValue('=Z99');
  await expect(cell(page, 'A1')).toHaveText('0');
});

test('[SHEETS-FORMULA-008] an unsuccessful edit leaves the previously saved formula and value openable', async ({
  page,
  context,
}) => {
  await newSpreadsheet(page);
  await writeCell(page, 'A1', '=2+3');
  await saved(page);

  // Fail the next save of an edit in the editing tab without disturbing the saved workbook. Only
  // the edit's log entry: the grids' record, folded after the last save, may still be written.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = put.call(this, value, key);
      if ((value as { kind?: unknown } | null)?.kind === 'log') {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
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

test('[SHEETS-FORMULA-008] opening stored inputs calculates their formula values', async ({
  page,
}) => {
  await load();
  using book = Sheets.create();
  const sheet = book.sheets()[0]?.id ?? '';
  book.apply([
    { type: 'setCell', sheet, row: 0, col: 0, input: '4' },
    { type: 'setCell', sheet, row: 0, col: 1, input: '=A1+3' },
  ]);
  await openSheetFixture(page, book.toJson());
  await cell(page, 'B1').click();
  await expect(formulaBar(page)).toHaveValue('=A1+3');
  // The stored A1 is 4, so the formula opens with 4 + 3 = 7.
  await expect(cell(page, 'B1')).toHaveText('7');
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
  // Check the persisted calculation as well as the open reader.
  await expect(cell(reader, 'B1')).toHaveText('12');
  await reader.reload();
  await expect(cell(reader, 'A1')).toHaveText('4');
  await cell(reader, 'B1').click();
  await expect(formulaBar(reader)).toHaveValue('=A1*3');
  await expect(cell(reader, 'B1')).toHaveText('12');
});

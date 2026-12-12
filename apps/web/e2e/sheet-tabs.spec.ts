import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Two tabs of one browser with the same spreadsheet open edit it live: one holds the order of
// its changes, the other is a device of it (packages/session/src/indexeddb).

import { type BrowserContext, expect, type Page, test } from '@playwright/test';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

/** Another tab, with the same spreadsheet open. */
async function sameFile(context: BrowserContext, page: Page) {
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  return other;
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

async function goTo(page: Page, address: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
}

test('what is typed in one tab appears in the other', async ({ page, context }) => {
  await newSpreadsheet(page);
  const other = await sameFile(context, page);

  await page.keyboard.type('first\n');
  await expect(cell(other, 'A1')).toHaveText('first');

  await goTo(other, 'B1');
  await other.keyboard.type('=A1&" and second"\n');
  await expect(cell(page, 'B1')).toHaveText('first and second');
  await saved(page);
  await saved(other);

  // Both were kept: the file opens with them.
  await page.reload();
  await expect(cell(page, 'B1')).toHaveText('first and second');
});

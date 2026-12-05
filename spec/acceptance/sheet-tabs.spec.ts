// The acceptance tests of spec/sheets/tabs.md.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function tabs(page: Page) {
  return page.getByRole('tablist', { name: 'Sheets' });
}

function tab(page: Page, name: string) {
  return tabs(page).getByRole('tab', { name, exact: true });
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function addSheet(page: Page) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
}

async function rename(page: Page, from: string, to: string) {
  await tab(page, from).dblclick();
  const box = tabs(page).getByRole('textbox', { name: 'Sheet name' });
  await expect(box).toHaveValue(from);
  await box.fill(to);
  await box.press('Enter');
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

test('[SHEETS-TABS-001] a new spreadsheet has one tab, Sheet1, selected', async ({ page }) => {
  await newSpreadsheet(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1']);
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
});

test('[SHEETS-TABS-002] Add, Sheet adds the next free SheetN after the last, and opens it', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await addSheet(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet2']);
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'false');

  await addSheet(page);
  await rename(page, 'Sheet2', 'Plan');
  // Sheet2 is free again: the next one added takes it, after the last tab.
  await addSheet(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Plan', 'Sheet3', 'Sheet2']);
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
});

test('[SHEETS-TABS-003] each sheet shows its own cells, and takes the keyboard when opened', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.type('one\n');

  await addSheet(page);
  await expect(cell(page, 'A1')).toHaveText('');
  await page.keyboard.type('two\n');
  await expect(cell(page, 'A1')).toHaveText('two');

  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'A1')).toHaveText('one');
  await expect(cell(page, 'A2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.type('uno\n');
  await expect(cell(page, 'A2')).toHaveText('uno');

  await tab(page, 'Sheet2').click();
  await expect(cell(page, 'A1')).toHaveText('two');
});

test('[SHEETS-TABS-004] a tab is renamed by double-clicking it', async ({ page }) => {
  await newSpreadsheet(page);
  await rename(page, 'Sheet1', 'Budget');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Budget']);

  // Escape keeps the name it had.
  await tab(page, 'Budget').dblclick();
  const box = tabs(page).getByRole('textbox', { name: 'Sheet name' });
  await box.fill('Other');
  await box.press('Escape');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Budget']);

  // A name another sheet has is refused, and why is said. (Sheet1 is free again, so the sheet
  // added is Sheet1: SHEETS-TABS-002.)
  await addSheet(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Budget', 'Sheet1']);
  await rename(page, 'Sheet1', 'budget');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Budget', 'Sheet1']);

  // So is a name with a character a sheet's name may not have.
  await rename(page, 'Sheet1', 'a/b');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Budget', 'Sheet1']);
});

test('[SHEETS-TABS-005] sheets, names and cells are there when it is opened again', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.type('first\n');
  await rename(page, 'Sheet1', 'Income');
  await addSheet(page);
  await page.keyboard.type('second\n');
  await saved(page);

  await page.reload();
  // The sheet added after Income took the free name Sheet1 (SHEETS-TABS-002).
  await expect(tabs(page).getByRole('tab')).toHaveText(['Income', 'Sheet1']);
  await expect(tab(page, 'Income')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveText('first');
  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'A1')).toHaveText('second');
});

test('[SHEETS-TABS-006] a sheet keeps its selection and scroll on both axes', async ({ page }) => {
  await newSpreadsheet(page);
  const grid = page.getByRole('grid', { name: 'Sheet' });
  const box = page.getByRole('textbox', { name: 'Name box' });
  await box.fill('Z80');
  await box.press('Enter');
  await expect(cell(page, 'Z80')).toHaveAttribute('aria-selected', 'true');
  await grid.evaluate((el) => el.scrollTo(850, 900));
  const position = () => grid.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  await expect.poll(position).toEqual([850, 900]);
  await addSheet(page);
  await expect(box).toHaveValue('A1');
  await tab(page, 'Sheet1').click();
  await expect.poll(position).toEqual([850, 900]);
  await expect(box).toHaveValue('Z80');
});

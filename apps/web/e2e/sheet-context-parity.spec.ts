import { expect, test } from '@playwright/test';

import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

test('[SHEETS-MENU-001] the cell menu groups commands and fits with its mini toolbar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
  await page.getByRole('gridcell', { name: 'W9', exact: true }).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  await expect(page.getByRole('toolbar', { name: 'Cell formatting' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Clear Contents', exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Filter', exact: true })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: 'Format Cells', exact: true })).toBeVisible();
  const cut = await menu.getByRole('menuitem', { name: /^Cut/ }).boundingBox();
  const toolbar = await page.getByRole('toolbar', { name: 'Cell formatting' }).boundingBox();
  expect(cut?.y).toBeGreaterThanOrEqual((toolbar?.y ?? 0) + (toolbar?.height ?? 0));
  const bounds = await menu.boundingBox();
  expect(bounds && bounds.y + bounds.height).toBeLessThanOrEqual(802);
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/context-menu.png', animations: 'disabled' });
  await menu.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await expect(
    page
      .getByRole('menu', { name: 'Insert', exact: true })
      .getByRole('menuitem', { name: 'Shift Cells Right' }),
  ).toBeVisible();
});

test('[SHEETS-MENU-001] a disabled submenu stays closed and the corner selects all', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await page.getByRole('button', { name: 'Select all', exact: true }).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  await expect(menu).toBeVisible();
  await expect(page.getByRole('gridcell', { name: 'B3', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const sort = menu.getByRole('menuitem', { name: 'Sort', exact: true });
  await expect(sort).toBeDisabled();
  await sort.hover();
  await expect(page.getByRole('menu', { name: 'Sort', exact: true })).toBeHidden();
  await menu.getByRole('menuitem', { name: 'Insert', exact: true }).hover();
  await expect(page.getByRole('menu', { name: 'Insert', exact: true })).toBeVisible();
  await sort.hover();
  await expect(page.getByRole('menu', { name: 'Insert', exact: true })).toBeHidden();
});

test('[SHEETS-MENU-002] Clear Contents clears both selected areas and keeps the other cells', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  const cell = (name: string) => page.getByRole('gridcell', { name, exact: true });
  await cell('A1').click();
  for (const value of ['first', 'keep', 'last']) {
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
  }
  await cell('A1').click();
  await cell('A3').click({ modifiers: ['ControlOrMeta'] });
  await cell('A3').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  await expect(menu.getByRole('menuitem', { name: 'Filter' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'New Comment' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Clear Contents' }).click();
  await expect(cell('A1')).toBeEmpty();
  await expect(cell('A2')).toHaveText('keep');
  await expect(cell('A3')).toBeEmpty();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell('A1')).toHaveText('first');
  await expect(cell('A3')).toHaveText('last');

  await cell('A3').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: '2 Rows Above', exact: true }).click();
  await expect(cell('A1')).toBeEmpty();
  await expect(cell('A2')).toHaveText('first');
  await expect(cell('A3')).toHaveText('keep');
  await expect(cell('A4')).toBeEmpty();
  await expect(cell('A5')).toHaveText('last');
});

test('[SHEETS-MENU-002] the row header can unhide hidden rows inside the selection', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  const row = (name: string) => page.getByRole('rowheader', { name, exact: true });
  await row('3').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Row actions' });
  await menu.getByRole('menuitem', { name: 'Hide Row 3' }).click();
  await expect(row('3')).toBeHidden();
  await row('2').click();
  await row('4').click({ modifiers: ['Shift'] });
  await row('4').click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Insert 3 Rows Above' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Unhide Rows' }).click();
  await expect(row('3')).toBeVisible();
});

test('[SHEETS-MENU-002] hyperlink options can remove a link', async ({ page }) => {
  await newSheetWorkbook(page);
  const cell = page.getByRole('gridcell', { name: 'A1', exact: true });
  await cell.click();
  await page.keyboard.type('https://example.com');
  await page.keyboard.press('Enter');
  await cell.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  await menu.getByRole('menuitem', { name: 'Link Options' }).click();
  const links = page.getByRole('menu', { name: 'Link Options' });
  await expect(links.getByRole('menuitem', { name: 'Edit link' })).toBeEnabled();
  await expect(links.getByRole('menuitem', { name: 'Open link' })).toBeEnabled();
  await links.getByRole('menuitem', { name: 'Remove link' }).click();
  await expect(cell).toHaveText('https://example.com');
  await expect(page.getByRole('group', { name: 'Link', exact: true })).toBeHidden();
});

test('[SHEETS-MENU-002, LINK-SHEET-001] Copy Link to Range restores the selected cells', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newSheetWorkbook(page);
  const cell = (name: string) => page.getByRole('gridcell', { name, exact: true });
  await cell('B2').click();
  await cell('C3').click({ modifiers: ['Shift'] });
  await cell('B2').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  await menu.getByRole('menuitem', { name: 'Copy Link', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Copy Link', exact: true })
    .getByRole('menuitem', { name: 'To Range' })
    .click();
  // The cells' anchor, a hidden name made now (LINK-SHEET-001).
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('?at=');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).hash).not.toContain('sheet%3A');
  await cell('A1').click();
  await page.goto(link);
  await expect(cell('B2')).toHaveAttribute('aria-selected', 'true');
  await expect(cell('C3')).toHaveAttribute('aria-selected', 'true');
  await expect(cell('A1')).toHaveAttribute('aria-selected', 'false');
});

test('[SHEETS-MENU-001] a populated isolated cell can start a filter', async ({ page }) => {
  await newSheetWorkbook(page);
  const at = page.getByRole('gridcell', { name: 'B2', exact: true });
  await at.click();
  await page.keyboard.type('Region\n');
  await at.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Filter', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Cell Value "Region"', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Filter column B' })).toBeVisible();
});

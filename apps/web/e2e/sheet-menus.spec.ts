import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Menus with submenus, as every menu behaves: moving to another item closes only the submenu
// (or opens that item's), the menu stays open until an item is chosen, Escape or a click
// outside; → opens a submenu, ← and Escape close just it.

import { expect, type Locator, type Page, test } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function menu(page: Page, name: string) {
  return page.getByRole('menu', { name, exact: true });
}

/** Hovers each item in turn; after each, the menu is still open, with only that submenu. */
async function hoverThrough(page: Page, outer: Locator, items: [string, string | null][]) {
  for (const [item, submenu] of items) {
    // Its name, with the shortcut after it if it has one.
    const name = new RegExp(`^${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`);
    await outer.getByRole('menuitem', { name }).first().hover();
    if (submenu !== null) await expect(menu(page, submenu)).toBeVisible();
    await expect(outer).toBeVisible();
    for (const [, other] of items)
      if (other !== null && other !== submenu) await expect(menu(page, other)).toBeHidden();
  }
  // Still open, items and all, when the pointer has stopped.
  await expect(outer.getByRole('menuitem').first()).toBeVisible();
}

test('the File menu stays open while the pointer moves among its items', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const file = menu(page, 'File');
  await hoverThrough(page, file, [
    ['New', 'New'],
    ['Open', 'Open'],
    ['Print', null],
    ['Create a Copy', 'Create a Copy'],
    ['Rename', null],
    ['Info', 'Info'],
    ['Delete', null],
  ]);
  await expect(page.getByRole('button', { name: 'File', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(file).toBeHidden();
});

test('a Home dropdown stays open when its submenu closes', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Format', exact: true }).click();
  const format = menu(page, 'Format');
  await hoverThrough(page, format, [
    ['Hide & Unhide', 'Hide & Unhide'],
    ['Column Width...', null],
    ['Hide & Unhide', 'Hide & Unhide'],
    ['Row Height...', null],
  ]);
  // A click outside closes it.
  await page.getByRole('gridcell', { name: 'D8', exact: true }).click();
  await expect(format).toBeHidden();
});

test('the cell menu stays open when its submenu closes', async ({ page }) => {
  await newSpreadsheet(page);
  const cell = page.getByRole('gridcell', { name: 'B3', exact: true });
  await cell.click();
  await page.keyboard.type('example');
  await page.keyboard.press('Enter');
  await cell.click();
  await page.keyboard.press('ControlOrMeta+c');
  await cell.click({ button: 'right' });
  const cells = menu(page, 'Cell actions');
  await hoverThrough(page, cells, [
    ['Paste Special', 'Paste Special'],
    ['Copy', null],
    ['Paste Special', 'Paste Special'],
    ['Clear Contents', null],
  ]);
});

test('→ opens a submenu, ← and Escape close only it', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const file = menu(page, 'File');
  const item = file.getByRole('menuitem', { name: 'New', exact: true });
  await expect(item).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const sub = menu(page, 'New');
  await expect(sub).toBeVisible();
  await expect(sub.getByRole('menuitem', { name: 'Blank workbook' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(sub).toBeHidden();
  await expect(file).toBeVisible();
  await expect(item).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(menu(page, 'Open')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page, 'Open')).toBeHidden();
  await expect(file).toBeVisible();
  await expect(file.getByRole('menuitem', { name: 'Open', exact: true })).toBeFocused();
  // A second Escape closes the menu.
  await page.keyboard.press('Escape');
  await expect(file).toBeHidden();
});

test('a sheet tab’s menu stays open when its colours close', async ({ page }) => {
  await newSpreadsheet(page);
  await page
    .getByRole('tablist', { name: 'Documents' })
    .getByRole('tab', { name: 'Sheet1', exact: true })
    .click({ button: 'right' });
  const tabMenu = menu(page, 'Sheet Sheet1');
  await tabMenu.getByRole('menuitem', { name: 'Tab Color' }).hover();
  const colors = page.getByRole('menu', { name: 'Tab Color' });
  await expect(colors).toBeVisible();
  await tabMenu.getByRole('menuitem', { name: 'Rename…', exact: true }).hover();
  await expect(colors).toBeHidden();
  await expect(tabMenu).toBeVisible();
  await tabMenu.getByRole('menuitem', { name: 'Tab Color' }).hover();
  await expect(colors).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(colors).toBeHidden();
  await expect(tabMenu).toBeVisible();
});

test('Escape closes a submenu opened by hovering, then the menu', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const file = menu(page, 'File');
  await file.getByRole('menuitem', { name: 'Export', exact: true }).hover();
  await expect(menu(page, 'Export')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page, 'Export')).toBeHidden();
  await expect(file).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(file).toBeHidden();
});

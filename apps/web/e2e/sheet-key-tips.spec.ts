// A7, SHEETS-RIBBON-011
import { expect, type Page, test } from '@playwright/test';
import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { convertToTable } from './ribbon.ts';

const badges = (page: Page) => page.locator('[data-key-tip-badge]');
const tips = (page: Page) => page.locator('.sheet-key-tips:popover-open');
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const cell = (page: Page, name: string) => page.getByRole('gridcell', { name, exact: true });

async function keys(page: Page, sequence: string) {
  for (const key of sequence) await page.keyboard.press(key.toLowerCase());
}

async function open(page: Page) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
  await expect(cell(page, 'A1')).toBeVisible();
  await page.keyboard.press('Alt');
  await expect(tips(page)).toBeVisible();
}

test('A7 shows tab Key Tips and activates commands without editing cells', async ({ page }) => {
  await open(page);
  await expect(badges(page).filter({ hasText: /^H$/ })).toBeVisible();
  await expect(badges(page).filter({ hasText: /^Y1$/ })).toBeVisible();
  await expect(badges(page).filter({ hasText: /^ZB$/ })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('tabs.png') });
  await page.keyboard.press('n');
  await expect(tab(page, 'Insert')).toHaveAttribute('aria-selected', 'true');
  await expect(badges(page).filter({ hasText: /^T$/ })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('commands.png') });
  await page.keyboard.press('Escape');
  await expect(badges(page).filter({ hasText: /^H$/ })).toBeVisible();
  await keys(page, 'H1');
  await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(tips(page)).toHaveCount(0);
  await expect(cell(page, 'A1')).toHaveText('');
});

test('A7 steps back through menus, and makes overflow and galleries reachable', async ({
  page,
}) => {
  await open(page);
  await page.setViewportSize({ width: 650, height: 806 });
  await keys(page, 'H0');
  const overflow = page.getByRole('menu', { name: 'More options', exact: true });
  await expect(overflow).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('overflow.png') });
  await keys(page, 'T');
  const gallery = page.getByRole('menu', { name: 'Format As Table', exact: true });
  await expect(gallery).toBeVisible();
  await expect(badges(page).first()).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('gallery.png') });
  await page.keyboard.press('Escape');
  await expect(gallery).toHaveCount(0);
  await expect(overflow).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(overflow).toHaveCount(0);
  await expect(tips(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(badges(page).filter({ hasText: /^H$/ })).toBeVisible();
  await cell(page, 'A1').click();
  await expect(tips(page)).toHaveCount(0);

  await page.keyboard.press('Alt');
  await keys(page, 'H0T');
  await expect(badges(page).filter({ hasText: /^M2$/ })).toBeVisible();
  await keys(page, 'M2');
  await expect(page.getByRole('dialog', { name: 'Format As Table', exact: true })).toBeVisible();
  await expect(tips(page)).toHaveCount(0);
});

test('A7 supports modifier chords, contextual tabs and focus leaving Key Tips', async ({
  page,
}) => {
  await open(page);
  await expect(badges(page).filter({ hasText: /^JT$/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await convertToTable(page);
  await expect(tab(page, 'Table Design')).toBeVisible();
  await page.keyboard.press('Control+Alt');
  await expect(badges(page).filter({ hasText: /^JT$/ })).toBeVisible();
  await keys(page, 'JT');
  await expect(tab(page, 'Table Design')).toHaveAttribute('aria-selected', 'true');
  await expect(badges(page).filter({ hasText: /^O$/ })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('contextual.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+Meta');
  await expect(tips(page)).toBeVisible();
  await page.getByRole('textbox', { name: 'File name' }).focus();
  await expect(tips(page)).toHaveCount(0);
});

test('A7 activates a nested menu item and leaves ordinary Option shortcuts in place', async ({
  page,
}) => {
  await open(page);
  await keys(page, 'HOU');
  const submenu = page.getByRole('menu', { name: 'Hide & Unhide', exact: true });
  await expect(submenu).toBeVisible();
  await expect(badges(page).filter({ hasText: /^HR$/ })).toBeVisible();
  await keys(page, 'HR');
  await expect(page.getByRole('rowheader', { name: '1', exact: true })).toHaveCount(0);
  await expect(tips(page)).toHaveCount(0);

  const search = page.getByRole('combobox', { name: 'Search for tools, help, and more' });
  await page.keyboard.press('Alt+q');
  await expect(search).toBeFocused();
  await expect(tips(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt');
  await keys(page, 'Q');
  await expect(search).toBeFocused();
  await expect(tips(page)).toHaveCount(0);
});

test('A7 uses the web access sequence for inserting worksheet rows', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Escape');
  await page.keyboard.type('Before');
  await page.keyboard.press('Enter');
  await cell(page, 'A1').click();
  await page.keyboard.press('Alt');
  await keys(page, 'HIR');
  await expect(cell(page, 'A1')).toHaveText('');
  await expect(cell(page, 'A2')).toHaveText('Before');
  await expect(tips(page)).toHaveCount(0);
});

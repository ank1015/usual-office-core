import { undo, redo } from './ribbon.ts';
import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// The bottom bar: a tab's menu, hidden sheets and the list of all sheets, tab colours,
// dragging tabs, the selection's summary, and the shortcuts between sheets.

import { expect, type Page, test } from '@playwright/test';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Documents' });
const tab = (page: Page, name: string) => tabs(page).getByRole('tab', { name, exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const menuOf = (page: Page, name: string) => page.getByRole('menu', { name: `Sheet ${name}` });
const item = (page: Page, sheet: string, name: string) =>
  menuOf(page, sheet).getByRole('menuitem', { name, exact: true });

/** Adds sheets until the tabs are Sheet1 … SheetN. */
async function sheets(page: Page, n: number) {
  for (let i = 2; i <= n; i++) {
    await addGrid(page);
    await expect(tab(page, `Sheet${i}`)).toHaveAttribute('aria-selected', 'true');
  }
}

async function openMenu(page: Page, name: string) {
  await tab(page, name).click({ button: 'right' });
  await expect(menuOf(page, name)).toBeVisible();
}

async function choose(page: Page, sheet: string, name: string) {
  await openMenu(page, sheet);
  await item(page, sheet, name).click();
  await expect(menuOf(page, sheet)).toBeHidden();
}

test('a sheet tab opens its workbook commands by right-clicking', async ({ page }) => {
  await newSpreadsheet(page);
  await openMenu(page, 'Sheet1');
  await expect(menuOf(page, 'Sheet1').getByRole('menuitem')).toHaveText([
    'Insert',
    'Delete',
    'Hide',
    'Unhide…',
    'Duplicate',
    'Copy Sheet',
    'Paste Sheet',
    'Rename…',
    'Reorder…',
    'Tab Color',
    'Move to Group',
    'Manage Protection',
    'Copy Link To This Sheet',
    'Show Changes',
  ]);
  await page.keyboard.press('Escape');
  await expect(menuOf(page, 'Sheet1')).toBeHidden();
});

test('Delete asks first and keeps the other tabs', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 2);
  await page.keyboard.type('two\n');
  await choose(page, 'Sheet2', 'Delete');
  const dialog = page.getByRole('dialog', { name: 'Delete Sheet2?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(tab(page, 'Sheet2')).toBeVisible();
  await choose(page, 'Sheet2', 'Delete');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Sheet1']);
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
  await undo(page);
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveText('two');
  await redo(page);
  await expect(tab(page, 'Sheet2')).toHaveCount(0);
  await page.reload();
  await expect(tab(page, 'Sheet2')).toHaveCount(0);
});

test('Duplicate opens a copy after the sheet and Rename persists', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('data\n');
  await sheets(page, 2);
  await choose(page, 'Sheet1', 'Duplicate');
  await expect(tab(page, 'Copy of Sheet1')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveText('data');
  await choose(page, 'Copy of Sheet1', 'Rename…');
  const box = tabs(page).getByRole('textbox', { name: 'Sheet name' });
  await box.fill('Backup');
  await box.press('Enter');
  await expect(tab(page, 'Backup')).toBeVisible();
  await undo(page);
  await expect(tab(page, 'Copy of Sheet1')).toBeVisible();
  await undo(page);
  await expect(tab(page, 'Copy of Sheet1')).toHaveCount(0);
  await redo(page);
  await expect(tab(page, 'Copy of Sheet1')).toBeVisible();
  await redo(page);
  await expect(tab(page, 'Backup')).toBeVisible();
  await page.reload();
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet1',
    'Backup',
    'Sheet2',
  ]);
});

test('Tab Color colours the tab and No Color clears it', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 2);
  await openMenu(page, 'Sheet1');
  await item(page, 'Sheet1', 'Tab Color').click();
  await page.getByRole('menuitemradio', { name: 'Blue', exact: true }).click();
  await expect(tab(page, 'Sheet1')).toHaveCSS('background-image', /linear-gradient/);
  await tab(page, 'Sheet2').click();
  await expect(tab(page, 'Sheet1')).toHaveCSS('background-color', 'rgb(0, 112, 192)');
  await openMenu(page, 'Sheet1');
  await item(page, 'Sheet1', 'Tab Color').click();
  await page.getByRole('menuitem', { name: 'No Color', exact: true }).click();
  await expect(tab(page, 'Sheet1')).toHaveCSS('background-image', 'none');
});

test('Unhide opens several hidden sheets at once', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 3);
  await choose(page, 'Sheet1', 'Hide');
  await choose(page, 'Sheet2', 'Hide');
  await expect(tab(page, 'Sheet1')).toHaveCount(0);
  await expect(tab(page, 'Sheet2')).toHaveCount(0);
  await choose(page, 'Sheet3', 'Unhide…');
  const dialog = page.getByRole('dialog', { name: 'Unhide' });
  await expect(dialog.getByText('Unhide one or more sheets')).toBeVisible();
  const options = dialog.getByRole('listbox');
  await options.selectOption([{ label: 'Sheet1' }, { label: 'Sheet2' }]);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'Sheet2')).toBeVisible();
  await undo(page);
  await expect(tab(page, 'Sheet1')).toHaveCount(0);
  await expect(tab(page, 'Sheet2')).toHaveCount(0);
});

test('Insert and Reorder work from the sheet tab menu', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 2);
  await choose(page, 'Sheet2', 'Insert');
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet1',
    'Sheet3',
    'Sheet2',
  ]);
  await expect(tab(page, 'Sheet3')).toHaveAttribute('aria-selected', 'true');
  await choose(page, 'Sheet1', 'Reorder…');
  const reorder = page.getByRole('dialog', { name: 'Reorder selected sheet' });
  await reorder
    .getByRole('listbox', { name: 'Before sheet' })
    .selectOption({ label: '(move to end)' });
  await reorder.getByRole('button', { name: 'OK' }).click();
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet3',
    'Sheet2',
    'Sheet1',
  ]);
  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet1',
    'Sheet3',
    'Sheet2',
  ]);
});

test('Copy and Paste Sheet preserve cell content', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('source\n');
  await sheets(page, 2);
  await choose(page, 'Sheet1', 'Copy Sheet');
  await choose(page, 'Sheet2', 'Paste Sheet');
  await expect(tab(page, 'Copy of Sheet1')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveText('source');
});

test('the tab arrows scroll overflow one tab at a time', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 9);
  await page.setViewportSize({ width: 680, height: 806 });
  await tab(page, 'Sheet9').click();
  const previous = page.getByRole('button', { name: 'Scroll tabs left' });
  await expect(previous).toBeEnabled();
  const scroll = () => tabs(page).evaluate((el) => el.scrollLeft);
  const atEnd = await scroll();
  await previous.click();
  await expect.poll(scroll).toBeLessThan(atEnd);
  await expect(page.getByRole('button', { name: 'Scroll tabs right' })).toBeEnabled();
  await expect(tab(page, 'Sheet9')).toHaveAttribute('aria-selected', 'true');
});

test('tabs reorder by dragging and keep their order on reload', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 3);
  await tab(page, 'Sheet1').dragTo(tab(page, 'Sheet3'));
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet2',
    'Sheet3',
    'Sheet1',
  ]);
  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet1',
    'Sheet2',
    'Sheet3',
  ]);
  await redo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet2',
    'Sheet3',
    'Sheet1',
  ]);
  await page.reload();
  await expect(tabs(page).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet2',
    'Sheet3',
    'Sheet1',
  ]);
});

test('the selection summary: Average, Count and Sum, as Excel; Customize Status Bar chooses', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const summary = page
    .getByRole('group', { name: 'Workbook status' })
    .getByRole('button', { name: /^(Sum|Average|Min|Max|Count|Numerical)/ });
  await page.keyboard.type('1000\n2000.5\nrent\n');
  await cell(page, 'A1').click();
  // One cell: nothing to summarise.
  await expect(summary).toHaveCount(0);

  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(summary).toHaveText('Average: 1,500.25Count: 3Sum: 3,000.5');

  await expect(summary).toHaveCSS('user-select', 'none');
  await summary.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Customize Status Bar' });
  await expect(menu.getByRole('menuitemradio')).toHaveText([
    'Average1,500.25',
    'Count3',
    'Numerical Count2',
    'Minimum1,000',
    'Maximum2,000.5',
    'Sum3,000.5',
  ]);
  await expect(menu.getByRole('menuitemradio', { name: /^Sum/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await menu.getByRole('menuitemradio', { name: /^Sum/ }).click();
  await menu.getByRole('menuitemradio', { name: /^Count/ }).click();
  await page.keyboard.press('Escape');
  await expect(summary).toHaveText('Average: 1,500.25');

  // It follows the selection, and the values.
  await page.keyboard.press('Shift+ArrowUp');
  await expect(summary).toHaveText('Average: 1,500.25');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(summary).toHaveText('Average: 1,500.25');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(summary).toHaveCount(0);
  await cell(page, 'B1').click();
  await page.keyboard.type('3000\n');
  await cell(page, 'A1').click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(summary).toHaveText('Average: 2,000');
  await page.keyboard.press('Control+z');
  await expect(summary).toHaveText('Average: 1,000');

  // Text only: no average, and the count not chosen: nothing shown but the menu's button.
  await cell(page, 'A3').click();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(summary).toHaveCount(0);

  // The choice is also kept after reopening the workbook.
  await page.reload();
  await cell(page, 'A1').click();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(summary).toHaveText('Average: 1,500.25');
  await page.getByRole('button', { name: 'Customize Status Bar' }).click();
  await expect(menu.getByRole('menuitemradio', { name: 'Count', exact: true })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});

test('zoom is remembered independently for each sheet after reload', async ({ page }) => {
  await newSpreadsheet(page);
  const field = page.getByRole('textbox', { name: 'Zoom percentage' });
  await field.fill('133');
  await field.press('Enter');
  await expect(field).toHaveValue('133%');
  const zoom = page.getByRole('button', { name: 'Zoom', exact: true });
  await zoom.click();
  await page.getByRole('menuitem', { name: '175%', exact: true }).click();
  await sheets(page, 2);
  await expect(page.getByRole('textbox', { name: 'Zoom percentage' })).toHaveValue('100%');
  await zoom.click();
  await page.getByRole('menuitem', { name: '25%', exact: true }).click();
  await tab(page, 'Sheet1').click();
  await expect(page.getByRole('textbox', { name: 'Zoom percentage' })).toHaveValue('175%');
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Zoom percentage' })).toHaveValue('175%');
  await tab(page, 'Sheet2').click();
  await expect(page.getByRole('textbox', { name: 'Zoom percentage' })).toHaveValue('25%');
});

test('Alt+↓ / Alt+↑ and Ctrl+Shift+PageDown / PageUp go to the next and previous sheet', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await sheets(page, 4);
  await choose(page, 'Sheet3', 'Hide');
  await tab(page, 'Sheet1').click();

  await page.keyboard.press('Alt+ArrowDown');
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  // Hidden sheets are skipped.
  await page.keyboard.press('Control+Shift+PageDown');
  await expect(tab(page, 'Sheet4')).toHaveAttribute('aria-selected', 'true');
  // The last stays the last.
  await page.keyboard.press('Alt+ArrowDown');
  await expect(tab(page, 'Sheet4')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Alt+ArrowUp');
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+PageUp');
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.type('first\n');
  await expect(cell(page, 'A1')).toHaveText('first');
});

test('opening another sheet moves no tab: each is as wide active as not', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 3);
  const boxes = async () =>
    Promise.all(
      ['Sheet1', 'Sheet2', 'Sheet3'].map(
        async (name) =>
          (await tab(page, name).boundingBox()) ?? { x: Number.NaN, width: Number.NaN },
      ),
    );
  const before = await boxes();
  await tab(page, 'Sheet1').click();
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
  const after = await boxes();
  for (const [i, box] of before.entries()) {
    expect(after[i]?.x).toBeCloseTo(box.x, 1);
    expect(after[i]?.width).toBeCloseTo(box.width, 1);
  }
});

test('[TABS-02] sheet link and Show Changes refer to the context sheet', async ({ page }) => {
  await newSpreadsheet(page);
  const firstSheet = page.url();
  await sheets(page, 2);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (link) => {
      document.body.dataset.copiedSheet = link;
    };
  });
  await choose(page, 'Sheet1', 'Copy Link To This Sheet');
  await expect(page.locator('body')).toHaveAttribute('data-copied-sheet', firstSheet);
  await choose(page, 'Sheet1', 'Show Changes');
  await expect(
    page.getByRole('complementary', { name: 'Changes' }).getByText('Sheet1', { exact: true }),
  ).toBeVisible();
});

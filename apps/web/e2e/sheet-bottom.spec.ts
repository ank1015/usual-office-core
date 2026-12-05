// The bottom bar: a tab's menu, hidden sheets and the list of all sheets, tab colours,
// dragging tabs, the selection's summary, and the shortcuts between sheets.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { redo } from './ribbon.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Sheets' });
const tab = (page: Page, name: string) => tabs(page).getByRole('tab', { name, exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const menuOf = (page: Page, name: string) => page.getByRole('menu', { name: `Sheet ${name}` });
const item = (page: Page, sheet: string, name: string) =>
  menuOf(page, sheet).getByRole('menuitem', { name, exact: true });
const allSheets = (page: Page) => page.getByRole('menu', { name: 'All sheets' });

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

async function undo(page: Page) {
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
}

/** Adds sheets until the tabs are Sheet1 … SheetN. */
async function sheets(page: Page, n: number) {
  for (let i = 2; i <= n; i++) {
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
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

test('a tab’s menu opens from its caret and by right-clicking, and opens its sheet', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await sheets(page, 2);

  const one = tab(page, 'Sheet1');
  const box = await one.boundingBox();
  if (box === null) throw new Error('Sheet1 is not shown');
  // The caret is at the tab's right end.
  await one.click({ position: { x: box.width - 10, y: box.height / 2 } });
  await expect(menuOf(page, 'Sheet1')).toBeVisible();
  await expect(one).toHaveAttribute('aria-selected', 'true');
  await expect(menuOf(page, 'Sheet1').getByRole('menuitem')).toHaveText([
    'Delete',
    'Duplicate',
    'Rename',
    /^Change color/,
    'Hide sheet',
    'Move right',
    'Move left',
  ]);
  await page.keyboard.press('Escape');
  await expect(menuOf(page, 'Sheet1')).toBeHidden();
  // The keyboard is back on the cells.
  await page.keyboard.type('kept\n');
  await expect(cell(page, 'A1')).toHaveText('kept');

  // A click on the tab's name opens the sheet, not the menu.
  await tab(page, 'Sheet2').click({ position: { x: 12, y: box.height / 2 } });
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('menu')).toHaveCount(0);

  await openMenu(page, 'Sheet1');
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
});

test('Delete asks first, then deletes; undo brings it back', async ({ page }) => {
  await newSpreadsheet(page);
  // The last visible sheet cannot be deleted.
  await openMenu(page, 'Sheet1');
  await expect(item(page, 'Sheet1', 'Delete')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await sheets(page, 2);
  await page.keyboard.type('two\n');
  await choose(page, 'Sheet2', 'Delete');
  const dialog = page.getByRole('dialog', { name: 'Delete sheet' });
  await expect(dialog).toContainText('Sheet2');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet2']);

  await choose(page, 'Sheet2', 'Delete');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1']);
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');

  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet2']);
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveText('two');

  await redo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1']);
  await saved(page);
  await page.reload();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1']);
});

test('Duplicate opens a copy after the sheet; Rename edits the name', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('data\n');
  await sheets(page, 2);
  await choose(page, 'Sheet1', 'Duplicate');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Copy of Sheet1', 'Sheet2']);
  await expect(tab(page, 'Copy of Sheet1')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveText('data');

  await choose(page, 'Copy of Sheet1', 'Rename');
  const box = tabs(page).getByRole('textbox', { name: 'Sheet name' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('Copy of Sheet1');
  await box.fill('Backup');
  await box.press('Enter');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Backup', 'Sheet2']);

  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Copy of Sheet1', 'Sheet2']);
  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet2']);
  await redo(page);
  await redo(page);
  await saved(page);
  await page.reload();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Backup', 'Sheet2']);
});

test('Change color colours the tab; Reset clears it', async ({ page }) => {
  await newSpreadsheet(page);
  const colorOf = () =>
    tab(page, 'Sheet1').evaluate((t) => {
      const chip = t.querySelector('.tab-color');
      return chip === null ? null : getComputedStyle(chip).backgroundColor;
    });
  expect(await colorOf()).toBeNull();

  await openMenu(page, 'Sheet1');
  await item(page, 'Sheet1', 'Change color').hover();
  const picker = page.getByRole('dialog', { name: 'Change color' });
  await picker.getByRole('button', { name: '#4a86e8' }).click();
  await expect(menuOf(page, 'Sheet1')).toBeHidden();
  await expect.poll(colorOf).toBe('rgb(74, 134, 232)');

  await openMenu(page, 'Sheet1');
  await item(page, 'Sheet1', 'Change color').click();
  await expect(picker.getByRole('button', { name: '#4a86e8' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await picker.getByRole('menuitem', { name: 'Reset' }).click();
  await expect.poll(colorOf).toBeNull();

  await undo(page);
  await expect.poll(colorOf).toBe('rgb(74, 134, 232)');
  await saved(page);
  await page.reload();
  await expect(tab(page, 'Sheet1')).toBeVisible();
  await expect.poll(colorOf).toBe('rgb(74, 134, 232)');
});

test('a hidden sheet has no tab; All sheets lists it, and choosing it shows it', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openMenu(page, 'Sheet1');
  // The last visible sheet cannot be hidden.
  await expect(item(page, 'Sheet1', 'Hide sheet')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await sheets(page, 3);
  await choose(page, 'Sheet2', 'Hide sheet');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet3']);
  // The open sheet was hidden: another is open.
  await expect(tabs(page).getByRole('tab', { selected: true })).toHaveCount(1);

  await tab(page, 'Sheet3').click();
  await page.getByRole('button', { name: 'All sheets' }).click();
  await expect(allSheets(page).getByRole('menuitemradio')).toHaveText([
    'Sheet1',
    'Sheet2',
    'Sheet3',
  ]);
  await expect(allSheets(page).getByRole('menuitemradio', { name: 'Sheet3' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(
    allSheets(page).getByRole('menuitemradio', { name: 'Sheet2 (hidden)' }),
  ).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');

  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet2', 'Sheet3']);
  await redo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet3']);
  await saved(page);
  await page.reload();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet3']);

  await page.getByRole('button', { name: 'All sheets' }).click();
  await allSheets(page).getByRole('menuitemradio', { name: 'Sheet2 (hidden)' }).click();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Sheet2', 'Sheet3']);
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  // A visible one is opened.
  await page.getByRole('button', { name: 'All sheets' }).click();
  await allSheets(page).getByRole('menuitemradio', { name: 'Sheet1' }).click();
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.type('here\n');
  await expect(cell(page, 'A1')).toHaveText('here');
});

test('Move right and Move left, disabled at the ends, past hidden sheets', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 4);
  await openMenu(page, 'Sheet1');
  await expect(item(page, 'Sheet1', 'Move left')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await openMenu(page, 'Sheet4');
  await expect(item(page, 'Sheet4', 'Move right')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await choose(page, 'Sheet1', 'Move right');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet1', 'Sheet3', 'Sheet4']);
  await choose(page, 'Sheet4', 'Move left');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet1', 'Sheet4', 'Sheet3']);

  // Sheet4 hidden, Sheet1 moves right past it, next to Sheet3.
  await choose(page, 'Sheet4', 'Hide sheet');
  await choose(page, 'Sheet1', 'Move right');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet3', 'Sheet1']);
  await openMenu(page, 'Sheet1');
  await expect(item(page, 'Sheet1', 'Move right')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet1', 'Sheet3']);
  await saved(page);
  await page.reload();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet1', 'Sheet3']);
  await page.getByRole('button', { name: 'All sheets' }).click();
  await expect(allSheets(page).getByRole('menuitemradio')).toHaveText([
    'Sheet2',
    'Sheet1',
    'Sheet4',
    'Sheet3',
  ]);
});

test('tabs reorder by dragging', async ({ page }) => {
  await newSpreadsheet(page);
  await sheets(page, 3);

  async function drag(from: string, to: string, side: 'before' | 'after') {
    const a = await tab(page, from).boundingBox();
    const b = await tab(page, to).boundingBox();
    if (a === null || b === null) throw new Error('tab not shown');
    await page.mouse.move(a.x + 12, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 30, a.y + a.height / 2);
    await page.mouse.move(side === 'before' ? b.x + 4 : b.x + b.width - 4, b.y + b.height / 2);
    await page.mouse.up();
  }

  await drag('Sheet1', 'Sheet3', 'after');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet3', 'Sheet1']);
  await expect(tab(page, 'Sheet1')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('menu')).toHaveCount(0);

  await drag('Sheet3', 'Sheet2', 'before');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet3', 'Sheet2', 'Sheet1']);

  await undo(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet3', 'Sheet1']);
  await saved(page);
  await page.reload();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2', 'Sheet3', 'Sheet1']);
});

test('the selection summary: Average, Count and Sum, as Excel; Customize Status Bar chooses', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const summary = page
    .getByRole('group', { name: 'Workbook status' })
    .getByRole('button', { name: /^(Sum|Average|Min|Max|Count|Numerical)|Customize Status Bar/ });
  await page.keyboard.type('1000\n2000.5\nrent\n');
  await cell(page, 'A1').click();
  // One cell: nothing to summarise.
  await expect(summary).toHaveCount(0);

  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(summary).toHaveText('Average: 1,500.25Count: 3Sum: 3,000.5');

  await summary.click();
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
  await expect(summary).toHaveText('');

  // The choice is kept while the editor is open, not after.
  await cell(page, 'A1').click();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(summary).toHaveText('Average: 1,500.25');
  await saved(page);
  await page.reload();
  await cell(page, 'A1').click();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(summary).toHaveText('Average: 1,500.25Count: 2Sum: 3,000.5');
});

test('Alt+↓ / Alt+↑ and Ctrl+Shift+PageDown / PageUp go to the next and previous sheet', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await sheets(page, 4);
  await choose(page, 'Sheet3', 'Hide sheet');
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

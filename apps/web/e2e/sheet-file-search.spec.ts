import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// The top bar, its search and the File menu, as Excel for the web's (spec/reference/excel 01,
// 23): the save status, the search's actions and Find in Workbook, every File item with its
// dialogs and panes, and Version History kept on this device.

import { expect, type Page, test } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function typeAt(page: Page, address: string, text: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
  await page.keyboard.type(`${text}\n`);
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

function searchBox(page: Page) {
  return page.getByRole('combobox', { name: 'Search for tools, help, and more' });
}

function results(page: Page) {
  return page.getByRole('listbox', { name: 'Search results' });
}

function actions(page: Page) {
  return results(page).getByRole('group', { name: 'Actions' }).getByRole('option');
}

async function search(page: Page, text: string) {
  await page.keyboard.press('Alt+KeyQ');
  await expect(searchBox(page)).toBeFocused();
  await searchBox(page).fill(text);
}

async function abortNextFileWrite(page: Page) {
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
}

test.describe('the top bar', () => {
  test('[SHEETS-CHROME-002] the title bar keeps saved quiet and shows a failed save', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    const header = page.getByRole('banner');
    await expect(header.locator('use[href*="cloud"]')).toHaveCount(0);
    const status = page.getByRole('status');
    await saved(page);
    // Saved is for screen readers only, as in Documents.
    expect((await status.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);
    await expect(status).toHaveCSS('clip-path', 'inset(50%)');

    await abortNextFileWrite(page);
    await page.keyboard.type('lost\n');
    await expect(status).toHaveText('Not saved');
    expect((await status.boundingBox())?.width).toBeGreaterThan(40);
    await expect(status).toHaveCSS('color', 'rgb(197, 15, 31)');
    const name = await page.getByRole('textbox', { name: 'File name' }).boundingBox();
    const note = await status.boundingBox();
    expect((note?.x ?? 0) >= (name?.x ?? 0) + (name?.width ?? 0)).toBe(true);
    await status.hover();
    await expect(page.getByText("Your latest changes couldn't be saved")).toBeVisible();

    await page.getByRole('button', { name: 'File', exact: true }).click();
    await expect(
      page.getByRole('menu', { name: 'File', exact: true }).getByText('Not saved to this device'),
    ).toBeVisible();
    await page.keyboard.press('Escape');

    // The next change saves both.
    await typeAt(page, 'A2', 'kept');
    await saved(page);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await expect(
      page.getByRole('menu', { name: 'File', exact: true }).getByText('Saved to this device'),
    ).toBeVisible();
  });
});

test.describe('the search box', () => {
  test('ranks the best match first, each command once, with its path and shortcut', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await cell(page, 'B2').click();
    await search(page, 'freeze');
    await expect(actions(page).first()).toHaveAccessibleName('Freeze Panes');
    await expect(actions(page).first()).toContainText('View');
    await searchBox(page).fill('freeze top row');
    await expect(actions(page).first()).toHaveAccessibleName('Top Row');

    // By another word for it.
    await searchBox(page).fill('lock rows');
    await expect(actions(page).first()).toHaveAccessibleName('Freeze Panes');
    await searchBox(page).fill('new sheet');
    // File › New › New Sheet by its own name, then Home's Insert Sheet by another word for it.
    await expect(actions(page).first()).toHaveAccessibleName('New Sheet');
    await expect(actions(page).filter({ hasText: /^Insert Sheet/ })).toHaveCount(1);

    // Home's Sort & Filter and the Data tab both have it: shown once.
    await searchBox(page).fill('sort ascending');
    await expect(actions(page).first()).toHaveAccessibleName('Sort Ascending');
    await expect(actions(page).filter({ hasText: /^Sort Ascending/ })).toHaveCount(1);

    await searchBox(page).fill('bold');
    await expect(actions(page).first()).toHaveAccessibleName('Bold');
    await expect(actions(page).first()).toContainText(/(Ctrl|⌘)\+?B · Home/);

    // The File menu's commands too.
    await searchBox(page).fill('download as csv');
    await expect(actions(page).first()).toHaveAccessibleName('Download as CSV UTF-8 (.csv)');
    await expect(actions(page).first()).toContainText('File');
  });

  test('runs commands that are on no tab, or on a tab not shown', async ({ page }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('x\n');

    await search(page, 'freeze top row');
    await page.keyboard.press('Enter');
    await search(page, 'unfreeze');
    await expect(actions(page).first()).toHaveAccessibleName('Unfreeze Panes');
    await page.keyboard.press('Escape');

    await expect(cell(page, 'A1')).not.toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
    await search(page, 'gridlines');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'A1')).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');

    await search(page, 'zoom 150');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Zoom percentage' })).toHaveValue('150%');

    // On the Formulas tab, which is not shown: it opens its pane, as its button does.
    await search(page, 'name manager');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Name Manager' })).toBeVisible();

    await search(page, 'rename');
    await expect(actions(page).first()).toHaveAccessibleName('Rename');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'File name' })).toBeFocused();
  });

  test('finds cells in the workbook and goes to the one chosen', async ({ page }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('Apples\nPears\n');
    await addGrid(page);
    await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await typeAt(page, 'C4', 'Green apples');
    await saved(page);
    await page.getByRole('tab', { name: 'Sheet1' }).click();

    await search(page, 'apple');
    const found = results(page).getByRole('group', { name: 'Find in Workbook' });
    await expect(found.getByRole('option', { name: 'Sheet1 A1: Apples' })).toBeVisible();
    const other = found.getByRole('option', { name: 'Sheet2 C4: Green apples' });
    await expect(other.locator('mark')).toHaveText('apple');
    await other.click();
    await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('C4');

    await search(page, 'apple');
    await found.getByRole('option', { name: 'See all results' }).click();
    const dialog = page.getByRole('dialog', { name: 'Find and Replace' });
    await expect(dialog.getByRole('textbox', { name: 'Find', exact: true })).toHaveValue('apple');
    await expect(dialog.getByRole('table').getByRole('button')).toHaveText(['A1', 'C4']);
  });

  test('lists recent searches; the arrows, Enter and Escape work it', async ({ page }) => {
    await newSpreadsheet(page);
    await search(page, 'wrap text');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Wrap Text' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.keyboard.press('Alt+KeyQ');
    const recent = results(page).getByRole('group', { name: 'Recent searches' });
    await expect(recent.getByRole('option', { name: 'wrap text' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(searchBox(page)).toHaveValue('wrap text');

    await searchBox(page).fill('sort');
    await expect(actions(page).first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(actions(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(results(page)).toBeHidden();
    // The keyboard is back on the cells.
    await page.keyboard.type('typed\n');
    await expect(cell(page, 'A1')).toHaveText('typed');
  });
});
function pane(page: Page) {
  return page.getByRole('complementary', { name: 'Version History' });
}

function earlier(page: Page) {
  return pane(page).getByRole('button', { name: /^Version of/ });
}

test.describe('Version History', () => {
  test('keeps the workbook as it opened, shows it read-only, and restores it', async ({ page }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('first\n');
    await saved(page);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Version History', exact: true }).click();
    await expect(pane(page).getByRole('button', { name: 'Current version' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(pane(page).getByRole('region', { name: 'Today' })).toBeVisible();
    await expect(earlier(page)).toHaveCount(1);
    await expect(earlier(page)).toContainText('You');

    await earlier(page).click();
    const bar = page.getByRole('region', { name: 'Previous version' });
    await expect(bar).toContainText("You're viewing a previous version");
    await expect(cell(page, 'A1')).toHaveText('');
    // Read-only: typing changes nothing.
    await cell(page, 'A1').click();
    await page.keyboard.type('nope\n');
    await expect(cell(page, 'A1')).toHaveText('');

    const downloading = page.waitForEvent('download');
    await bar.getByRole('button', { name: 'Download' }).click();
    expect((await downloading).suggestedFilename()).toBe('Untitled workbook.usheet');

    await bar.getByRole('button', { name: 'Back' }).click();
    await expect(bar).toBeHidden();
    await expect(cell(page, 'A1')).toHaveText('first');

    await earlier(page).click();
    await bar.getByRole('button', { name: 'Restore' }).click();
    await expect(bar).toBeHidden();
    await expect(cell(page, 'A1')).toHaveText('');
    await saved(page);
    // The workbook it replaced is kept as a version too.
    await expect(earlier(page)).toHaveCount(2);

    // One change, undone as one.
    await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect(cell(page, 'A1')).toHaveText('first');
    await saved(page);
    await page.reload();
    await expect(cell(page, 'A1')).toHaveText('first');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Version History', exact: true }).click();
    await expect(earlier(page)).toHaveCount(2);
  });

  test('keeps a version every few minutes of editing, and on demand', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-29T09:00:00') });
    await newSpreadsheet(page);
    await page.keyboard.type('one\n');
    await saved(page);
    await page.keyboard.type('two\n');
    await saved(page);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Version History', exact: true }).click();
    await expect(earlier(page)).toHaveCount(1);

    await page.clock.fastForward('05:01');
    await page.keyboard.type('three\n');
    await saved(page);
    await expect(earlier(page)).toHaveCount(2);

    await pane(page).getByRole('button', { name: 'More options' }).click();
    await page.getByRole('menuitem', { name: 'Save a version' }).click();
    await expect(page.getByRole('alert')).toHaveText('Version saved');
    await expect(earlier(page)).toHaveCount(3);

    // Closing the pane while a version is shown goes back to the workbook.
    await earlier(page).first().click();
    await expect(page.getByRole('region', { name: 'Previous version' })).toBeVisible();
    await pane(page).getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('region', { name: 'Previous version' })).toBeHidden();
    await expect(cell(page, 'A3')).toHaveText('three');
  });
});

async function fileCommand(p: Page, ...path: string[]) {
  await p.getByRole('button', { name: 'File', exact: true }).click();
  for (const name of path) await p.getByRole('menuitem', { name, exact: true }).click();
}
test('New opens blank workbooks and spreadsheet templates from either editor', async ({ page }) => {
  await newSpreadsheet(page);
  await fileCommand(page, 'New', 'Blank workbook');
  await expect(page.getByRole('group', { name: 'Document status' })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Documents' }).getByRole('tab')).toHaveText([
    'Document 1',
  ]);
  await fileCommand(page, 'New', 'Budget');
  await expect(page.getByRole('tab', { name: 'Budget', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(cell(page, 'B10')).toHaveText('2270');
  await fileCommand(page, 'New', 'To-do list');
  await page.getByRole('tab', { name: 'To-do list', exact: true }).waitFor();
  await page.reload();
  await expect(cell(page, 'B4')).toHaveText('Plan the week');
  await expect(cell(page, 'A4').getByRole('checkbox')).not.toBeChecked();
});
test('Open shows recent workbooks and View all files opens Home', async ({ page }) => {
  await newSpreadsheet(page);
  await fileCommand(page, 'New', 'Blank workbook');
  await expect(page.getByRole('group', { name: 'Document status' })).toBeVisible();
  await addGrid(page);
  await fileCommand(page, 'Open');
  const menu = page.getByRole('menu', { name: 'Open', exact: true });
  await expect(menu.getByRole('menuitem', { name: 'Untitled workbook' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'View all files' }).click();
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();
});
test('File Rename selects the workbook title and Escape cancels a later rename', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await fileCommand(page, 'Rename');
  await page.keyboard.type('Budget');
  await page.keyboard.press('Enter');
  await saved(page);
  await page.reload();
  const name = page.getByRole('textbox', { name: 'File name' });
  await expect(name).toHaveValue('Budget');
  await fileCommand(page, 'Rename');
  await page.keyboard.type('Discard');
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('Budget');
});
test('Create a Copy downloads the workbook file and Export downloads the current grid', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await addGrid(page);
  const native = page.waitForEvent('download');
  await fileCommand(page, 'Create a Copy', 'Download a copy');
  expect((await native).suggestedFilename()).toBe('Untitled workbook.uoffice');
  const csv = page.waitForEvent('download');
  await fileCommand(page, 'Export', 'This Sheet', 'Download as CSV UTF-8 (.csv)');
  expect((await csv).suggestedFilename()).toBe('Sheet2.csv');
});
test('Info counts each kind of tab and opens the workbook location', async ({ page }) => {
  await newSpreadsheet(page);
  await addGrid(page);
  await fileCommand(page, 'Info');
  const info = page.getByRole('menu', { name: 'Info' });
  await expect(
    info
      .locator('dt')
      .filter({ hasText: /^Documents$/ })
      .locator('+ dd'),
  ).toHaveText('1');
  await expect(
    info
      .locator('dt')
      .filter({ hasText: /^Sheets$/ })
      .locator('+ dd'),
  ).toHaveText('2');
  await info.getByRole('menuitem', { name: 'Open file location' }).click();
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();
});

test('[SHEETS-CHROME-008] the shortcut and Help tab open the workbook help tools', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.press('ControlOrMeta+/');
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  const find = shortcuts.getByRole('searchbox', { name: 'Search keyboard shortcuts' });
  await expect(find).toBeFocused();
  await expect(shortcuts.getByRole('table')).toBeVisible();
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/keyboard-shortcuts.png', animations: 'disabled' });
  await find.fill('Flash Fill');
  await expect(shortcuts.getByRole('row', { name: /Flash Fill/ })).toBeVisible();
  await expect(shortcuts.getByRole('row', { name: /Format Cells/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(shortcuts).toBeHidden();

  await page.getByRole('tab', { name: 'Help', exact: true }).click();
  const help = page.getByRole('toolbar', { name: 'Help tools' });
  await expect(help.getByRole('button', { name: "What's New" })).toBeVisible();
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/help-tab-and-save-status.png', animations: 'disabled' });
  await help.getByRole('button', { name: 'About', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'About Usual Office' })).toBeVisible();
  await page.keyboard.press('Escape');
  await help.getByRole('button', { name: 'Function List' }).click();
  await expect(page.getByRole('dialog', { name: 'Insert Function' })).toBeVisible();
});

test('[SHEETS-CHROME-009] Merge Cells is searchable before and after selecting a range', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await search(page, 'merge cells');
  const merge = results(page).getByRole('option', { name: 'Merge Cells', exact: true });
  await expect(merge).toHaveText(/Home › Merge & Center/);
  await expect(merge).toBeDisabled();
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/command-search-merge.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await cell(page, 'A1').click();
  await cell(page, 'B2').click({ modifiers: ['Shift'] });
  await search(page, 'merge cells');
  await expect(merge).toBeEnabled();
  await merge.click();
  await expect(cell(page, 'A1')).toHaveAttribute('aria-colspan', '2');
});

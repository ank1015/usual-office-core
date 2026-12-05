// The top bar, its search and the File menu, as Excel for the web's (spec/reference/excel 01,
// 23): the save status, the search's actions and Find in Workbook, every File item with its
// dialogs and panes, and Version History kept on this device.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { optionsOf } from './ribbon.ts';

test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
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
  await expect(page.getByRole('status')).toHaveText('All changes saved');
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

async function openFile(page: Page, ...path: string[]) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  let menu = page.getByRole('menu', { name: 'File', exact: true });
  for (const [i, name] of path.entries()) {
    await menu.getByRole('menuitem', { name, exact: true }).click();
    if (i < path.length - 1) menu = page.getByRole('menu', { name, exact: true });
  }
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
  test('has no saved icon: the status is for screen readers, a failed save shows', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    const header = page.getByRole('banner');
    await expect(header.locator('use[href*="cloud"]')).toHaveCount(0);
    const status = page.getByRole('status');
    await saved(page);
    // There, but not drawn.
    expect((await status.boundingBox())?.width).toBeLessThanOrEqual(1);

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
    await expect(actions(page).first()).toContainText('View › Freeze Panes');
    await expect(actions(page).nth(1)).toHaveAccessibleName('Freeze Top Row');

    // By another word for it.
    await searchBox(page).fill('lock rows');
    await expect(actions(page).first()).toHaveAccessibleName('Freeze Panes');
    await searchBox(page).fill('new sheet');
    await expect(actions(page).first()).toHaveAccessibleName('Insert Sheet');

    // Home's Sort & Filter and the Data tab both have it: shown once.
    await searchBox(page).fill('sort ascending');
    await expect(actions(page).first()).toHaveAccessibleName('Sort Ascending');
    await expect(actions(page).filter({ hasText: /^Sort Ascending/ })).toHaveCount(1);

    await searchBox(page).fill('bold');
    await expect(actions(page).first()).toHaveAccessibleName('Bold');
    await expect(actions(page).first()).toContainText(/(Ctrl|⌘)\+?B · Home/);

    // The File menu's commands too.
    await searchBox(page).fill('version');
    await expect(actions(page).first()).toHaveAccessibleName('Version History');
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
    await expect(page.getByRole('group', { name: 'Zoom' })).toContainText('150%');

    // On the Formulas tab, which is not shown: it opens its pane, as its button does.
    await search(page, 'name manager');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Name Manager' })).toBeVisible();

    await search(page, 'rename');
    await expect(actions(page).first()).toHaveAccessibleName('Rename');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Rename' })).toBeVisible();
  });

  test('finds cells in the workbook and goes to the one chosen', async ({ page }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('Apples\nPears\n');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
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
    const dialog = page.getByRole('dialog', { name: 'Find and replace' });
    await expect(dialog.getByLabel('Find', { exact: true })).toHaveValue('apple');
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

test.describe('the File menu', () => {
  test('New makes a blank workbook or one from a template', async ({ page }) => {
    await newSpreadsheet(page);
    await openFile(page, 'New', 'Budget');
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Monthly budget');
    await expect(cell(page, 'A1')).toHaveText('Monthly budget');
    await expect(cell(page, 'B10')).toHaveText('2270');
    await expect(page.getByRole('tab', { name: 'Budget' })).toBeVisible();

    await openFile(page, 'New', 'To-do list');
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('To-do list');
    await expect(cell(page, 'B4')).toHaveText('Plan the week');
  });

  test('Open lists the recent files with when, and Browse goes to the workspace', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await openFile(page, 'Rename');
    await page.getByRole('dialog', { name: 'Rename' }).getByRole('textbox').fill('First');
    await page.keyboard.press('Enter');
    await saved(page);
    await openFile(page, 'New', 'Blank workbook');
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Untitled workbook');

    await openFile(page, 'Open');
    const open = page.getByRole('menu', { name: 'Open', exact: true });
    await expect(open.getByRole('menuitem', { name: 'First' })).toContainText(/\d/);
    await open.getByRole('menuitem', { name: 'Browse' }).click();
    await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();
  });

  test('Rename is a dialog with the name selected', async ({ page }) => {
    await newSpreadsheet(page);
    await openFile(page, 'Rename');
    const dialog = page.getByRole('dialog', { name: 'Rename' });
    const box = dialog.getByRole('textbox', { name: 'File name' });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('Untitled workbook');
    // Selected: typing replaces it.
    await page.keyboard.type('Budget');
    await dialog.getByRole('button', { name: 'OK' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Budget');
    await saved(page);
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Budget');

    await openFile(page, 'Rename');
    await page.keyboard.type('Not kept');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Budget');
  });

  test('Create a Copy and Export download with a toast', async ({ page }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('kept\n');
    await saved(page);
    const downloading = page.waitForEvent('download');
    await openFile(page, 'Create a Copy', 'Download a copy');
    expect((await downloading).suggestedFilename()).toBe('Untitled workbook.usheet');
    await expect(page.getByRole('alert')).toHaveText('Downloading Untitled workbook.usheet…');

    const csv = page.waitForEvent('download');
    await openFile(page, 'Export', 'Download as CSV UTF-8 (.csv)');
    expect((await csv).suggestedFilename()).toBe('Untitled workbook - Sheet1.csv');
    await expect(page.getByRole('alert')).toHaveText('Downloading Untitled workbook - Sheet1.csv…');
  });

  test('Info tells of the file and opens its location; Options has the locale', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('Item\n');
    await saved(page);
    await openFile(page, 'Info');
    const info = page.getByRole('menu', { name: 'Info' });
    const terms = info.getByRole('term');
    await expect(terms).toHaveText(['Name', 'Location', 'Size', 'Sheets', 'Created', 'Modified']);
    const values = info.getByRole('definition');
    await expect(values.nth(0)).toHaveText('Untitled workbook');
    await expect(values.nth(1)).toHaveText('This device');
    await expect(values.nth(2)).toHaveText(/^\d+(\.\d)? (bytes|KB)$/);
    await expect(values.nth(3)).toHaveText('1');
    // Escape closes Info, then the File menu.
    await page.keyboard.press('Escape');
    await expect(info).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: 'File', exact: true })).toBeHidden();

    await openFile(page, 'Options', 'Regional Format Settings…');
    const dialog = page.getByRole('dialog', { name: 'Regional Format Settings' });
    const locale = dialog.getByRole('combobox', { name: 'Locale' });
    await expect(locale).toHaveText('English (United States)');
    expect(await optionsOf(locale)).toEqual(['English (United States)']);
    await dialog.getByRole('button', { name: 'OK' }).click();
    await expect(dialog).toBeHidden();

    await openFile(page, 'Info', 'Open file location');
    await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();
  });

  test('Share and Move File stay disabled', async ({ page }) => {
    await newSpreadsheet(page);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'File', exact: true });
    for (const name of ['Share', 'Move File'])
      await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    await expect(menu.getByRole('menuitem', { name: 'Version History' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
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
    await openFile(page, 'Version History');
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
    await openFile(page, 'Version History');
    await expect(earlier(page)).toHaveCount(2);
  });

  test('keeps a version every few minutes of editing, and on demand', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-29T09:00:00') });
    await newSpreadsheet(page);
    await page.keyboard.type('one\n');
    await saved(page);
    await page.keyboard.type('two\n');
    await saved(page);
    await openFile(page, 'Version History');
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

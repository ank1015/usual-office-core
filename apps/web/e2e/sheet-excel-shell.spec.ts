import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// The editor's shell, as Excel for the web's (spec/reference/excel/README.md): where its parts
// are at 1512 × 806, the search box, the ribbon's overflow, its collapse, the status bar.

import { expect, type Locator, type Page, test } from '@playwright/test';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

/** Expects a part's box to be the README's, within 3 pixels each way. */
async function at(
  locator: Locator,
  expected: { x?: number; y?: number; width?: number; height?: number },
) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  for (const [key, value] of Object.entries(expected)) {
    const actual = box?.[key as keyof typeof expected] ?? NaN;
    expect(Math.abs(actual - value), `${key} is ${actual}, not ${value}`).toBeLessThanOrEqual(3);
  }
}

test.describe('at 1512 × 806', () => {
  test.use({ viewport: { width: 1512, height: 806 } });

  test('the parts are where Excel has them', async ({ page }) => {
    await newSpreadsheet(page);
    // The app's logo, where Excel has its app launcher.
    const home = page.getByRole('link', { name: 'Back to the workspace' });
    await at(home, { x: 0, y: 0, width: 48, height: 48 });
    await expect(home.locator('img[src="/icon.svg"]')).toBeVisible();
    await home.hover();
    await expect(home).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // A file only in this browser has no cloud.
    await expect(page.locator('.x-cloud')).toHaveCount(0);
    await at(page.getByRole('search', { name: 'Search' }), {
      x: 531,
      y: 8,
      width: 450,
      height: 32,
    });
    const tabs = page.getByRole('tablist', { name: 'Workbook commands' });
    await at(tabs.getByRole('tab', { name: 'Home' }), { y: 48, height: 32 });
    await at(page.getByRole('button', { name: 'File', exact: true }), { y: 48, height: 32 });
    await at(page.getByRole('toolbar', { name: 'Formatting' }), { y: 84, height: 40 });
    await at(page.getByRole('button', { name: 'Bold', exact: true }), { y: 88, height: 32 });
    await at(page.getByRole('textbox', { name: 'Name box' }).locator('..'), {
      x: 8,
      y: 128,
      width: 124,
      height: 24,
    });
    await at(page.getByRole('button', { name: 'Select all' }), {
      x: 0,
      y: 166,
      width: 42,
      height: 20,
    });
    await at(cell(page, 'A1'), { x: 42, y: 186, width: 64, height: 20 });
    await at(cell(page, 'G10'), { x: 426, y: 366, width: 64, height: 20 });
    await at(page.getByRole('tab', { name: 'Sheet1' }), { y: 774, height: 32 });
    await at(page.getByRole('group', { name: 'Workbook status' }), { y: 774, height: 32 });
    const add = await page.getByRole('button', { name: 'Add Document' }).boundingBox();
    const statistics = await page
      .getByRole('button', { name: 'Workbook Statistics' })
      .boundingBox();
    if (!add || !statistics) throw new Error('Missing status bar controls');
    expect(statistics.x).toBeGreaterThanOrEqual(add.x + add.width);
  });

  test('cells are Calibri 11, and the Font box says so', async ({ page }) => {
    await newSpreadsheet(page);
    await expect(page.getByRole('combobox', { name: 'Font', exact: true })).toHaveValue(
      'Calibri (Body)',
    );
    await expect(page.getByRole('combobox', { name: 'Font Size' })).toHaveValue('11');
    await expect(page.getByRole('combobox', { name: 'Number Format' })).toHaveValue('General');
    await expect(cell(page, 'A1')).toHaveCSS('font-size', /^14\.6/);
    await expect(cell(page, 'A1')).toHaveCSS('font-family', /^Calibri/);
  });

  test('SHEETS-HOME-UI-003 the single-line ribbon keeps Insert and Delete visible', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    for (const group of ['Clipboard', 'Font', 'Alignment', 'Number', 'Styles', 'Cells', 'Editing'])
      await expect(toolbar.getByRole('group', { name: group })).toBeVisible();
    const cells = toolbar.getByRole('group', { name: 'Cells' });
    await expect(cells.getByRole('button', { name: 'Insert', exact: true })).toBeVisible();
    await expect(cells.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
    await toolbar.getByRole('button', { name: 'More options' }).click();
    const more = page.getByRole('menu', { name: 'More options' });
    await expect(more.getByRole('menuitem')).toHaveText(['Clear', 'Fill']);
  });
});

test('the search box runs a command by its name', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.press('Alt+KeyQ');
  const search = page.getByRole('combobox', { name: 'Search for tools, help, and more' });
  await expect(search).toBeFocused();
  await search.fill('wrap');
  await expect(page.getByRole('option', { name: 'Wrap Text' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Wrap Text' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // The keyboard is back on the cells.
  await page.keyboard.type('typed');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A1')).toHaveText('typed');
});

test('the search box finds the items of menus, on any tab', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('tab', { name: 'Data' }).click();
  const search = page.getByRole('combobox', { name: 'Search for tools, help, and more' });
  await search.fill('insert sheet');
  await page.getByRole('option', { name: 'Insert Sheet' }).click();
  await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
});

test('narrowing the window moves groups into the overflow menu, from the right', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await newSpreadsheet(page);
  await page.keyboard.type('gone\n');
  await cell(page, 'A1').click();
  const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
  await expect(toolbar.getByRole('group', { name: 'Clipboard' })).toBeVisible();
  await expect(toolbar.getByRole('group', { name: 'Editing' })).toBeHidden();
  await expect(toolbar.getByRole('group', { name: 'Styles' })).toBeHidden();
  await toolbar.getByRole('button', { name: 'More options' }).click();
  const more = page.getByRole('menu', { name: 'More options' });
  await expect(more.getByRole('menuitem', { name: 'Conditional Formatting' })).toBeVisible();
  await expect(more.getByRole('menuitem', { name: 'AutoSum', exact: true })).toBeVisible();
  // An item that has a menu opens it as a submenu.
  await more.getByRole('menuitem', { name: 'Clear', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Clear' })
    .getByRole('menuitem', { name: 'Clear Contents' })
    .click();
  await expect(cell(page, 'A1')).toHaveText('');

  // Wider again, the groups come back.
  await page.setViewportSize({ width: 1512, height: 700 });
  await expect(toolbar.getByRole('group', { name: 'Editing' })).toBeVisible();
});

test('the ribbon collapses and shows again', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Ribbon Display Options' }).click();
  await page.getByRole('menuitemradio', { name: 'Show tabs only' }).click();
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeHidden();
  await page.getByRole('tab', { name: 'Insert' }).click();
  await expect(page.getByRole('toolbar', { name: 'Insert tools' })).toBeVisible();
});

test('File opens a menu, not a tab', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'File' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
});

test('the status bar sums the selection and counts the workbook', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('1\n2\n=A1+A2\n');
  await cell(page, 'A1').click();
  await cell(page, 'A3').click({ modifiers: ['Shift'] });
  const status = page.getByRole('group', { name: 'Workbook status' });
  await expect(status.getByRole('button', { name: /^Average/ })).toHaveText(
    'Average: 2Count: 3Sum: 6',
  );
  await status.getByRole('button', { name: /^Average/ }).click();
  await page.getByRole('menuitemradio', { name: /^Maximum/ }).click();
  await page.keyboard.press('Escape');
  await expect(status.getByRole('button', { name: /^Average/ })).toContainText('Max: 3');

  await status.getByRole('button', { name: 'Workbook Statistics' }).click();
  const dialog = page.getByRole('dialog', { name: 'Workbook Statistics' });
  await expect(dialog.getByRole('row', { name: /Cells with data/ }).first()).toContainText('3');
  await expect(dialog.getByRole('row', { name: /Formulas/ }).first()).toContainText('1');
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(dialog).toBeHidden();
});

test('zoom steps and its menu, and the formula bar expands', async ({ page }) => {
  await newSpreadsheet(page);
  const zoom = page.getByRole('group', { name: 'Zoom' });
  await zoom.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom.getByRole('button', { name: 'Zoom', exact: true })).toHaveText('110%');
  await zoom.getByRole('button', { name: 'Zoom', exact: true }).click();
  await page.getByRole('menuitem', { name: '75%', exact: true }).click();
  await expect(zoom.getByRole('button', { name: 'Zoom', exact: true })).toHaveText('75%');

  const bar = page.getByRole('textbox', { name: 'Cell input' });
  const before = (await bar.boundingBox())?.height ?? 0;
  await page.getByRole('button', { name: 'Expand Formula Bar' }).click();
  await expect(page.getByRole('button', { name: 'Collapse Formula Bar' })).toBeVisible();
  expect((await bar.boundingBox())?.height ?? 0).toBeGreaterThan(before);
});

test('the expanded formula bar shows several lines, wrapped, and its edge resizes it', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const long = 'A long note that runs on well past the width of the formula bar, '.repeat(12);
  await cell(page, 'A1').click();
  await page.keyboard.type(`${long}\n`);
  await cell(page, 'A1').click();
  const bar = page.getByRole('textbox', { name: 'Cell input' });
  await expect(bar).toHaveValue(long);
  const one = (await bar.boundingBox())?.height ?? 0;

  await page.getByRole('button', { name: 'Expand Formula Bar' }).click();
  const edge = page.getByRole('separator', { name: 'Resize Formula Bar' });
  await expect(edge).toHaveAttribute('aria-valuenow', '3');
  // Three lines of 20px, the text wrapped over them and on.
  await expect.poll(async () => (await bar.boundingBox())?.height).toBe(64);
  expect(one).toBeLessThan(30);
  expect(await bar.evaluate((el) => el.scrollHeight > el.clientHeight + 20)).toBe(true);
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // Dragging the edge down two lines shows five; the grid moves down with it.
  const grid = page.getByRole('grid', { name: 'Sheet' });
  const top = (await grid.boundingBox())?.y ?? 0;
  const box = await edge.boundingBox();
  if (box === null) throw new Error('No edge');
  await page.mouse.move(box.x + 200, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + box.height / 2 + 41, { steps: 4 });
  await page.mouse.up();
  await expect(edge).toHaveAttribute('aria-valuenow', '5');
  await expect.poll(async () => (await bar.boundingBox())?.height).toBe(104);
  expect((await grid.boundingBox())?.y).toBeCloseTo(top + 40, 0);

  // Typing in it still goes to the cell, Enter putting it in.
  await page.keyboard.press('F2');
  await page.keyboard.type('!');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A2')).toHaveAttribute('aria-selected', 'true');
  await cell(page, 'A1').click();
  await expect(bar).toHaveValue(`${long}!`);

  await page.getByRole('button', { name: 'Collapse Formula Bar' }).click();
  await expect(edge).toHaveCount(0);
  await expect.poll(async () => (await bar.boundingBox())?.height).toBe(one);
});

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function columnHeader(page: Page, name: string) {
  return page.getByRole('columnheader', { name, exact: true });
}

function rowHeader(page: Page, name: string) {
  return page.getByRole('rowheader', { name, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

/** Types each input into a column of cells from A1 down. */
async function typeColumn(page: Page, inputs: string[]) {
  for (const input of inputs) await page.keyboard.type(`${input}\n`);
}

async function cellMenu(page: Page, address: string, item: string) {
  await cell(page, address).click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: item, exact: true })
    .click();
}

test('the cell menu inserts rows above, and undo takes them out', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, ['1', '2', '=A1+A2']);
  await expect(cell(page, 'A3')).toHaveText('3');

  await cellMenu(page, 'A2', 'Insert 1 row above');
  await expect(cell(page, 'A2')).toHaveText('');
  await expect(cell(page, 'A3')).toHaveText('2');
  await expect(cell(page, 'A4')).toHaveText('3');
  await cell(page, 'A4').click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('=A1+A3');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A3')).toHaveText('3');
  await expect(cell(page, 'A2')).toHaveText('2');
  await saved(page);
});

test('the cell menu names as many rows and columns as are selected', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await cell(page, 'C4').click({ modifiers: ['Shift'] });
  await cell(page, 'C3').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  for (const name of [
    'Insert 3 rows above',
    'Insert 3 rows below',
    'Insert 2 columns left',
    'Insert 2 columns right',
    'Insert cells and shift down',
    'Insert cells and shift right',
    'Delete rows 2 - 4',
    'Delete columns B - C',
    'Delete cells and shift up',
    'Delete cells and shift left',
  ]) {
    await expect(menu.getByRole('menuitem', { name, exact: true })).toBeEnabled();
  }
});

test('deleting a row makes references to it #REF!, and undo brings it back', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, ['5', '6', '=A1*2', '=A2*2']);
  await cellMenu(page, 'A1', 'Delete row');
  await expect(cell(page, 'A1')).toHaveText('6');
  await expect(cell(page, 'A2')).toHaveText('#REF!');
  await expect(cell(page, 'A3')).toHaveText('12');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A1')).toHaveText('5');
  await expect(cell(page, 'A3')).toHaveText('10');
});

test('cells are deleted and inserted with the others shifting', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, ['a', 'b', 'c']);
  await cell(page, 'B1').click();
  await page.keyboard.type('x\n');

  await cellMenu(page, 'A1', 'Delete cells and shift up');
  await expect(cell(page, 'A1')).toHaveText('b');
  await expect(cell(page, 'A2')).toHaveText('c');
  await expect(cell(page, 'B1')).toHaveText('x');

  await cellMenu(page, 'A1', 'Delete cells and shift left');
  await expect(cell(page, 'A1')).toHaveText('x');
  await expect(cell(page, 'A2')).toHaveText('c');

  await cellMenu(page, 'A1', 'Insert cells and shift right');
  await expect(cell(page, 'A1')).toHaveText('');
  await expect(cell(page, 'B1')).toHaveText('x');

  await cellMenu(page, 'A2', 'Insert cells and shift down');
  await expect(cell(page, 'A2')).toHaveText('');
  await expect(cell(page, 'A3')).toHaveText('c');
});

test('a column header menu selects its column, then inserts and deletes', async ({ page }) => {
  await newSpreadsheet(page);
  for (const text of ['a', 'b', 'c']) {
    await page.keyboard.type(text);
    await page.keyboard.press('Tab');
  }
  await expect(cell(page, 'C1')).toHaveText('c');
  await columnHeader(page, 'B').click({ button: 'right' });
  await expect(cell(page, 'B5')).toHaveAttribute('aria-selected', 'true');
  const menu = page.getByRole('menu', { name: 'Column actions' });
  await menu.getByRole('menuitem', { name: 'Insert 1 column left' }).click();
  await expect(cell(page, 'B1')).toHaveText('');
  await expect(cell(page, 'C1')).toHaveText('b');
  await expect(menu).toBeHidden();

  await columnHeader(page, 'C').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete column' }).click();
  await expect(cell(page, 'C1')).toHaveText('c');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'C1')).toHaveText('b');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B1')).toHaveText('b');
});

test('a row header menu clears and inserts below the selected rows', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, ['1', '2', '3']);
  await rowHeader(page, '1').click();
  await rowHeader(page, '2').click({ modifiers: ['Shift'] });
  // Right-clicking a selected row keeps the selection.
  await rowHeader(page, '2').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Row actions' });
  await expect(menu.getByRole('menuitem', { name: 'Clear rows 1 - 2' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Hide rows 1 - 2' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Insert 2 rows below' }).click();
  await expect(cell(page, 'A3')).toHaveText('');
  await expect(cell(page, 'A5')).toHaveText('3');

  await rowHeader(page, '5').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Clear row' }).click();
  await expect(cell(page, 'A5')).toHaveText('');
  await expect(cell(page, 'A1')).toHaveText('1');
});

test('Resize column sets a width in pixels, or fits the data', async ({ page }) => {
  await newSpreadsheet(page);
  await columnHeader(page, 'B').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Column actions' })
    .getByRole('menuitem', { name: 'Resize column' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Resize column' });
  const width = dialog.getByRole('textbox', { name: 'Column width in pixels' });
  await expect(width).toHaveValue('64');
  await width.fill('180');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await columnHeader(page, 'B').boundingBox())?.width).toBe(180);

  await cell(page, 'C1').click();
  await page.keyboard.type('A rather long label for this column\n');
  await columnHeader(page, 'C').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Resize column' }).click();
  await page.getByRole('radio', { name: 'Fit to data' }).check();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect
    .poll(async () => (await columnHeader(page, 'C').boundingBox())?.width ?? 0)
    .toBeGreaterThan(150);

  // Cancel changes nothing.
  await columnHeader(page, 'B').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Resize column' }).click();
  await page.getByRole('textbox', { name: 'Column width in pixels' }).fill('40');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect((await columnHeader(page, 'B').boundingBox())?.width).toBe(180);
});

test('Resize rows sets the height of every selected row', async ({ page }) => {
  await newSpreadsheet(page);
  await rowHeader(page, '2').click();
  await rowHeader(page, '3').click({ modifiers: ['Shift'] });
  await rowHeader(page, '3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Resize rows 2 - 3' }).click();
  const dialog = page.getByRole('dialog', { name: 'Resize rows 2 - 3' });
  await dialog.getByRole('textbox', { name: 'Row height in pixels' }).fill('42');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await rowHeader(page, '2').boundingBox())?.height).toBe(42);
  expect((await rowHeader(page, '3').boundingBox())?.height).toBe(42);
  expect((await rowHeader(page, '4').boundingBox())?.height).toBe(20);
});

test('the keyboard inserts and deletes whole selected rows and columns', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, ['1', '2']);
  await rowHeader(page, '1').click();
  await page.keyboard.press('ControlOrMeta+Alt+=');
  await expect(cell(page, 'A1')).toHaveText('');
  await expect(cell(page, 'A2')).toHaveText('1');

  await page.keyboard.press('ControlOrMeta+Alt+-');
  await expect(cell(page, 'A1')).toHaveText('1');

  await columnHeader(page, 'A').click();
  await page.keyboard.press('ControlOrMeta+Alt+=');
  await expect(cell(page, 'B1')).toHaveText('1');
  await page.keyboard.press('ControlOrMeta+Alt+-');
  await expect(cell(page, 'A1')).toHaveText('1');

  // On cells that are not whole rows or columns, the keys do nothing.
  await cell(page, 'A1').click();
  await page.keyboard.press('ControlOrMeta+Alt+-');
  await expect(cell(page, 'A1')).toHaveText('1');
  await saved(page);
});

import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Page, test } from '@playwright/test';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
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
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

/** Types each input into a column of cells from A1 down. */
async function typeColumn(page: Page, inputs: string[]) {
  for (const input of inputs) await page.keyboard.type(`${input}\n`);
}

async function cellMenu(page: Page, address: string, group: string, item: string) {
  await cell(page, address).click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: group, exact: true })
    .click();
  await page
    .getByRole('menu', { name: group, exact: true })
    .getByRole('menuitem', { name: item, exact: true })
    .click();
}

test('the cell menu inserts rows above, and undo takes them out', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, ['1', '2', '=A1+A2']);
  await expect(cell(page, 'A3')).toHaveText('3');

  await cellMenu(page, 'A2', 'Insert', '1 Row Above');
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
  for (const [group, items] of [
    [
      'Insert',
      [
        '3 Rows Above',
        '3 Rows Below',
        '2 Columns Left',
        '2 Columns Right',
        'Shift Cells Down',
        'Shift Cells Right',
      ],
    ],
    ['Delete', ['Rows 2 - 4', 'Columns B - C', 'Shift Cells Up', 'Shift Cells Left']],
  ] as const) {
    await menu.getByRole('menuitem', { name: group, exact: true }).click();
    const submenu = page.getByRole('menu', { name: group, exact: true });
    for (const name of items)
      await expect(submenu.getByRole('menuitem', { name, exact: true })).toBeEnabled();
  }
});

test('deleting a row makes references to it #REF!, and undo brings it back', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, ['5', '6', '=A1*2', '=A2*2']);
  await cellMenu(page, 'A1', 'Delete', 'Row 1');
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

  await cellMenu(page, 'A1', 'Delete', 'Shift Cells Up');
  await expect(cell(page, 'A1')).toHaveText('b');
  await expect(cell(page, 'A2')).toHaveText('c');
  await expect(cell(page, 'B1')).toHaveText('x');

  await cellMenu(page, 'A1', 'Delete', 'Shift Cells Left');
  await expect(cell(page, 'A1')).toHaveText('x');
  await expect(cell(page, 'A2')).toHaveText('c');

  await cellMenu(page, 'A1', 'Insert', 'Shift Cells Right');
  await expect(cell(page, 'A1')).toHaveText('');
  await expect(cell(page, 'B1')).toHaveText('x');

  await cellMenu(page, 'A2', 'Insert', 'Shift Cells Down');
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
  await menu.getByRole('menuitem', { name: 'Insert 1 Column Left' }).click();
  await expect(cell(page, 'B1')).toHaveText('');
  await expect(cell(page, 'C1')).toHaveText('b');
  await expect(menu).toBeHidden();

  await columnHeader(page, 'C').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete Column C' }).click();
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
  await expect(menu.getByRole('menuitem', { name: 'Clear Contents' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Hide Rows 1 - 2' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Insert 2 Rows Below' }).click();
  await expect(cell(page, 'A3')).toHaveText('');
  await expect(cell(page, 'A5')).toHaveText('3');

  await rowHeader(page, '5').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Clear Contents' }).click();
  await expect(cell(page, 'A5')).toHaveText('');
  await expect(cell(page, 'A1')).toHaveText('1');
});

test('Column Width has Custom and AutoFit', async ({ page }) => {
  await newSpreadsheet(page);
  await columnHeader(page, 'B').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Column actions' })
    .getByRole('menuitem', { name: 'Column Width' })
    .click();
  const widths = page.getByRole('menu', { name: 'Column Width', exact: true });
  await widths.getByRole('menuitem', { name: 'Custom' }).click();
  const dialog = page.getByRole('dialog', { name: 'Column Width' });
  const width = dialog.getByRole('textbox', { name: 'Column width in characters' });
  await expect(width).toHaveValue('8.43');
  await width.fill('25');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await columnHeader(page, 'B').boundingBox())?.width).toBe(180);

  await cell(page, 'C1').click();
  await page.keyboard.type('A rather long label for this column\n');
  await columnHeader(page, 'C').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Column Width' }).click();
  await widths.getByRole('menuitem', { name: 'AutoFit' }).click();
  await expect
    .poll(async () => (await columnHeader(page, 'C').boundingBox())?.width ?? 0)
    .toBeGreaterThan(150);

  // Cancel changes nothing.
  await columnHeader(page, 'B').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Column Width' }).click();
  await widths.getByRole('menuitem', { name: 'Custom' }).click();
  await width.fill('40');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect((await columnHeader(page, 'B').boundingBox())?.width).toBe(180);
});

test('Custom Row Height sets every selected row', async ({ page }) => {
  await newSpreadsheet(page);
  await rowHeader(page, '2').click();
  await rowHeader(page, '3').click({ modifiers: ['Shift'] });
  await rowHeader(page, '3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Row Height' }).click();
  await page
    .getByRole('menu', { name: 'Row Height' })
    .getByRole('menuitem', { name: 'Custom' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Row Height' });
  await dialog.getByRole('textbox', { name: 'Row height in points' }).fill('31.5');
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

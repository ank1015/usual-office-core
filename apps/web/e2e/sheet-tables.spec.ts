import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { convertToTable } from './ribbon.ts';

async function newSpreadsheet(page: Page) {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

/** Clicks a cell by its corner, away from a checkbox or stars in it. */
async function select(page: Page, address: string) {
  await cell(page, address).click({ position: { x: 3, y: 3 } });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

async function reload(page: Page) {
  await saved(page);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

/** Types rows of cells from the active cell: Tab between cells, Enter after each row. */
async function typeRows(page: Page, rows: string[][]) {
  for (const row of rows) {
    for (const [i, input] of row.entries()) {
      await page.keyboard.type(input);
      await page.keyboard.press(i === row.length - 1 ? 'Enter' : 'Tab');
    }
  }
}

const TASKS = [
  ['Task', 'Status', 'Done', 'Cost', 'Due'],
  ['Plan', 'Open', 'TRUE', '$10', '1/2/2027'],
  ['Build', 'Done', 'FALSE', '$20', '1/3/2027'],
  ['Ship', 'Open', 'TRUE', '$5', '1/4/2027'],
];

/** The tasks typed at B2, made a table (B2:F5) from a cell inside it. */
async function taskTable(page: Page) {
  await cell(page, 'B2').click();
  await typeRows(page, TASKS);
  await cell(page, 'C3').click();
  await convertToTable(page);
  await expect(tab(page, 'Table1')).toBeVisible();
}

function tab(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function tableMenu(page: Page, table: string, item: string) {
  await tab(page, table).click();
  await page
    .getByRole('menu', { name: `${table} menu` })
    .getByRole('menuitem', { name: item, exact: true })
    .click();
}

async function columnType(page: Page, column: string, type: string) {
  await page.getByRole('button', { name: `${column} column`, exact: true }).click();
  await page
    .getByRole('menu', { name: `${column} column` })
    .getByRole('menuitemradio', { name: type, exact: true })
    .click();
}

async function expectType(page: Page, column: string, type: string) {
  await page.getByRole('button', { name: `${column} column`, exact: true }).click();
  const menu = page.getByRole('menu', { name: `${column} column` });
  await expect(menu.getByRole('menuitemradio', { name: type, exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
}

test('Convert to table makes a table of the data around the cell, typed from its data', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await taskTable(page);

  // The header band, in the table's colour, with each column's menu.
  await expect(cell(page, 'B2')).toHaveCSS('background-color', 'rgb(91, 107, 122)');
  await expect(cell(page, 'B2')).toHaveCSS('color', 'rgb(255, 255, 255)');
  for (const name of ['Task', 'Status', 'Done', 'Cost', 'Due'])
    await expect(page.getByRole('button', { name: `${name} column` })).toBeVisible();
  // Rows in alternating colours.
  await expect(cell(page, 'B3')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(cell(page, 'B4')).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(cell(page, 'A3')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  // Types guessed as Sheets guesses them.
  await expectType(page, 'Task', 'Text');
  await expectType(page, 'Status', 'Dropdown');
  await expectType(page, 'Done', 'Checkbox');
  await expectType(page, 'Cost', 'Currency');
  await expectType(page, 'Due', 'Date');
  await expect(cell(page, 'C3')).toHaveText('Open');
  await expect(page.getByRole('checkbox', { name: 'D3' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'D4' })).not.toBeChecked();
  await expect(cell(page, 'E3')).toHaveText('$10.00');

  await reload(page);
  await expect(tab(page, 'Table1')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'D5' })).toBeChecked();
  await expect(cell(page, 'B2')).toHaveCSS('background-color', 'rgb(91, 107, 122)');
});

test('undo takes a table away; the shortcut converts the selection', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Name', 'Score'],
    ['Ann', '3'],
    ['Bob', '5'],
  ]);
  await cell(page, 'A1').click();
  await cell(page, 'B2').click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+Alt+t');
  await expect(tab(page, 'Table1')).toBeVisible();
  // Only the selection: row 3 is not in it.
  await expect(cell(page, 'A3')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('button', { name: 'Score column' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(tab(page, 'Table1')).toBeHidden();
  await expect(cell(page, 'A1')).toHaveText('Name');
  await expect(page.getByRole('button', { name: 'Score column' })).toBeHidden();
  await reload(page);
  await expect(tab(page, 'Table1')).toBeHidden();
});

test('a column type formats its cells and flags what does not fit', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Item', 'Amount'],
    ['Pen', '0.5'],
    ['Ink', '2'],
  ]);
  await cell(page, 'A1').click();
  await convertToTable(page);
  await expectType(page, 'Amount', 'Number');

  await columnType(page, 'Amount', 'Percent');
  await expect(cell(page, 'B2')).toHaveText('50.00%');
  await columnType(page, 'Amount', 'Currency');
  await expect(cell(page, 'B3')).toHaveText('$2.00');

  await cell(page, 'B3').click();
  await page.keyboard.type('lots\n');
  await expect(page.getByRole('img', { name: 'B3: Enter a number' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B3')).toHaveText('$2.00');
  await expect(page.getByRole('img', { name: 'B3: Enter a number' })).toBeHidden();

  await reload(page);
  await expectType(page, 'Amount', 'Currency');
  await expect(cell(page, 'B2')).toHaveText('$0.50');
});

test('checkboxes toggle with a click and with Space', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Task', 'Done'],
    ['A', 'FALSE'],
    ['B', 'FALSE'],
  ]);
  await cell(page, 'A1').click();
  await convertToTable(page);
  const b2 = page.getByRole('checkbox', { name: 'B2' });
  const b3 = page.getByRole('checkbox', { name: 'B3' });

  await b2.click();
  await expect(b2).toBeChecked();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('TRUE');
  await select(page, 'B3');
  await page.keyboard.press(' ');
  await expect(b3).toBeChecked();
  await page.keyboard.press(' ');
  await expect(b3).not.toBeChecked();
  // Space elsewhere types, as always.
  await cell(page, 'A3').click();
  await page.keyboard.type(' x\n');
  await expect(cell(page, 'A3')).toHaveText(' x');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A3')).toHaveText('B');
  await expect(b3).not.toBeChecked();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(b3).toBeChecked();
  await reload(page);
  await expect(b2).toBeChecked();
  await expect(b3).toBeChecked();
});

test('a rating column shows stars to click', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [['Film', 'Stars'], ['Up', '4'], ['Cars']]);
  await cell(page, 'A1').click();
  await cell(page, 'B3').click({ modifiers: ['Shift'] });
  await convertToTable(page);
  await columnType(page, 'Stars', 'Rating');
  const up = page.getByRole('group', { name: 'B2', exact: true });
  await expect(up.getByRole('button', { name: '4 stars' })).toHaveAttribute('aria-pressed', 'true');
  await expect(up.getByRole('button', { name: '5 stars' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  await page
    .getByRole('group', { name: 'B3', exact: true })
    .getByRole('button', { name: '2 stars' })
    .click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('2');
  await select(page, 'B2');
  await page.keyboard.type('9\n');
  await expect(
    page.getByRole('img', { name: 'B2: Enter a whole number from 0 to 5' }),
  ).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');

  await reload(page);
  await expect(
    page.getByRole('group', { name: 'B3', exact: true }).getByRole('button', { name: '2 stars' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('group', { name: 'B2', exact: true }).getByRole('button', { name: '4 stars' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('a dropdown column picks from its options, edited with their colours', async ({ page }) => {
  await newSpreadsheet(page);
  await taskTable(page);

  await page.getByRole('button', { name: 'C4 options' }).click();
  const options = page.getByRole('menu', { name: 'C4 options' });
  await expect(options.getByRole('menuitemradio', { name: 'Done' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await options.getByRole('menuitemradio', { name: 'Open' }).click();
  await expect(cell(page, 'C4')).toHaveText('Open');

  await page.getByRole('button', { name: 'C3 options' }).click();
  await page
    .getByRole('menu', { name: 'C3 options' })
    .getByRole('menuitem', { name: 'Edit dropdown' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Edit dropdown' });
  await dialog.getByRole('button', { name: 'Add another item' }).click();
  await dialog.getByRole('textbox', { name: 'Option 3' }).fill('Blocked');
  await dialog.getByRole('button', { name: 'Color of option 3' }).click();
  await dialog.getByRole('radio', { name: '#f6c7c4' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'C5 options' }).click();
  await page
    .getByRole('menu', { name: 'C5 options' })
    .getByRole('menuitemradio', { name: 'Blocked' })
    .click();
  await expect(cell(page, 'C5')).toHaveText('Blocked');
  await expect(cell(page, 'C5').getByText('Blocked')).toHaveCSS(
    'background-color',
    'rgb(246, 199, 196)',
  );
  // A value not in the list is flagged.
  await cell(page, 'C3').click();
  await page.keyboard.type('Maybe\n');
  await expect(page.getByRole('img', { name: 'C3: Enter an item of the list' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('img', { name: 'C3: Enter an item of the list' })).toBeHidden();
  await reload(page);
  await expect(cell(page, 'C5')).toHaveText('Blocked');
  await page.getByRole('button', { name: 'C5 options' }).click();
  await expect(
    page.getByRole('menu', { name: 'C5 options' }).getByRole('menuitemradio'),
  ).toHaveText(['Open', 'Done', 'Blocked']);
});

test('the table menu renames the table and sets its colour and header', async ({ page }) => {
  await newSpreadsheet(page);
  await taskTable(page);

  await tableMenu(page, 'Table1', 'Rename table');
  const name = page.getByRole('textbox', { name: 'Table name' });
  await expect(name).toBeFocused();
  await name.fill('Tasks');
  await name.press('Enter');
  await expect(tab(page, 'Tasks')).toBeVisible();

  await tableMenu(page, 'Tasks', 'Table settings');
  const dialog = page.getByRole('dialog', { name: 'Table settings' });
  await expect(dialog.getByRole('textbox', { name: 'Table range' })).toHaveValue('B2:F5');
  await dialog.getByRole('radio', { name: '#1a73e8' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'B2')).toHaveCSS('background-color', 'rgb(26, 115, 232)');

  await tableMenu(page, 'Tasks', 'Table settings');
  await dialog.getByRole('checkbox', { name: 'Header row' }).uncheck();
  await dialog.getByRole('button', { name: 'Done' }).click();
  // The first row is data now: no header band, the columns keep their names and types.
  await expect(cell(page, 'B2')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('button', { name: 'Done column' })).toBeHidden();
  await expect(page.getByRole('checkbox', { name: 'D3' })).toBeChecked();
  await expect(page.getByRole('img', { name: 'D2: Enter TRUE or FALSE' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: 'Done column' })).toBeVisible();
  await reload(page);
  await expect(tab(page, 'Tasks')).toBeVisible();
  await expect(cell(page, 'B2')).toHaveCSS('background-color', 'rgb(26, 115, 232)');
});

test('a table is converted to a normal range, or deleted with its data', async ({ page }) => {
  await newSpreadsheet(page);
  await taskTable(page);

  await tableMenu(page, 'Table1', 'Convert to normal range');
  await expect(tab(page, 'Table1')).toBeHidden();
  await expect(cell(page, 'B2')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(cell(page, 'D3')).toHaveText('TRUE');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(tab(page, 'Table1')).toBeVisible();

  await tableMenu(page, 'Table1', 'Delete table');
  await expect(tab(page, 'Table1')).toBeHidden();
  await expect(cell(page, 'B2')).toHaveText('');
  await expect(cell(page, 'E3')).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B2')).toHaveText('Task');
  await expect(tab(page, 'Table1')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(tab(page, 'Table1')).toBeHidden();
  await reload(page);
  await expect(cell(page, 'B2')).toHaveText('');
  await expect(tab(page, 'Table1')).toBeHidden();
});

test('rows and columns are inserted in the table, and it grows as it is typed next to', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await taskTable(page);
  // Something beside the table, which inserting in the table leaves alone.
  await cell(page, 'H4').click();
  await page.keyboard.type('beside\n');

  await cell(page, 'C4').click();
  await tableMenu(page, 'Table1', 'Insert row above');
  await expect(cell(page, 'B4')).toHaveText('');
  await expect(cell(page, 'B5')).toHaveText('Build');
  await expect(cell(page, 'H4')).toHaveText('beside');
  await expect(cell(page, 'B6')).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('checkbox', { name: 'D4' })).toBeVisible();

  await tableMenu(page, 'Table1', 'Insert column right');
  await expect(cell(page, 'D2')).toHaveText('Column 1');
  await expect(page.getByRole('button', { name: 'Column 1 column' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'E3' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'D2')).toHaveText('Done');

  // Typing directly below the table grows it by a row; right of it, by a column.
  await cell(page, 'B7').click();
  await page.keyboard.type('Test\n');
  await expect(page.getByRole('checkbox', { name: 'D7' })).toBeVisible();
  await cell(page, 'G3').click();
  await page.keyboard.type('Owner\n');
  await expect(cell(page, 'G2')).toHaveText('Column 1');
  await expect(page.getByRole('button', { name: 'Column 1 column' })).toBeVisible();
  // Below the table with a gap, it does not grow.
  await cell(page, 'B9').click();
  await page.keyboard.type('Notes\n');
  await expect(cell(page, 'B9')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: 'Column 1 column' })).toBeHidden();
  await expect(cell(page, 'G3')).toHaveText('');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await reload(page);
  await expect(page.getByRole('checkbox', { name: 'D7' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Column 1 column' })).toBeVisible();
});

import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Data, as Excel for the web's (spec/reference/excel, 15, 16, 22, 53, 54, 65): its controls,
// dialogs and what they leave on the grid do what Excel's do.

import { expect, type Page, test } from '@playwright/test';

import { selectIn } from './ribbon.ts';

async function newSpreadsheet(page: Page) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function menu(page: Page, name: string) {
  return page.getByRole('menu', { name, exact: true });
}

function dialog(page: Page, name: string) {
  return page.getByRole('dialog', { name, exact: true });
}

async function openData(page: Page) {
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
}

/** Types rows of cells from A1: cells split by Tab, rows by Enter. */
async function typeRows(page: Page, rows: string[][]) {
  await cell(page, 'A1').click();
  for (const row of rows) {
    for (const [i, text] of row.entries()) {
      if (text !== '') await page.keyboard.type(text);
      await page.keyboard.press(i === row.length - 1 ? 'Enter' : 'Tab');
    }
  }
}

async function column(page: Page, col: string, count: number) {
  const texts: string[] = [];
  for (let i = 1; i <= count; i++) texts.push((await cell(page, `${col}${i}`).textContent()) ?? '');
  return texts;
}

test('[SHEETS-DATA-UI-001] the Data tab has direct filter and outline controls', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openData(page);
  const tools = page.getByRole('toolbar', { name: 'Data tools' });
  for (const name of [
    'Sort Ascending',
    'Sort Descending',
    'Custom Sort',
    'Create Filter',
    'Group',
    'Data Validation',
    'Split Text to Columns',
    'Flash Fill',
    'Remove Duplicates',
  ])
    await expect(tools.getByRole('button', { name, exact: true })).toBeEnabled();
  await expect(tools.getByRole('button', { name: 'Clear', exact: true })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Reapply', exact: true })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Ungroup', exact: true })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Refresh All', exact: true })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Refresh All options' })).toHaveCount(0);
  await tools.getByRole('button', { name: 'Queries & Connections', exact: true }).click();
  const connections = page.getByRole('complementary', { name: 'Queries & Connections' });
  await expect(connections.getByText('No queries or connections in this workbook.')).toBeVisible();
  await tools.getByRole('button', { name: 'More options' }).click();
  const more = menu(page, 'More options');
  await expect(more.getByRole('menuitem', { name: 'Workbook Links' })).toBeDisabled();
  await expect(more.getByRole('menuitem', { name: 'Convert to Data Type' })).toBeDisabled();
});

test('Sort Ascending and Descending sort the data around the cell, keeping its header', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Name', 'Score'],
    ['b', '2'],
    ['c', '3'],
    ['a', '1'],
  ]);
  await cell(page, 'B3').click();
  await openData(page);
  await page.getByRole('button', { name: 'Sort Descending', exact: true }).click();
  expect(await column(page, 'A', 4)).toEqual(['Name', 'c', 'b', 'a']);
  await cell(page, 'A2').click();
  await page.getByRole('button', { name: 'Sort Ascending', exact: true }).click();
  expect(await column(page, 'A', 4)).toEqual(['Name', 'a', 'b', 'c']);
  expect(await column(page, 'B', 4)).toEqual(['Score', '1', '2', '3']);
});

test('[SHEETS-DATA-UI-002] Custom Sort sorts by levels, with Add, Copy, Delete and move', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Team', 'Name'],
    ['x', 'b'],
    ['y', 'a'],
    ['x', 'a'],
  ]);
  await cell(page, 'A1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Custom Sort', exact: true }).click();
  const sort = dialog(page, 'Custom Sort');
  await expect(page.locator('[role="gridcell"][aria-label="B4"]')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // All text: Excel does not take the first row for headers until told.
  await expect(sort.getByRole('checkbox', { name: 'My data has headers' })).not.toBeChecked();
  await sort.getByRole('checkbox', { name: 'My data has headers' }).check();
  const levels = sort.getByRole('listitem');
  await expect(levels).toHaveCount(1);
  const top = (await sort.boundingBox())?.y;
  await expect(levels.first().getByRole('combobox', { name: 'Column' })).toHaveText('Team');
  await expect(levels.first().getByRole('combobox', { name: 'Sort On' })).toHaveText('Cell Values');
  await sort.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(levels).toHaveCount(2);
  expect((await sort.boundingBox())?.y).toBe(top);
  await expect(levels.nth(1)).toHaveAccessibleName('Then by');
  await expect(levels.nth(1).getByRole('combobox', { name: 'Column' })).toHaveText('');
  await expect(sort.getByRole('button', { name: 'OK', exact: true })).toBeDisabled();
  await selectIn(levels.nth(1).getByRole('combobox', { name: 'Column' }), 'Name');
  await selectIn(levels.nth(1).getByRole('combobox', { name: 'Order' }), 'Sort Descending');
  await sort.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(levels).toHaveCount(3);
  await sort.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(levels).toHaveCount(2);
  await sort.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(sort).toBeHidden();
  expect(await column(page, 'A', 4)).toEqual(['Team', 'x', 'x', 'y']);
  expect(await column(page, 'B', 4)).toEqual(['Name', 'b', 'a', 'a']);
  // Move Up puts Name first.
  await page.getByRole('button', { name: 'Custom Sort', exact: true }).click();
  await sort.getByRole('checkbox', { name: 'My data has headers' }).check();
  await sort.getByRole('button', { name: 'Add', exact: true }).click();
  await selectIn(levels.nth(1).getByRole('combobox', { name: 'Column' }), 'Name');
  await sort.getByRole('button', { name: 'Move Up' }).click();
  await expect(levels.first().getByRole('combobox', { name: 'Column' })).toHaveText('Name');
  await sort.getByRole('button', { name: 'OK', exact: true }).click();
  expect(await column(page, 'B', 4)).toEqual(['Name', 'a', 'a', 'b']);
  expect(await column(page, 'A', 4)).toEqual(['Team', 'x', 'y', 'x']);
});

test('Custom Sort: case, left to right, a custom list, and colour on top', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [['Mar'], ['Jan'], ['Feb']]);
  await cell(page, 'A1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Custom Sort', exact: true }).click();
  const sort = dialog(page, 'Custom Sort');
  await selectIn(sort.getByRole('combobox', { name: 'Order' }), 'Custom List...');
  const lists = dialog(page, 'Custom Lists');
  await lists.getByRole('option', { name: /^Jan, Feb, Mar/ }).click();
  await expect(lists.getByRole('textbox', { name: 'List entries:' })).toHaveValue(/Jan\nFeb/);
  await lists.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(sort.getByRole('combobox', { name: 'Order' })).toHaveText(/^Jan, Feb, Mar/);
  await sort.getByRole('button', { name: 'OK', exact: true }).click();
  expect(await column(page, 'A', 3)).toEqual(['Jan', 'Feb', 'Mar']);

  // Options: orientation left to right sorts a row.
  await page.getByRole('textbox', { name: 'Name box' }).fill('C5');
  await page.keyboard.press('Enter');
  await page.keyboard.type('b');
  await page.keyboard.press('Tab');
  await page.keyboard.type('a\n');
  await page.getByRole('textbox', { name: 'Name box' }).fill('C5:D5');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Custom Sort', exact: true }).click();
  await sort.getByRole('button', { name: 'Options' }).click();
  const options = page.getByRole('dialog', { name: 'Sort Options' });
  await expect(options.getByRole('checkbox', { name: 'Case sensitive' })).not.toBeChecked();
  await options.getByRole('radio', { name: 'Sort left to right' }).check();
  await page.keyboard.press('Escape');
  await expect(sort.getByRole('combobox', { name: 'Row' })).toHaveText('Row 5');
  await expect(sort.getByRole('checkbox', { name: 'My data has headers' })).toBeDisabled();
  await sort.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(cell(page, 'C5')).toHaveText('a');
  await expect(cell(page, 'D5')).toHaveText('b');
});

test('Custom Sort by cell colour puts that colour on top', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [['a'], ['b'], ['c']]);
  await cell(page, 'A3').click();
  await page.getByRole('button', { name: 'Fill Color', exact: true }).click();
  await cell(page, 'A1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Custom Sort', exact: true }).click();
  const sort = dialog(page, 'Custom Sort');
  await selectIn(sort.getByRole('combobox', { name: 'Sort On' }), 'Cell Color');
  await expect(sort.getByRole('combobox', { name: 'Position' })).toHaveText('On Top');
  await selectIn(sort.getByRole('combobox', { name: 'Color' }), '#ffff00');
  await sort.getByRole('button', { name: 'OK', exact: true }).click();
  expect(await column(page, 'A', 3)).toEqual(['c', 'a', 'b']);
});

test('[SHEETS-DATA-UI-001] Filter is a toggle and fits its header text beside the dropdown', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [['Long header name'], ['a'], ['b']]);
  await cell(page, 'A1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Create Filter', exact: true }).click();
  const filter = page.getByRole('button', { name: 'Remove Filter', exact: true });
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  const button = page.getByRole('button', { name: 'Filter column A' });
  await expect(button).toBeVisible();
  const textBounds = await cell(page, 'A1').getByText('Long header name').boundingBox();
  const buttonBounds = await button.boundingBox();
  expect(textBounds && textBounds.x + textBounds.width).toBeLessThanOrEqual(buttonBounds?.x ?? 0);
  await expect(page.getByRole('button', { name: 'Clear', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Reapply', exact: true })).toBeEnabled();
  await filter.click();
  await expect(button).toBeHidden();
  await page.getByRole('button', { name: 'Create Filter', exact: true }).click();
  await expect(button).toBeVisible();
});

test('Data Validation: a whole number rule, with Excel’s Stop alert, Retry and Cancel', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openData(page);
  await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
  const form = dialog(page, 'Data Validation');
  await expect(form.getByRole('tab', { name: 'Settings' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(form.getByRole('combobox', { name: 'Data', exact: true })).toBeDisabled();
  await expect(form.getByRole('checkbox', { name: 'Ignore blank' })).toBeDisabled();
  await selectIn(form.getByRole('combobox', { name: 'Allow', exact: true }), 'Whole number');
  await expect(form.getByRole('combobox', { name: 'Data', exact: true })).toHaveText('Between');
  await form.getByRole('textbox', { name: 'Minimum', exact: true }).fill('1');
  await form.getByRole('textbox', { name: 'Maximum', exact: true }).fill('10');
  await form.getByRole('tab', { name: 'Error Alert' }).click();
  await form.getByRole('textbox', { name: 'Alert Title', exact: true }).fill('Too big');
  await form.getByRole('textbox', { name: 'Alert Message' }).fill('From 1 to 10.');
  await form.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(form).toBeHidden();

  await page.keyboard.type('15\n');
  const alert = dialog(page, 'Too big');
  await expect(alert.getByRole('alert')).toHaveText('From 1 to 10.');
  await alert.getByRole('button', { name: 'Retry' }).click();
  // Back to the edit, with what was typed.
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('15');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A1')).toHaveText('1');
  await cell(page, 'A1').click();
  await page.keyboard.type('99\n');
  await alert.getByRole('button', { name: 'Cancel' }).click();
  await expect(cell(page, 'A1')).toHaveText('1');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('A1');
});

test('Data Validation: Warning asks to continue, Blocking rejects the value', async ({ page }) => {
  await newSpreadsheet(page);
  await openData(page);
  for (const [address, style] of [
    ['A1', 'Warning'],
    ['B1', 'Blocking'],
  ] as const) {
    await cell(page, address).click();
    await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
    const form = dialog(page, 'Data Validation');
    await selectIn(form.getByRole('combobox', { name: 'Allow', exact: true }), 'Text length');
    await selectIn(form.getByRole('combobox', { name: 'Data', exact: true }), 'Less than or equal');
    await form.getByRole('textbox', { name: 'Maximum', exact: true }).fill('3');
    await form.getByRole('tab', { name: 'Error Alert' }).click();
    await form.getByRole('radio', { name: style }).check();
    await form.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(form).toBeHidden();
  }
  await cell(page, 'A1').click();
  await page.keyboard.type('long\n');
  const alert = dialog(page, 'Data Validation');
  await expect(alert.getByText('Continue?')).toBeVisible();
  await alert.getByRole('button', { name: 'Yes' }).click();
  await expect(cell(page, 'A1')).toHaveText('long');
  await cell(page, 'B1').click();
  await page.keyboard.type('longer\n');
  await alert.getByRole('button', { name: 'Cancel' }).click();
  await expect(cell(page, 'B1')).toHaveText('');
});

test('Data Validation: a list with its in-cell dropdown, its input message, from a picked range', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [['North'], ['South'], ['West']]);
  await cell(page, 'C1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
  const form = dialog(page, 'Data Validation');
  await selectIn(form.getByRole('combobox', { name: 'Allow', exact: true }), 'List');
  await expect(form.getByRole('checkbox', { name: 'In-cell drop-down' })).toBeChecked();
  // The dialog steps aside while the Source is picked on the sheet.
  await form.getByRole('button', { name: 'Select a range for Source' }).click();
  await expect(form).toBeHidden();
  await cell(page, 'A1').click();
  await cell(page, 'A3').click({ modifiers: ['Shift'] });
  const picker = page.getByRole('dialog', { name: 'Data Validation: Source' });
  await expect(picker.getByLabel('Picked range')).toHaveText('=$A$1:$A$3');
  await picker.getByRole('button', { name: 'Return to the dialog' }).click();
  await expect(form.getByRole('textbox', { name: 'Source' })).toHaveValue('=$A$1:$A$3');
  await form.getByRole('tab', { name: 'Input Message' }).click();
  await expect(form.getByRole('checkbox', { name: 'Show Message' })).toBeChecked();
  await form.getByRole('textbox', { name: 'Title', exact: true }).fill('Region');
  await form.getByRole('textbox', { name: 'Input message' }).fill('Pick one.');
  await form.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(form).toBeHidden();

  await cell(page, 'C1').click();
  const message = page.getByRole('note', { name: 'Input message' });
  await expect(message).toContainText('Region');
  await expect(message).toContainText('Pick one.');
  await page.getByRole('button', { name: 'Show choices' }).click();
  const choices = page.getByRole('listbox', { name: 'Choices for C1' });
  await expect(choices.getByRole('option')).toHaveText(['North', 'South', 'West']);
  await choices.getByRole('option', { name: 'South' }).click();
  await expect(cell(page, 'C1')).toHaveText('South');
  // Alt+↓ opens it too; Enter chooses.
  await page.keyboard.press('Alt+ArrowDown');
  await expect(choices).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'C1')).toHaveText('West');
  // A value not in the list is refused.
  await page.keyboard.type('East\n');
  await expect(dialog(page, 'Data Validation').getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cell(page, 'C1')).toHaveText('West');

  // Reopened, the dialog shows the rule; Clear All and Apply remove it.
  await cell(page, 'C1').click();
  await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
  await expect(form.getByRole('combobox', { name: 'Allow', exact: true })).toHaveText('List');
  await form.getByRole('button', { name: 'Clear All' }).click();
  await expect(form.getByRole('combobox', { name: 'Allow', exact: true })).toHaveText('Any value');
  await form.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Show choices' })).toBeHidden();
});

test('a copied cell takes its validation to where it is pasted', async ({ page }) => {
  await newSpreadsheet(page);
  await openData(page);
  await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
  const form = dialog(page, 'Data Validation');
  await selectIn(form.getByRole('combobox', { name: 'Allow', exact: true }), 'List');
  await form.getByRole('textbox', { name: 'Source' }).fill('Yes,No');
  await form.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(form).toBeHidden();
  await page.keyboard.press('ControlOrMeta+KeyC');
  await cell(page, 'B2').click();
  await page.keyboard.press('ControlOrMeta+KeyV');
  await page.getByRole('button', { name: 'Show choices' }).click();
  await expect(
    page.getByRole('listbox', { name: 'Choices for B2' }).getByRole('option'),
  ).toHaveText(['Yes', 'No']);
});

test('Split Text to Columns: delimited, consecutive as one, a skipped column', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [['a,,b,c'], ['d,,e,f']]);
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });
  await openData(page);
  await page.getByRole('button', { name: 'Split Text to Columns', exact: true }).click();
  const split = page.getByRole('complementary', { name: 'Split Text to Columns' });
  await split.getByText('Advanced options').click();
  await expect(split.getByRole('radio', { name: 'Delimited' })).toBeChecked();
  await expect(split.getByRole('button', { name: 'Comma' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await split.getByRole('checkbox', { name: 'Treat consecutive delimiters as one' }).check();
  const preview = split.getByRole('region', { name: 'Preview' });
  await expect(preview.getByRole('row')).toHaveCount(3);
  await preview.getByRole('cell', { name: 'b', exact: true }).click();
  await split.getByRole('radio', { name: 'Do not import column (skip)' }).check();
  await split.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(split).toBeHidden();
  await expect(cell(page, 'A1')).toHaveText('a');
  await expect(cell(page, 'B1')).toHaveText('c');
  await expect(cell(page, 'B2')).toHaveText('f');
  await expect(cell(page, 'C1')).toHaveText('');
});

test('Split Text to Columns: fixed width, to a destination, asking before replacing', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [['abcdef', 'kept']]);
  await cell(page, 'A1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Split Text to Columns', exact: true }).click();
  const split = page.getByRole('complementary', { name: 'Split Text to Columns' });
  await split.getByText('Advanced options').click();
  await split.getByRole('radio', { name: 'Fixed width' }).check();
  await split.getByRole('textbox', { name: /Column breaks/ }).fill('2, 4');
  await expect(split.getByRole('region', { name: 'Preview' })).toContainText('cd');
  await split.getByRole('button', { name: 'Apply', exact: true }).click();
  await dialog(page, 'Split Text to Columns')
    .getByText("There's already data here. Do you want to replace it?")
    .waitFor();
  await dialog(page, 'Split Text to Columns')
    .getByRole('button', { name: 'OK', exact: true })
    .click();
  await expect(cell(page, 'A1')).toHaveText('ab');
  await expect(cell(page, 'B1')).toHaveText('cd');
  await expect(cell(page, 'C1')).toHaveText('ef');

  await cell(page, 'A1').click();
  await page.keyboard.type('xy\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Split Text to Columns', exact: true }).click();
  await split.getByText('Advanced options').click();
  await split.getByRole('radio', { name: 'Fixed width' }).check();
  await split.getByRole('textbox', { name: /Column breaks/ }).fill('1');
  await split.getByRole('textbox', { name: 'Destination' }).fill('A5');
  await split.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(cell(page, 'A5')).toHaveText('x');
  await expect(cell(page, 'B5')).toHaveText('y');
  await expect(cell(page, 'A1')).toHaveText('xy');
});

test('Flash Fill fills a column from an example, by its button and Ctrl+E', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [['Ada Lovelace', 'Ada'], ['Alan Turing'], ['Grace Hopper']]);
  await cell(page, 'B2').click();
  await openData(page);
  await page.getByRole('button', { name: 'Flash Fill', exact: true }).click();
  await expect(cell(page, 'B2')).toHaveText('Alan');
  await expect(cell(page, 'B3')).toHaveText('Grace');
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cell(page, 'B2')).toHaveText('');
  await cell(page, 'B2').click();
  await page.keyboard.press('ControlOrMeta+KeyE');
  await expect(cell(page, 'B3')).toHaveText('Grace');
  // With no example, Excel says it found no pattern.
  await cell(page, 'D1').click();
  await page.keyboard.press('ControlOrMeta+KeyE');
  await expect(dialog(page, 'Flash Fill')).toContainText("didn't see a pattern");
});

test('Remove Duplicates removes them and says how many', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Name', 'City'],
    ['a', 'x'],
    ['a', 'y'],
    ['a', 'x'],
    ['b', 'x'],
  ]);
  await cell(page, 'A1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Remove Duplicates', exact: true }).click();
  const remove = dialog(page, 'Remove Duplicates');
  await remove.getByRole('checkbox', { name: 'My data has headers' }).check();
  const all = remove.getByRole('checkbox', { name: 'Select all columns' });
  await all.uncheck();
  await expect(remove.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await all.check();
  await expect(remove.getByRole('checkbox', { name: 'City' })).toBeChecked();
  await remove.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(dialog(page, 'Remove Duplicates').getByRole('status')).toHaveText(
    '1 duplicate values found and removed; 3 unique values remain.',
  );
  await dialog(page, 'Remove Duplicates').getByRole('button', { name: 'OK' }).click();
  expect(await column(page, 'B', 5)).toEqual(['City', 'x', 'y', 'x', '']);
  expect(await column(page, 'A', 5)).toEqual(['Name', 'a', 'a', 'b', '']);
});

test('Group draws Excel’s outline: − hides the group, + shows it, the levels', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('rowheader', { name: '2', exact: true }).click();
  await page.getByRole('rowheader', { name: '4', exact: true }).click({ modifiers: ['Shift'] });
  await openData(page);
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await menu(page, 'Group').getByRole('menuitem', { name: 'Group Rows', exact: true }).click();
  const outline = page.getByRole('group', { name: 'Outline of rows' });
  await outline.getByRole('button', { name: 'Hide Detail rows 2 to 4' }).click();
  await expect(cell(page, 'A3')).toBeHidden();
  await expect(cell(page, 'A5')).toBeVisible();
  await outline.getByRole('button', { name: 'Show Detail rows 2 to 4' }).click();
  await expect(cell(page, 'A3')).toBeVisible();
  // Grouping the rows next to it joins the group, as Excel's.
  await page.getByRole('rowheader', { name: '5', exact: true }).click();
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await menu(page, 'Group').getByRole('menuitem', { name: 'Group Rows', exact: true }).click();
  await expect(outline.getByRole('button', { name: 'Hide Detail rows 2 to 5' })).toBeVisible();
  await outline.getByRole('button', { name: 'Row level 1' }).click();
  await expect(cell(page, 'A4')).toBeHidden();
  await outline.getByRole('button', { name: 'Row level 2' }).click();
  await expect(cell(page, 'A4')).toBeVisible();
  // Ungrouping the middle splits it.
  await page.getByRole('rowheader', { name: '3', exact: true }).click();
  await page.getByRole('button', { name: 'Ungroup', exact: true }).click();
  await menu(page, 'Ungroup').getByRole('menuitem', { name: 'Ungroup Rows', exact: true }).click();
  await expect(outline.getByRole('button', { name: 'Hide Detail rows 2' })).toBeVisible();
  await expect(outline.getByRole('button', { name: 'Hide Detail rows 4 to 5' })).toBeVisible();
  // Clear Outline removes it all.
  await page.getByRole('button', { name: 'Ungroup', exact: true }).click();
  await menu(page, 'Ungroup').getByRole('menuitem', { name: 'Clear Outline' }).click();
  await expect(outline).toBeHidden();
});

test('Group Columns and Auto Outline work on cells', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [['1'], ['2'], ['3'], ['=SUM(A1:A3)']]);
  await cell(page, 'B1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await menu(page, 'Group').getByRole('menuitem', { name: 'Group Columns', exact: true }).click();
  const columns = page.getByRole('group', { name: 'Outline of columns' });
  await expect(columns.getByRole('button', { name: 'Hide Detail columns B' })).toBeVisible();
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await menu(page, 'Group').getByRole('menuitem', { name: 'Auto Outline' }).click();
  await expect(
    page
      .getByRole('group', { name: 'Outline of rows' })
      .getByRole('button', { name: 'Hide Detail rows 1 to 3' }),
  ).toBeVisible();
});

test('the dialogs’ dropdowns are Excel’s, and work from the keyboard', async ({ page }) => {
  await newSpreadsheet(page);
  await openData(page);
  await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
  const form = dialog(page, 'Data Validation');
  const allow = form.getByRole('combobox', { name: 'Allow', exact: true });
  await expect(allow).toBeFocused();
  await expect(allow).toHaveText('Any value');
  await expect(allow).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.press('ArrowDown');
  const list = page.getByRole('listbox', { name: 'Allow' });
  await expect(list).toBeVisible();
  await expect(list.getByRole('option')).toHaveText([
    'Any value',
    'Whole number',
    'Decimal',
    'List',
    'Date',
    'Time',
    'Text length',
    'Custom',
  ]);
  await expect(list.getByRole('option', { name: 'Any value' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(allow).toHaveAttribute(
    'aria-activedescendant',
    (await list.getByRole('option', { name: 'Decimal' }).getAttribute('id')) ?? '',
  );
  await page.screenshot({ path: test.info().outputPath('dropdown.png') });
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(allow).toHaveText('Decimal');
  await expect(allow).toBeFocused();

  // Escape closes the list, not the dialog.
  await page.keyboard.press('Space');
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(form).toBeVisible();

  // A letter goes to the option starting with it.
  await page.keyboard.press('l');
  await expect(allow).toHaveText('List');
  await expect(form.getByRole('textbox', { name: 'Source' })).toBeVisible();
});

test('[SHEETS-DATA-UI-002] validation accepts a picked bound and uses the default alert', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [['5']]);
  await cell(page, 'B1').click();
  await openData(page);
  await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
  const form = dialog(page, 'Data Validation');
  await selectIn(form.getByRole('combobox', { name: 'Allow' }), 'Whole number');
  await form.getByRole('button', { name: 'Select a range for Minimum' }).click();
  await cell(page, 'A1').click();
  await dialog(page, 'Data Validation: Minimum')
    .getByRole('button', { name: 'Return to the dialog' })
    .click();
  await expect(form.getByRole('textbox', { name: 'Minimum' })).toHaveValue('=$A$1');
  await form.getByRole('textbox', { name: 'Maximum' }).fill('10');
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/data-validation.png', animations: 'disabled' });
  await form.getByRole('button', { name: 'Apply' }).click();
  await cell(page, 'B1').click();
  await page.keyboard.type('3\n');
  await expect(dialog(page, 'Data Validation').getByRole('alert')).toHaveText(
    'This cell must contain a whole number between $A$1 and 10.',
  );
});

test('[SHEETS-DATA-UI-003] Split Text to Columns detects comma-separated data', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [['red,green,blue'], ['white,pink,black']]);
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });
  await openData(page);
  await page.getByRole('button', { name: 'Split Text to Columns' }).click();
  const split = page.getByRole('complementary', { name: 'Split Text to Columns' });
  await expect(split.getByRole('button', { name: 'Comma', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(split.getByRole('button', { name: 'Tab', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await split.getByRole('button', { name: 'Apply' }).click();
  await expect(cell(page, 'C2')).toHaveText('black');
});

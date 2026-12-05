import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Home, as Excel for the web's (spec/reference/excel, 30–44, 50): its boxes, dropdowns and
// galleries do what Excel's do.

import { expect, type Page, test } from '@playwright/test';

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

test('Undo’s menu has Undo and Redo', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('one\n');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('');
  await page.getByRole('button', { name: 'Undo options' }).click();
  await menu(page, 'Undo').getByRole('menuitem', { name: 'Redo' }).click();
  await expect(cell(page, 'A1')).toHaveText('one');
});

test('the Font and Font Size boxes take a choice or what is typed', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('text\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Font list' }).click();
  const fonts = menu(page, 'Font');
  await expect(fonts.getByRole('menuitemradio', { name: 'Calibri', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await fonts.getByRole('button', { name: 'Office Fonts' }).click();
  await fonts.getByRole('menuitemradio', { name: 'Georgia' }).click();
  await expect(page.getByRole('combobox', { name: 'Font', exact: true })).toHaveValue('Georgia');

  const size = page.getByRole('combobox', { name: 'Font Size' });
  await size.click();
  await size.fill('18');
  await size.press('Enter');
  await expect(size).toHaveValue('18');
  await page.getByRole('button', { name: 'More Font Options' }).click();
  await menu(page, 'More Font Options').getByRole('menuitem', { name: 'Grow Font' }).click();
  await expect(size).toHaveValue('20');
});

test('Borders applies a preset, and its main part the last one chosen', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Borders options' }).click();
  await menu(page, 'Borders').getByRole('menuitem', { name: 'Thick Box Border' }).click();
  await expect(page.getByRole('button', { name: 'Borders', exact: true })).toHaveAttribute(
    'data-tip',
    'Thick Box Border',
  );
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
});

test('Fill Color picks from Excel’s colours, and No Fill clears', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Fill Color options' }).click();
  const colors = page.getByRole('dialog', { name: 'Fill Color' });
  await expect(colors.getByText('Theme Colors')).toBeVisible();
  await colors.getByRole('menuitemradio', { name: 'Green', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(0, 176, 80)');
  await page.getByRole('button', { name: 'Fill Color options' }).click();
  await colors.getByRole('menuitem', { name: 'No Fill' }).click();
  await expect(cell(page, 'A1')).not.toHaveCSS('background-color', 'rgb(0, 176, 80)');
});

test('the Alignment menu aligns, indents and rotates', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('text\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Alignment', exact: true }).click();
  await menu(page, 'Alignment').getByRole('menuitemradio', { name: 'Center' }).click();
  await page.getByRole('button', { name: 'Alignment', exact: true }).click();
  await expect(
    menu(page, 'Alignment').getByRole('menuitemradio', { name: 'Center' }),
  ).toHaveAttribute('aria-checked', 'true');
  await menu(page, 'Alignment').getByRole('menuitem', { name: 'Increase Indent' }).click();
  await page.getByRole('button', { name: 'Alignment', exact: true }).click();
  await expect(
    menu(page, 'Alignment').getByRole('menuitem', { name: 'Decrease Indent' }),
  ).not.toHaveAttribute('aria-disabled', 'true');
  await menu(page, 'Alignment').getByRole('menuitem', { name: 'Rotate Up (90 deg)' }).click();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
});

test('the Number Format box and Accounting set the cells’ formats', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('0.5\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Number Format list' }).click();
  await menu(page, 'Number Format').getByRole('menuitemradio', { name: 'Percentage' }).click();
  await expect(cell(page, 'A1')).toHaveText(/50(\.00)?%/);
  await expect(page.getByRole('combobox', { name: 'Number Format' })).toHaveValue('Percentage');

  await page.getByRole('button', { name: 'Accounting Number Format options' }).click();
  await page.getByRole('menuitem', { name: '£ English (United Kingdom)' }).click();
  await expect(cell(page, 'A1')).toContainText('£');
  await page.getByRole('button', { name: 'Increase Decimal' }).click();
  await expect(cell(page, 'A1')).toContainText('0.500');
});

test('Conditional Formatting highlights cells greater than a value', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('3\n9\n');
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Conditional Formatting' }).click();
  await menu(page, 'Conditional Formatting')
    .getByRole('menuitem', { name: 'Highlight Cell Rules' })
    .click();
  await menu(page, 'Highlight Cell Rules')
    .getByRole('menuitem', { name: 'Greater Than...' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Greater Than' });
  await dialog.getByRole('textbox', { name: 'Value' }).fill('5');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await cell(page, 'C5').click();
  await expect(cell(page, 'A2')).toHaveCSS('background-color', 'rgb(255, 199, 206)');
  await expect(cell(page, 'A1')).not.toHaveCSS('background-color', 'rgb(255, 199, 206)');

  await page.getByRole('button', { name: 'Conditional Formatting' }).click();
  await menu(page, 'Conditional Formatting')
    .getByRole('menuitem', { name: 'Manage Rules' })
    .click();
  const pane = page.getByRole('complementary', { name: 'Conditional Formatting' });
  await expect(pane.getByRole('listitem')).toHaveText([/^Cell Value greater than 5/]);
  await pane.getByRole('button', { name: 'Delete Rule' }).click();
  await expect(cell(page, 'A2')).not.toHaveCSS('background-color', 'rgb(255, 199, 206)');
  await pane.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toBeHidden();
});

test('Cell Styles applies a style drawn in its tile', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Cell Styles' }).click();
  await page.getByRole('menuitem', { name: 'Good', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(198, 239, 206)');
});

test('Format As Table makes a table of the data', async ({ page }) => {
  await newSpreadsheet(page);
  for (const [label, value] of [
    ['Name', 'Score'],
    ['Ada', '3'],
  ] as const) {
    await page.keyboard.type(label);
    await page.keyboard.press('Tab');
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
  }
  await expect(cell(page, 'B2')).toHaveText('3');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Format As Table' }).click();
  await page.getByRole('menuitem', { name: 'Medium 2', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Format As Table' });
  await expect(create).toContainText('The data for your table is in the following range: A1:B2');
  await expect(create.getByRole('checkbox', { name: 'My table has headers' })).toBeChecked();
  await expect(page.getByRole('tab', { name: 'Table Design', exact: true })).toHaveCount(0);
  await create.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('tab', { name: 'Table Design', exact: true })).toBeVisible();
});

test('Insert and Delete add and remove rows and sheets', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('top\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Insert options' }).click();
  await menu(page, 'Insert').getByRole('menuitem', { name: 'Insert Rows Above' }).click();
  await expect(cell(page, 'A2')).toHaveText('top');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await menu(page, 'Delete').getByRole('menuitem', { name: 'Delete Sheet Rows' }).click();
  await expect(cell(page, 'A1')).toHaveText('top');
  await page.getByRole('button', { name: 'Insert options' }).click();
  await menu(page, 'Insert').getByRole('menuitem', { name: 'Insert Sheet' }).click();
  await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
});

test('Format sets row height and column width, and renames the sheet', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Format', exact: true }).click();
  await menu(page, 'Format').getByRole('menuitem', { name: 'Row Height...' }).click();
  const height = page.getByRole('dialog', { name: 'Row Height' });
  await expect(height.getByRole('textbox', { name: 'Value' })).toHaveValue('15');
  await height.getByRole('radio', { name: 'Pixels' }).check();
  await expect(height.getByRole('textbox', { name: 'Value' })).toHaveValue('20');
  await height.getByRole('textbox', { name: 'Value' }).fill('40');
  await height.getByRole('button', { name: 'OK' }).click();
  expect((await cell(page, 'A1').boundingBox())?.height).toBe(40);

  await page.getByRole('button', { name: 'Format', exact: true }).click();
  await menu(page, 'Format').getByRole('menuitem', { name: 'Column Width...' }).click();
  const width = page.getByRole('dialog', { name: 'Column Width' });
  await expect(width.getByRole('textbox', { name: 'Value' })).toHaveValue('8.43');
  await width.getByRole('textbox', { name: 'Value' }).fill('16.43');
  await width.getByRole('button', { name: 'OK' }).click();
  expect((await cell(page, 'A1').boundingBox())?.width).toBe(120);

  await page.getByRole('button', { name: 'Format', exact: true }).click();
  await menu(page, 'Format').getByRole('menuitem', { name: 'Rename Sheet...' }).click();
  await page.getByRole('textbox', { name: 'Sheet name' }).fill('Budget');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Budget' })).toBeVisible();
});

test('Format Cells opens directly to Number with tabs for other formatting options', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.type('1234.5\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Format', exact: true }).click();
  await menu(page, 'Format').getByRole('menuitem', { name: 'Format Cells' }).click();
  const pane = page.getByRole('complementary', { name: 'All formatting options' });
  const tabs = pane.getByRole('tablist', { name: 'Formatting options' });
  await expect(tabs.getByRole('tab')).toHaveText([
    'Number',
    'Alignment',
    'Font',
    'Border',
    'Protection',
  ]);
  await expect(tabs.getByRole('tab', { name: 'Number' })).toHaveAttribute('aria-selected', 'true');
  await pane.getByRole('combobox', { name: 'Choose Category' }).click();
  await page.getByRole('option', { name: 'Custom', exact: true }).click();
  await pane.getByRole('textbox', { name: 'Custom number format' }).fill('0.0');
  await pane.getByRole('button', { name: 'Apply' }).click();
  await expect(cell(page, 'A1')).toHaveText('1234.5');
  await tabs.getByRole('tab', { name: 'Number' }).focus();
  await page.keyboard.press('ArrowRight');
  const alignment = tabs.getByRole('tab', { name: 'Alignment' });
  await expect(alignment).toBeFocused();
  await expect(alignment).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab', { name: 'Font' }).click();
  const strike = pane.getByRole('button', { name: 'Strikethrough' });
  await strike.click();
  await expect(strike).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, 'A1').locator('span').first()).toHaveCSS(
    'text-decoration-line',
    /line-through/,
  );
  await pane.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(pane).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
});

test('AutoSum sums the numbers above', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('1\n2\n');
  await page.getByRole('button', { name: 'AutoSum', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('=SUM(A1:A2)');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A3')).toHaveText('3');
  await cell(page, 'B3').click();
  await page.getByRole('button', { name: 'AutoSum options' }).click();
  const sum = menu(page, 'AutoSum');
  await expect(sum.getByRole('menuitem', { name: 'Average' })).toHaveText('Average');
  await sum.getByRole('menuitem', { name: 'Max' }).click();
  await page.keyboard.press('Enter');
  // The number left of it: A3.
  await expect(cell(page, 'B3')).toHaveText('3');
});

test('Find & Select goes to a cell', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Find & Select' }).click();
  const choices = menu(page, 'Find & Select');
  await expect(choices.getByText('Find & Select', { exact: true })).toBeVisible();
  await choices.getByRole('menuitem', { name: 'Go to' }).click();
  const dialog = page.getByRole('dialog', { name: 'Go To' });
  await dialog.getByRole('textbox', { name: 'Range:' }).fill('C5');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('C5');
});

test('Sort & Filter sorts and makes a filter', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('b\na\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Sort & Filter' }).click();
  const sort = menu(page, 'Sort & Filter');
  await expect(sort.getByText('Sort & Filter', { exact: true })).toBeVisible();
  await sort.getByRole('menuitem', { name: 'Sort Ascending' }).click();
  await expect(cell(page, 'A1')).toHaveText('a');
  await page.getByRole('button', { name: 'Sort & Filter' }).click();
  await menu(page, 'Sort & Filter').getByRole('menuitemradio', { name: 'Create Filter' }).click();
  await expect(page.getByRole('button', { name: 'Filter column A' })).toBeVisible();
});

test('Clear, in the overflow, clears what it says', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('kept\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Clear', exact: true }).click();
  await menu(page, 'Clear').getByRole('menuitem', { name: 'Clear Formats' }).click();
  await expect(cell(page, 'A1')).toHaveText('kept');
  await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('a tooltip gives a control’s name and shortcut', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Bold', exact: true }).hover();
  await expect(page.locator('.x-tooltip')).toHaveText(/^Bold \((⌘|Ctrl)\+B\)$/);
});

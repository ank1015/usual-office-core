import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Page, test } from '@playwright/test';

import { convertToTable, selectIn } from './ribbon.ts';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function formulaBar(page: Page) {
  return page.getByRole('textbox', { name: 'Cell input' });
}

function tool(page: Page, name: string) {
  return page
    .getByRole('toolbar', { name: 'Formatting' })
    .getByRole('button', { name, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

async function resizeColumn(page: Page, name: string, width: number) {
  const header = page.getByRole('columnheader', { name, exact: true });
  const box = await header.boundingBox();
  if (box === null) throw new Error('Column is not visible');
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + width - 2, box.y + box.height / 2);
  await page.mouse.up();
}

/** Types each input into the column's cells, from A1 down. */
async function typeDown(page: Page, inputs: string[]) {
  for (const input of inputs) await page.keyboard.type(`${input}\n`);
}

/** Opens the Number Format box's list. */
async function numberFormats(page: Page) {
  await tool(page, 'Number Format list').click();
  const menu = page.getByRole('menu', { name: 'Number Format' });
  await expect(menu).toBeVisible();
  return menu;
}

/** Opens Format Cells on its Number page, as More Number Formats... does. */
async function moreNumberFormats(page: Page) {
  await (
    await numberFormats(page)
  )
    .getByRole('menuitem', { name: 'More Number Formats...' })
    .click();
  return page.getByRole('complementary', { name: 'All formatting options' });
}

test('typed numbers, dates and times are read as Sheets reads them', async ({ page }) => {
  await newSpreadsheet(page);
  await typeDown(page, [
    '$1,234.50',
    '12%',
    '1,234',
    '1/2/2027',
    'Jan 2, 2027',
    '3:59 PM',
    '1/2/2027 3:59 PM',
    '2027-01-02',
    '15:59:00',
    'plain words',
  ]);
  const shown: [string, string, string][] = [
    ['A1', '$1,234.50', '1234.5'],
    ['A2', '12%', '12%'],
    ['A3', '1,234', '1234'],
    ['A4', '1/2/2027', '1/2/2027'],
    ['A5', 'Jan 2, 2027', '1/2/2027'],
    ['A6', '3:59 PM', '3:59:00 PM'],
    ['A7', '1/2/2027 15:59:00', '1/2/2027 3:59:00 PM'],
    ['A8', '2027-01-02', '1/2/2027'],
    ['A9', '15:59:00', '3:59:00 PM'],
    ['A10', 'plain words', 'plain words'],
  ];
  for (const [address, display, input] of shown) {
    await expect(cell(page, address)).toHaveText(display);
    await cell(page, address).click();
    await expect(formulaBar(page)).toHaveValue(input);
  }
  // Numbers sit on the right, text on the left.
  await expect(cell(page, 'A1').locator('span')).toHaveCSS('text-align', 'right');
  await expect(cell(page, 'A10').locator('span')).toHaveCSS('text-align', 'left');

  // Typed again over a currency cell, a plain number keeps the format.
  await cell(page, 'A1').click();
  await page.keyboard.type('7\n');
  await expect(cell(page, 'A1')).toHaveText('$7.00');

  await saved(page);
  await page.reload();
  await expect(cell(page, 'A1')).toHaveText('$7.00');
  await expect(cell(page, 'A7')).toHaveText('1/2/2027 15:59:00');
});

test('currency, percent and decimal places from Home, each undone', async ({ page }) => {
  await newSpreadsheet(page);
  await resizeColumn(page, 'A', 144);
  await typeDown(page, ['1234.5']);
  await cell(page, 'A1').click();
  const a1 = cell(page, 'A1');
  await expect(a1).toHaveText('1234.5');

  await (await numberFormats(page)).getByRole('menuitemradio', { name: 'Currency' }).click();
  await expect(a1).toHaveText('$1,234.50');
  await tool(page, 'Increase Decimal').click();
  await expect(a1).toHaveText('$1,234.500');
  await tool(page, 'Decrease Decimal').click();
  await tool(page, 'Decrease Decimal').click();
  await expect(a1).toHaveText('$1,234.5');
  await (await numberFormats(page)).getByRole('menuitemradio', { name: 'Percentage' }).click();
  await expect(a1).toHaveText('123450.00%');
  await expect(formulaBar(page)).toHaveValue('123450%');

  await tool(page, 'Undo').click();
  await expect(a1).toHaveText('$1,234.5');
  await tool(page, 'Undo').click();
  await tool(page, 'Undo').click();
  await expect(a1).toHaveText('$1,234.500');
  await tool(page, 'Undo').click();
  await expect(a1).toHaveText('$1,234.50');
  await tool(page, 'Undo').click();
  await expect(a1).toHaveText('1234.5');
  await tool(page, 'Undo options').click();
  await page.getByRole('menu', { name: 'Undo' }).getByRole('menuitem', { name: 'Redo' }).click();
  await expect(a1).toHaveText('$1,234.50');
});

test('decimal places on an automatic number turn it into a number format', async ({ page }) => {
  await newSpreadsheet(page);
  await resizeColumn(page, 'A', 110);
  await typeDown(page, ['5', '1234.5678']);
  await cell(page, 'A1').click();
  await tool(page, 'Increase Decimal').click();
  await expect(cell(page, 'A1')).toHaveText('5.0');
  await cell(page, 'A2').click();
  await tool(page, 'Decrease Decimal').click();
  await expect(cell(page, 'A2')).toHaveText('1234.568');
  // The whole selection takes the active cell's new format.
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });
  await tool(page, 'Increase Decimal').click();
  await expect(cell(page, 'A1')).toHaveText('5.00');
  await expect(cell(page, 'A2')).toHaveText('1234.57');
});

test('SHEETS-RIBBON-007: the Number Format list shows the web format commands in order', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await resizeColumn(page, 'A', 144);
  await typeDown(page, ['46389']);
  await cell(page, 'A1').click();
  await expect(tool(page, 'Number Format list')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Number Format' })).toHaveValue('General');
  const menu = await numberFormats(page);
  await expect(menu.getByRole('menuitemradio')).toHaveText([
    'General',
    'Number',
    'Currency',
    'Accounting',
    'Short Date',
    'Long Date',
    'Time',
    'Comma',
    'Percentage',
    'Fraction',
    'Scientific',
    'Text',
  ]);
  await expect(menu.getByRole('menuitemradio', { name: 'General' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(menu.getByRole('menuitem', { name: 'More Number Formats...' })).toBeVisible();
  for (const name of ['General', 'Long Date', 'Percentage', 'More Number Formats...']) {
    const label = menu.getByText(name, { exact: true });
    await expect(label).toBeVisible();
    expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }

  await menu.getByRole('menuitemradio', { name: 'Short Date' }).click();
  await expect(menu).toBeHidden();
  await expect(cell(page, 'A1')).toHaveText('1/2/2027');
  await expect(formulaBar(page)).toHaveValue('1/2/2027');
  await expect(page.getByRole('combobox', { name: 'Number Format' })).toHaveValue('Short Date');

  const again = await numberFormats(page);
  await expect(again.getByRole('menuitemradio', { name: 'Short Date' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(again.getByRole('menuitemradio', { name: 'General' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await again.getByRole('menuitemradio', { name: 'General' }).click();
  await expect(cell(page, 'A1')).toHaveText('46389');

  // A format's name typed in the box applies it.
  const box = page.getByRole('combobox', { name: 'Number Format' });
  await box.click();
  await box.fill('percentage');
  await box.press('Enter');
  await expect(cell(page, 'A1')).toHaveText(/^4638900(\.00)?%$/);
});

test('plain text keeps what is typed as text', async ({ page }) => {
  await newSpreadsheet(page);
  const menu = await numberFormats(page);
  await menu.getByRole('menuitemradio', { name: 'Text' }).click();
  await page.keyboard.type('00123\n');
  await expect(cell(page, 'A1')).toHaveText('00123');
  await expect(cell(page, 'A1').locator('span')).toHaveCSS('text-align', 'left');
  await cell(page, 'A1').click();
  await expect(formulaBar(page)).toHaveValue('00123');
});

test('a custom number format, previewed then applied', async ({ page }) => {
  await newSpreadsheet(page);
  await resizeColumn(page, 'A', 144);
  await typeDown(page, ['-1234.5']);
  await cell(page, 'A1').click();
  await page.keyboard.press('Control+1');
  const pane = page.getByRole('complementary', { name: 'All formatting options' });
  await expect(pane).toBeVisible();
  await selectIn(pane.getByRole('combobox', { name: 'Choose Category' }), 'Custom');
  const pattern = pane.getByRole('textbox', { name: 'Custom number format' });
  const apply = pane.getByRole('button', { name: 'Apply' });
  const preview = pane.getByRole('status', { name: 'Sample' });

  await pattern.fill('"open');
  await expect(apply).toBeDisabled();
  await pane.getByRole('button', { name: 'Cancel' }).click();
  await expect(pattern).toHaveValue('General');
  await expect(cell(page, 'A1')).toHaveText('-1234.5');
  await pattern.fill('#,##0.0" kg";[Red](#,##0.0" kg")');
  await expect(preview).toHaveText('(1,234.5 kg)');
  await expect(preview).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(apply).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await apply.click();
  await expect(cell(page, 'A1')).toHaveText('(1,234.5 kg)');
  await expect(cell(page, 'A1').locator('span')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(page.getByRole('combobox', { name: 'Number Format' })).toHaveValue('Custom');
  // Escape closes the pane, and the keyboard is back on the cells.
  await pattern.press('Escape');
  await expect(pane).toBeHidden();
  await expect(formulaBar(page)).toBeFocused();

  // It opens with the cell's pattern.
  await moreNumberFormats(page);
  await expect(pattern).toHaveValue('#,##0.0" kg";[Red](#,##0.0" kg")');
  await pane.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toBeHidden();

  await tool(page, 'Undo').click();
  await expect(cell(page, 'A1')).toHaveText('-1234.5');
});

test('the number format shortcuts', async ({ page }) => {
  await newSpreadsheet(page);
  await resizeColumn(page, 'A', 110);
  await typeDown(page, ['1.5']);
  await cell(page, 'A1').click();
  const a1 = cell(page, 'A1');
  const shortcuts: [string, string][] = [
    ['1', '1.50'],
    ['2', '12:00:00 PM'],
    ['3', '12/31/1899'],
    ['4', '$1.50'],
    ['5', '150.00%'],
    ['6', '1.50E+00'],
  ];
  for (const [digit, shown] of shortcuts) {
    await page.keyboard.press(`ControlOrMeta+Shift+Digit${digit}`);
    await expect(a1).toHaveText(shown);
  }
});

test('formula results show in their cell’s format', async ({ page }) => {
  await newSpreadsheet(page);
  await resizeColumn(page, 'B', 110);
  await page.keyboard.type('$10');
  await page.keyboard.press('Tab');
  await page.keyboard.type('=A1*3\n');
  // With no format of its own, the result takes A1's currency, as in Sheets.
  await expect(cell(page, 'B1')).toHaveText('$30');
  await cell(page, 'B1').click();
  await (await numberFormats(page)).getByRole('menuitemradio', { name: 'Percentage' }).click();
  await expect(cell(page, 'B1')).toHaveText('3000.00%');
  await expect(formulaBar(page)).toHaveValue('=A1*3');
});

test('accounting puts the $ at the cell’s left and the amount at its right', async ({ page }) => {
  await newSpreadsheet(page);
  await typeDown(page, ['5']);
  await cell(page, 'A1').click();
  const menu = await numberFormats(page);
  await menu.getByRole('menuitemradio', { name: 'Accounting' }).click();
  const a1 = cell(page, 'A1');
  await expect(a1).toHaveText('$ 5.00');
  const box = await a1.boundingBox();
  const dollar = await a1.getByText('$', { exact: true }).boundingBox();
  const amount = await a1.getByText('5.00').boundingBox();
  if (!box || !dollar || !amount) throw new Error('Not shown');
  // The fill takes up the room between them, as wide as the cell is.
  expect(dollar.x - box.x).toBeLessThan(16);
  expect(box.x + box.width - (amount.x + amount.width)).toBeLessThan(16);
  expect(amount.x - (dollar.x + dollar.width)).toBeGreaterThan(10);
});

test('fractions show as fractions, and a whole number and a fraction typed is read as one', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeDown(page, ['1 1/4', '=A1*2']);
  await expect(cell(page, 'A1')).toHaveText('1 1/4');
  await expect(cell(page, 'A2')).toHaveText('2 1/2');
  await cell(page, 'A1').click();
  await expect(formulaBar(page)).toHaveValue('1.25');
  // A fixed denominator, by a custom format.
  const pane = await moreNumberFormats(page);
  await selectIn(pane.getByRole('combobox', { name: 'Choose Category' }), 'Custom');
  await pane.getByRole('textbox', { name: 'Custom number format' }).fill('# ?/8');
  await pane.getByRole('button', { name: 'Apply' }).click();
  await expect(cell(page, 'A1')).toHaveText('1 2/8');
});

test('a date typed without a year is in this year', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-06-15T12:00:00'));
  await newSpreadsheet(page);
  await typeDown(page, ['1/2', 'Jan 3', '4-Jan-2020', '3/4', '1-2']);
  await expect(cell(page, 'A1')).toHaveText('2-Jan');
  await expect(cell(page, 'A2')).toHaveText('Jan 3');
  await expect(cell(page, 'A3')).toHaveText('4-Jan-2020');
  await expect(cell(page, 'A4')).toHaveText('4-Mar');
  await expect(cell(page, 'A5')).toHaveText('2-Jan');
  await cell(page, 'A1').click();
  await expect(formulaBar(page)).toHaveValue('1/2/2026');
  await expect(page.getByRole('combobox', { name: 'Number Format', exact: true })).toHaveValue(
    'Custom',
  );
  await cell(page, 'A2').click();
  await expect(formulaBar(page)).toHaveValue('1/3/2026');
});

test('SHEETS-GRID-007: dates widen untouched columns and numeric overflow uses hashes or General', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const a1 = cell(page, 'A1');
  const original = 64;
  expect((await a1.boundingBox())?.width).toBe(original);
  await typeDown(page, ['12/25/2026']);
  await expect.poll(async () => (await a1.boundingBox())?.width ?? 0).toBeGreaterThan(original);
  await expect(a1).toHaveText('12/25/2026');
  await tool(page, 'Undo').click();
  await expect(a1).toHaveText('');
  await expect.poll(async () => (await a1.boundingBox())?.width).toBe(original);
  await a1.click();
  await typeDown(page, ['12/25/2026', '123456789012', '123456.78912']);
  await expect(cell(page, 'A2')).toHaveText(/^1(?:\.\d+)?E\+11$/);
  await expect(cell(page, 'A3')).toHaveText(/^123456(?:\.\d+)?$/);
  await resizeColumn(page, 'A', 47);
  await expect(a1).toHaveText(/^#+$/);
  await a1.click();
  await expect(formulaBar(page)).toHaveValue('12/25/2026');
  const narrow = (await a1.boundingBox())?.width;
  await typeDown(page, ['12/26/2026']);
  await expect(a1).toHaveText(/^#+$/);
  expect((await a1.boundingBox())?.width).toBe(narrow);
  const b1 = cell(page, 'B1');
  await b1.click();
  await typeDown(page, ['46389']);
  await b1.click();
  await (await numberFormats(page)).getByRole('menuitemradio', { name: 'Long Date' }).click();
  await expect(b1).toHaveText(/^#+$/);
  expect((await b1.boundingBox())?.width).toBe(64);
  const c1 = cell(page, 'C1');
  await c1.click();
  await typeDown(page, ['December 25, 2026']);
  await expect(c1).toHaveText('December 25, 2026');
  const automatic = (await c1.boundingBox())?.width;
  await saved(page);
  await page.reload();
  await expect(a1).toHaveText(/^#+$/);
  await expect(c1).toHaveText('December 25, 2026');
  expect((await c1.boundingBox())?.width).toBe(automatic);
});

test('SHEETS-RIBBON-007: Number options use the selected cell and save custom codes', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await resizeColumn(page, 'A', 220);
  await typeDown(page, ['-1234.5', '12/25/2026', '0.75']);
  await cell(page, 'A1').click();
  const pane = await moreNumberFormats(page);
  const category = pane.getByRole('combobox', { name: 'Choose Category' });
  await category.click();
  await expect(
    page.getByRole('listbox', { name: 'Choose Category' }).getByRole('option').locator('svg'),
  ).toHaveCount(12);
  await category.press('Escape');
  await selectIn(category, 'Number');
  const places = pane.getByRole('spinbutton', { name: 'Decimal places' });
  await places.fill('3');
  await places.press('Enter');
  await pane.getByRole('checkbox', { name: 'Use thousands separator' }).check();
  await pane.getByRole('listbox', { name: 'Negative numbers' }).selectOption('redparentheses');
  await expect(cell(page, 'A1')).toHaveText('(1,234.500)');
  await expect(cell(page, 'A1').locator('span')).toHaveCSS('color', 'rgb(255, 0, 0)');

  await selectIn(category, 'Currency');
  const symbol = pane.getByRole('combobox', { name: 'Symbol' });
  await selectIn(symbol, '€ Euro');
  await expect(symbol).toHaveText('€');
  await expect(cell(page, 'A1')).toHaveText('-€1,234.50');
  await selectIn(category, 'Accounting');
  await selectIn(pane.getByRole('combobox', { name: 'Symbol' }), '£ English (United Kingdom)');
  await expect(cell(page, 'A1')).toHaveText('£ (1,234.50)');
  await expect(pane.getByRole('listbox', { name: 'Negative numbers' })).toHaveCount(0);
  await selectIn(category, 'Number');

  await cell(page, 'A2').click();
  await expect(category).toHaveText('Date');
  await selectIn(pane.getByRole('combobox', { name: 'Locale (location)' }), 'French (France)');
  const types = pane.getByRole('listbox', { name: 'Type', exact: true });
  await expect(types.getByRole('option', { name: '*mercredi 14 mars 2012' })).toBeVisible();
  await types.selectOption({ label: '*mercredi 14 mars 2012' });
  await expect(cell(page, 'A2')).toHaveText('vendredi 25 décembre 2026');

  await cell(page, 'A3').click();
  await expect(category).toHaveText('General');
  await selectIn(category, 'Percentage');
  await expect(cell(page, 'A3')).toHaveText('75.00%');
  await selectIn(category, 'Scientific');
  await expect(cell(page, 'A3')).toHaveText('7.50E-01');
  await selectIn(category, 'Time');
  await types.selectOption({ label: '13:30' });
  await expect(cell(page, 'A3')).toHaveText('18:00');
  await selectIn(category, 'Special');
  await expect(cell(page, 'A3')).toHaveText('00001');
  await selectIn(category, 'Fraction');
  await types.selectOption({ label: 'As eighths (4/8)' });
  await expect(cell(page, 'A3')).toHaveText('6/8');
  await selectIn(category, 'Custom');
  const code = pane.getByRole('textbox', { name: 'Custom number format' });
  await code.fill('0.00" kg"');
  await pane.getByRole('button', { name: 'Apply' }).click();
  await expect(cell(page, 'A3')).toHaveText('0.75 kg');
  await expect(pane.getByRole('option', { name: '0.00" kg"', exact: true })).toBeAttached();
  await cell(page, 'A1').click();
  await expect(category).toHaveText('Number');
  await expect(code).toHaveCount(0);
  await cell(page, 'A3').click();
  await expect(code).toHaveValue('0.00" kg"');
  await pane.getByRole('button', { name: 'Delete' }).click();
  await expect(pane.getByRole('option', { name: '0.00" kg"', exact: true })).toHaveCount(0);
});

test('SHEETS-HOME-005: a General table column stays General when a row is typed', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeDown(page, ['ID', '11', '12']);
  await cell(page, 'A2').click();
  await convertToTable(page);
  await expect(page.getByRole('button', { name: 'Filter column A', exact: true })).toBeVisible();
  await cell(page, 'A4').click();
  await typeDown(page, ['13']);
  await expect(cell(page, 'A4')).toHaveText('13');
  await cell(page, 'A4').click();
  await expect(page.getByRole('tab', { name: 'Table Design', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Number Format' })).toHaveValue('General');
});

test('SHEETS-GRID-007: formula errors use ordinary cell colors and a green corner', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'A1').click();
  await typeDown(page, ['=1/0']);
  const error = cell(page, 'A1');
  await expect(error).toHaveText('#DIV/0!');
  await expect(error).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await error.evaluate((node) => getComputedStyle(node, '::before').borderTopColor)).toBe(
    'rgb(16, 124, 65)',
  );
  await error.click();
  await error.getByRole('button', { name: 'Error checking' }).click();
  await expect(error.getByRole('status')).toHaveText('#DIV/0!');
});

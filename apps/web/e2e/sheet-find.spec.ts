import { loadCoreNode } from '@usual-office/core/node';
import { Workbook } from '@usual-office/core/sheets';
import { expect, type Page, test } from '@playwright/test';

import { openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
import { selectIn } from './ribbon.ts';

loadCoreNode();

async function open(page: Page) {
  using book = Workbook.create();
  const sheet = book.sheets()[0]?.id ?? '';
  const other = 'other';
  book.apply([
    { type: 'addSheet', id: other, name: "Cost's Data" },
    { type: 'setCell', sheet, row: 0, col: 0, input: 'Smith' },
    { type: 'setCell', sheet, row: 0, col: 1, input: 'Smyth' },
    { type: 'setCell', sheet, row: 1, col: 0, input: 'Smith*' },
    { type: 'setCell', sheet, row: 2, col: 1, input: '=A1&"!"' },
    { type: 'setCell', sheet: other, row: 399, col: 2, input: '= "Smith"' },
    {
      type: 'setDefinedName',
      definition: {
        id: 'sales',
        name: 'Sales',
        sheet,
        refersTo: "='Cost''s Data'!$C$400:$D$401",
      },
    },
    {
      type: 'setDefinedName',
      definition: {
        id: 'local',
        name: 'LocalSales',
        sheet: other,
        scope: other,
        refersTo: '=C400',
      },
    },
    { type: 'setNote', sheet, row: 4, col: 0, text: 'Check Smith' },
    {
      type: 'addComment',
      sheet,
      row: 5,
      col: 0,
      id: 'comment',
      author: 'A',
      text: 'Check this',
      at: 0,
    },
    { type: 'replyComment', thread: 'comment', id: 'reply', author: 'B', text: 'Ask Smith', at: 1 },
  ]);
  await openSheetFixture(page, book.toJson());
}

const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const cell = (page: Page, name: string) => page.getByRole('gridcell', { name, exact: true });
const findDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Find and Replace', exact: true });
const findField = (page: Page) =>
  findDialog(page).getByRole('textbox', { name: 'Find', exact: true });

test('SHEETS-FIND-001 and 002: Find all lists workbook matches and navigates from a live dialog', async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+f');
  const dialog = findDialog(page);
  await expect(dialog.getByRole('tab', { name: 'Find', selected: true })).toBeVisible();
  const position = await dialog.boundingBox();
  await findField(page).fill('sm?th*');
  await dialog.getByRole('button', { name: 'Find all', exact: true }).click();
  await expect(dialog.getByText('Results found (4)', { exact: true })).toBeVisible();
  const table = dialog.getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveText([
    'Book',
    'Sheet',
    'Name',
    'Cell',
    'Value',
    'Formula',
  ]);
  await expect
    .poll(() => cell(page, 'A2').evaluate((el) => getComputedStyle(el, '::before').content))
    .toBe('""');
  await cell(page, 'A4').click();
  await expect(nameBox(page)).toHaveValue('A4');
  await page.keyboard.type('Smith again\n');
  await expect(dialog.getByText('Results found (5)', { exact: true })).toBeVisible();

  await dialog.getByText('Search options', { exact: true }).click();
  expect((await dialog.boundingBox())?.y).toBe(position?.y);
  await selectIn(dialog.getByRole('combobox', { name: 'Within' }), 'Workbook');
  await dialog.getByRole('button', { name: 'Find all', exact: true }).click();
  await expect(table.getByRole('columnheader')).toHaveText([
    'Book',
    'Sheet',
    'Name',
    'Cell',
    'Value',
    'Formula',
  ]);
  const other = table
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'C400', exact: true }) });
  await expect(other.getByRole('cell')).toHaveText([
    'Untitled workbook',
    "Cost's Data",
    'LocalSales, Sales',
    'C400',
    'Smith',
    '= "Smith"',
  ]);
  await other.getByRole('button', { name: 'C400', exact: true }).click();
  await expect(page.getByRole('tab', { name: "Cost's Data", selected: true })).toBeVisible();
  await expect(cell(page, 'C400')).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByText('Results found (6)', { exact: true })).toBeVisible();
});

test('SHEETS-FIND-002: Search can change order, direction and the content it looks in', async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+f');
  const dialog = findDialog(page);
  await findField(page).fill('sm?th');
  await findField(page).press('Enter');
  await expect(nameBox(page)).toHaveValue('B1');

  await dialog.getByText('Search options', { exact: true }).click();
  const order = dialog.getByRole('combobox', { name: 'Search by' });
  await order.click();
  const choices = page.getByRole('listbox', { name: 'Search by' });
  await expect(choices).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await choices.getByRole('option', { name: 'By Columns' }).click();
  await cell(page, 'A1').click();
  await dialog.getByRole('button', { name: 'Find next' }).click();
  await expect(nameBox(page)).toHaveValue('A2');
  await selectIn(dialog.getByRole('combobox', { name: 'Direction' }), 'Up');
  await dialog.getByRole('button', { name: 'Find next' }).click();
  await expect(nameBox(page)).toHaveValue('A1');

  const lookIn = dialog.getByRole('combobox', { name: 'Look in' });
  for (const [source, query, expected] of [
    ['Notes', 'smith', 'A5'],
    ['Comments', 'smith', 'A6'],
    ['Formulas', 'A1&', 'B3'],
    ['Values', 'sm?th~*', 'A2'],
  ] as const) {
    await selectIn(lookIn, source);
    await findField(page).fill(query);
    await dialog.getByRole('button', { name: 'Find all' }).click();
    await expect(dialog.getByRole('table').getByRole('button')).toHaveText([expected]);
  }
});

test('SHEETS-FIND-001 and 002: Replace uses formula text and reports its count inside the dialog', async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+Shift+h');
  const dialog = findDialog(page);
  await expect(dialog.getByRole('tab', { name: 'Replace', selected: true })).toBeVisible();
  await findField(page).fill('missing');
  await dialog.getByRole('button', { name: 'Find next' }).click();
  await expect(dialog.getByRole('status')).toHaveText(/couldn't find what you were looking for/);
  await findField(page).fill('A1&"!"');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('B1&"?"');
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Matches replaced (1)');
  await expect(cell(page, 'B3')).toHaveText('Smyth?');
  await findField(page).fill('sm?th');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('Jones');
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Matches replaced (3)');
  await expect(cell(page, 'A2')).toHaveText('Jones*');
  await dialog.getByRole('tab', { name: 'Find', exact: true }).click();
  await expect(findField(page)).toHaveValue('sm?th');
  await expect(dialog.getByRole('textbox', { name: 'Replace with' })).toBeHidden();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A1')).toHaveText('Smith');
  await expect(cell(page, 'B1')).toHaveText('Smyth');
  await expect(cell(page, 'A2')).toHaveText('Smith*');
  await expect(cell(page, 'B3')).toHaveText('Smyth?');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B3')).toHaveText('Smith!');
});

test('SHEETS-FIND-003: Go To validates, remembers references and follows names across sheets', async ({
  page,
}) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Go To', exact: true });
  const reference = dialog.getByRole('textbox', { name: 'Range:', exact: true });
  const go = async (text: string) => {
    await reference.fill(text);
    await reference.press('Enter');
  };

  await page.keyboard.press('ControlOrMeta+g');
  await go('foo');
  await expect(dialog.getByRole('alert', { name: "Reference isn't valid" })).toContainText(
    "Enter a format like 'A1'",
  );
  await expect(reference).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByRole('button', { name: 'Sales', exact: true }).click();
  await expect(reference).toHaveValue('Sales');
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.getByRole('tab', { name: "Cost's Data", selected: true })).toBeVisible();
  await expect(cell(page, 'D401')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ControlOrMeta+g');
  await go('sheet1!$C$4');
  await expect(page.getByRole('tab', { name: 'Sheet1', selected: true })).toBeVisible();
  await expect(nameBox(page)).toHaveValue('C4');
  await page.keyboard.press('ControlOrMeta+g');
  await expect(reference).toHaveValue('sheet1!$C$4');
  await expect(dialog.getByRole('button', { name: 'Sheet1!$C$4', exact: true })).toBeVisible();
  await go("'Cost''s Data'!LocalSales");
  await expect(cell(page, 'C400')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ControlOrMeta+g');
  await selectIn(dialog.getByRole('combobox', { name: 'Sheet:' }), 'Sheet1');
  await go('B5:C6');
  await expect(page.getByRole('tab', { name: 'Sheet1', selected: true })).toBeVisible();
  await expect(cell(page, 'C6')).toHaveAttribute('aria-selected', 'true');
});

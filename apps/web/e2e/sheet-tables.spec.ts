import { newSheetWorkbook, openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Page, test } from '@playwright/test';
import { loadCoreNode } from '@usual-office/core/node';
import { type Op, Workbook } from '@usual-office/core/sheets';

import { convertToTable, toggleFilter } from './ribbon.ts';

test.use({ viewport: { width: 1512, height: 806 } });

const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const tableDesign = (page: Page) => page.getByRole('tab', { name: 'Table Design', exact: true });
const input = (page: Page) => page.getByRole('textbox', { name: 'Cell input' });
const filter = (page: Page, col: string) =>
  page.getByRole('button', { name: `Filter column ${col}`, exact: true });
const filterDialog = (page: Page, col: string) =>
  page.getByRole('dialog', { name: `Filter column ${col}`, exact: true });

const SALES = [
  ['Region', 'Units', 'Cost'],
  ['North', '2'],
  ['South', '11'],
  ['North', '6'],
];

async function openTable(
  page: Page,
  rows: string[][] = SALES,
  types: Pick<Extract<Op, { type: 'setTableColumn' }>, 'column' | 'columnType'>[] = [],
  numberFormat?: { kind: 'currency' },
  start = 0,
) {
  loadCoreNode();
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  const table = 'sales';
  const endRow = start + rows.length - 1;
  const endCol = start + (rows[0]?.length ?? 1) - 1;
  workbook.apply([
    ...rows.flatMap((line, row) =>
      line.map((entry, col): Op => ({
        type: 'setCell',
        sheet,
        row: row + start,
        col: col + start,
        input: entry,
      })),
    ),
    {
      type: 'addTable',
      sheet,
      id: table,
      range: { startRow: start, startCol: start, endRow, endCol },
      name: 'Table1',
      hasHeader: true,
    },
    ...types.map((column): Op => ({ type: 'setTableColumn', table, ...column })),
  ]);
  if (numberFormat)
    workbook.apply({
      type: 'setFormat',
      sheet,
      range: { startRow: start + 1, startCol: start + (types[0]?.column ?? 0), endRow, endCol },
      format: { numberFormat },
    });
  await openSheetFixture(page, workbook.toJson());
}

async function select(page: Page, address: string) {
  await cell(page, address).click({ position: { x: 3, y: 3 } });
}

async function type(page: Page, address: string, text: string) {
  await select(page, address);
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

async function namedSelection(page: Page, value: string) {
  const name = page.getByRole('textbox', { name: 'Name box' });
  await name.fill(value);
  await name.press('Enter');
}

async function reload(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

async function paste(page: Page, text: string) {
  await page.evaluate((content) => {
    const data = new DataTransfer();
    data.setData('text/plain', content);
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}

test('[TBL-01] Convert to Range follows references, clears the filter and undoes together', async ({
  page,
}) => {
  await openTable(page);
  await type(page, 'E2', '=SUM(Table1[Units])');
  await type(page, 'C2', '=[@Units]*2');
  await filter(page, 'A').click();
  await filterDialog(page, 'A').getByRole('checkbox', { name: 'South', exact: true }).uncheck();
  await filterDialog(page, 'A').getByRole('button', { name: 'Apply' }).click();
  await expect(cell(page, 'B3')).toHaveCount(0);
  await select(page, 'C2');
  await tableDesign(page).click();
  await page.getByRole('button', { name: 'Convert to Range', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Convert to Range' });
  await expect(dialog.getByText('Convert the table to a normal range?')).toBeVisible();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(filter(page, 'A')).toHaveCount(0);
  await expect(cell(page, 'B3')).toHaveText('11');
  await expect(cell(page, 'E2')).toHaveText('19');
  await select(page, 'E2');
  await expect(input(page)).toHaveValue('=SUM($B$2:$B$4)');
  await select(page, 'C2');
  await expect(input(page)).toHaveValue('=B2*2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(input(page)).toHaveValue('=[@Units]*2');
  await expect(filter(page, 'A')).toBeVisible();
});

test('[TBL-02, TBL-05, TBL-06] typed adjacent entries expand with their own undo option', async ({
  page,
}) => {
  await openTable(page);
  await type(page, 'A5', 'East');
  const options = page.getByRole('button', { name: 'AutoCorrect Options' });
  await expect(options).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('table-autoexpansion.png'),
  });
  await options.click();
  await page.getByRole('menuitem', { name: 'Undo Table AutoExpansion' }).click();
  await expect(cell(page, 'A5')).toHaveText('East');
  await select(page, 'A5');
  await expect(tableDesign(page)).toHaveCount(0);
  await page.keyboard.press('Delete');
  await paste(page, 'East');
  await expect(cell(page, 'A5')).toHaveText('East');
  await expect(tableDesign(page)).toHaveCount(0);
  await type(page, 'D1', 'Units');
  await expect(cell(page, 'D1')).toHaveText('Units2');
  await expect(filter(page, 'D')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'D1')).toHaveText('');
  await expect(filter(page, 'D')).toHaveCount(0);
});

test('[TBL-03, TBL-04] mouse-picking creates a structured reference and fills a calculated column', async ({
  page,
}) => {
  await openTable(page);
  await select(page, 'C2');
  await page.keyboard.type('=');
  await select(page, 'B2');
  await expect(input(page)).toHaveValue('=Table1[@Units]');
  await page.keyboard.type('*2');
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('table-reference.png'),
  });
  await page.keyboard.press('Enter');
  await expect(cell(page, 'C2')).toHaveText('4');
  await expect(cell(page, 'C3')).toHaveText('22');
  await expect(cell(page, 'C4')).toHaveText('12');
  await select(page, 'C2');
  await expect(input(page)).toHaveValue('=[@Units]*2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'C2')).toHaveText('4');
  await expect(cell(page, 'C3')).toHaveText('');
  await expect(cell(page, 'C4')).toHaveText('');
});

test('[TBL-07, TBL-13] offscreen table headers replace letters only while the table is active', async ({
  page,
}) => {
  await openTable(page, [
    ['Region', 'Units', 'Cost'],
    ...Array.from({ length: 65 }, () => ['East', '2']),
  ]);
  await expect(filter(page, 'B')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Units column', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Table1', exact: true })).toHaveCount(0);
  await namedSelection(page, 'B47');
  await expect(page.getByRole('columnheader', { name: /^Units/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Filter table column Units' })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('table-sticky-headings.png'),
  });
  await select(page, 'E47');
  await expect(page.getByRole('columnheader', { name: 'B', exact: true })).toBeVisible();
});

test('[TBL-08, TBL-09, TBL-10] filtered rows keep their values and visible rows keep alternating bands', async ({
  page,
}) => {
  await openTable(page);
  await filter(page, 'A').click();
  const menu = filterDialog(page, 'A');
  await menu.getByRole('checkbox', { name: 'South', exact: true }).uncheck();
  await menu.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('2 of 3 records found', { exact: true })).toBeVisible();
  const row = page.getByRole('rowheader', { name: '4', exact: true });
  await expect(row).toHaveAttribute('data-filtered');
  await expect(row).toHaveCSS('color', 'rgb(43, 98, 200)');
  const background = (address: string) =>
    cell(page, address).evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(await background('B2')).not.toBe(await background('B4'));
  // The visible rows' values, as SUBTOTAL counts them.
  await cell(page, 'H1').click();
  await page.keyboard.type('=SUBTOTAL(109,B2:B4)\n');
  await expect(cell(page, 'H1')).toHaveText('8');
  await cell(page, 'H1').click();
  await page.keyboard.press('Delete');
  await expect(cell(page, 'H1')).toHaveText('');
  await namedSelection(page, 'B2:B4');
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('table-filtered-rows.png'),
  });
  await paste(page, '20\n40');
  await expect(cell(page, 'B2')).toHaveText('20');
  await expect(cell(page, 'B4')).toHaveText('40');
  await namedSelection(page, 'B2:B4');
  await page.keyboard.press('Delete');
  await expect(cell(page, 'B2')).toHaveText('');
  await expect(cell(page, 'B4')).toHaveText('');
  await filter(page, 'A').click();
  await menu.getByRole('menuitem', { name: "Clear Filter from 'Region'" }).click();
  await expect(cell(page, 'B3')).toHaveText('11');
});

test('[TBL-11, TBL-12] a blank cell cannot start a filter and a title above the data is excluded', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await type(page, 'A1', 'Sales report');
  await type(page, 'A2', 'Region');
  await type(page, 'B2', 'Units');
  await type(page, 'A3', 'East');
  await type(page, 'B3', '2');
  await select(page, 'H10');
  await toggleFilter(page);
  const filterAlert = page.getByRole('dialog', { name: 'Filter', exact: true });
  await expect(
    filterAlert.getByText('Select a cell in the range you want to filter.'),
  ).toBeVisible();
  await filterAlert.getByRole('button', { name: 'OK' }).click();
  await select(page, 'A2');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Create Table' });
  await expect(create).toHaveCSS('width', '480px');
  await expect(create.getByText('A2:B3', { exact: true })).toBeVisible();
  await expect(create.getByRole('checkbox', { name: 'My table has headers' })).toBeChecked();
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('create-table.png'),
  });
  await create.getByRole('button', { name: 'OK' }).click();
  await expect(filter(page, 'B')).toBeVisible();
});

test('creating a table from a selected range can be undone and stays undone after reloading', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await type(page, 'A1', 'Region');
  await type(page, 'B1', 'Units');
  await type(page, 'A2', 'East');
  await type(page, 'B2', '2');
  await type(page, 'A3', 'West');
  await namedSelection(page, 'A1:B2');
  await convertToTable(page);
  await expect(filter(page, 'B')).toBeVisible();
  await expect(cell(page, 'A3')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A1')).toHaveText('Region');
  await expect(filter(page, 'B')).toHaveCount(0);
  await reload(page);
  await expect(filter(page, 'B')).toHaveCount(0);
});

test('legacy column metadata preserves number formatting and warnings', async ({ page }) => {
  await openTable(
    page,
    [
      ['Item', 'Amount'],
      ['Pen', '0.5'],
      ['Ink', '2'],
    ],
    [{ column: 1, columnType: { type: 'currency' } }],
    { kind: 'currency' },
  );
  await expect(cell(page, 'B2')).toHaveText('$0.50');
  await expect(cell(page, 'B3')).toHaveText('$2.00');

  await cell(page, 'B3').click();
  await page.keyboard.type('lots\n');
  await expect(page.getByRole('img', { name: 'B3: Enter a number' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B3')).toHaveText('$2.00');
  await expect(page.getByRole('img', { name: 'B3: Enter a number' })).toBeHidden();

  await reload(page);
  await expect(cell(page, 'B2')).toHaveText('$0.50');
});

test('checkboxes toggle with a click and with Space', async ({ page }) => {
  await openTable(
    page,
    [
      ['Task', 'Done'],
      ['A', 'FALSE'],
      ['B', 'FALSE'],
    ],
    [{ column: 1, columnType: { type: 'checkbox' } }],
  );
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
  await openTable(
    page,
    [['Film', 'Stars'], ['Up', '4'], ['Cars']],
    [{ column: 1, columnType: { type: 'rating' } }],
  );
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
  await openTable(
    page,
    [
      ['Task', 'Status'],
      ['Plan', 'Open'],
      ['Build', 'Done'],
      ['Ship', 'Open'],
    ],
    [
      {
        column: 1,
        columnType: {
          type: 'dropdown',
          options: [
            { value: 'Open', color: '#e8eaed' },
            { value: 'Done', color: '#ceead6' },
          ],
        },
      },
    ],
    undefined,
    1,
  );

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

test('[TBL-09] manually hidden table rows do not consume a stripe', async ({ page }) => {
  await openTable(page);
  const before = await cell(page, 'A3').evaluate((el) => getComputedStyle(el).backgroundColor);
  const prior = await cell(page, 'A4').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(before).not.toEqual(prior);
  await select(page, 'A3');
  await page.keyboard.press('Control+9');
  await expect(cell(page, 'A3')).toHaveCount(0);
  await expect(cell(page, 'A4')).toHaveCSS('background-color', before);
});

test('[TBL-12] Create Table stays centered and explains a merged source', async ({ page }) => {
  loadCoreNode();
  using book = Workbook.create();
  const sheet = book.sheets()[0]?.id ?? '';
  book.apply([
    { type: 'setCell', sheet, row: 0, col: 0, input: 'Heading' },
    { type: 'setCell', sheet, row: 1, col: 0, input: '1' },
    { type: 'merge', sheet, range: { startRow: 0, endRow: 0, startCol: 0, endCol: 1 }, how: 'all' },
  ]);
  await openSheetFixture(page, book.toJson());
  await namedSelection(page, 'A1:B2');
  const dialog = page.getByRole('dialog', { name: 'Create Table' });
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const box = async () => {
    await dialog.evaluate((el) =>
      Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined),
    );
    return dialog.boundingBox();
  };
  const first = await box();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const next = await box();
  expect(next?.x).toBe(first?.x);
  expect(
    Math.abs((next?.x ?? 0) * 2 + (next?.width ?? 0) - (page.viewportSize()?.width ?? 0)),
  ).toBeLessThan(2);
  await dialog.getByRole('checkbox', { name: 'My table has headers' }).check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('A table cannot hold merged cells');
});

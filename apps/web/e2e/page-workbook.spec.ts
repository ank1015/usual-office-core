// A page's `workbook` (decision 0027; PAGES-TAB-006, PAGES-DATA-001, AGENTS-PAGES-001) in a real
// page: it reads a table's rows, a click writes a cell, and it draws again after each change, its
// own and others'. The Data pane lists what it read and changed (PAGES-DATA-007).

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const tab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name, exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const ribbon = (page: Page) => page.getByRole('tablist', { name: 'Workbook commands' });
const panel = (page: Page) => page.getByRole('tabpanel');
const shown = (page: Page) => page.frameLocator('iframe[title="Page1"]');
const pane = (page: Page) => page.getByRole('complementary', { name: 'Data' });

/** A new page after Sheet1, with `html` applied from its code, then the code closed. */
async function pageWith(page: Page, html: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();
  await expect(tab(page, 'Page1')).toHaveAttribute('aria-selected', 'true');
  await page
    .getByRole('region', { name: 'Page Page1' })
    .getByRole('button', { name: 'Edit HTML' })
    .click();
  const code = page.getByRole('complementary', { name: 'Code' });
  await code.getByRole('textbox', { name: 'Page HTML' }).fill(html);
  await code.getByRole('button', { name: 'Apply' }).click();
  await code.getByRole('button', { name: 'Close code' }).click();
  await expect(code).toHaveCount(0);
}

/** Sales as a table, Table1, on Sheet1's A1:B3. */
async function salesTable(page: Page) {
  for (const [first, second] of [
    ['Region', 'Sales'],
    ['EU', '1200'],
    ['US', '2000'],
  ]) {
    await page.keyboard.type(first ?? '');
    await page.keyboard.press('Tab');
    await page.keyboard.type(second ?? '');
    await page.keyboard.press('Enter');
  }
  await cell(page, 'A1').click();
  await ribbon(page).getByRole('tab', { name: 'Insert' }).click();
  await page
    .getByRole('toolbar', { name: 'Insert tools' })
    .getByRole('button', { name: 'Table', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Create Table' })
    .getByRole('button', { name: 'OK' })
    .click();
  await expect(page.getByRole('button', { name: 'Table1', exact: true })).toBeVisible();
}

const SALES = `<ul id="rows"></ul><button>Raise EU</button><p id="opened"></p><p id="said"></p>
<script>
const say = (id, text) => { document.getElementById(id).textContent = text; };
const sales = workbook.sheet('Sheet1').table('Table1');
async function draw() {
  const rows = await sales.rows;
  document.getElementById('rows').replaceChildren(...rows.map((row) => {
    const item = document.createElement('li');
    item.textContent = row.Region + ': ' + row.Sales;
    return item;
  }));
}
draw();
workbook.onChange(draw);
// As it opens: refused.
workbook.range('Sheet1!C1').setValues('opened').then(() => say('opened', 'made'), (e) => say('opened', e.message));
document.querySelector('button').addEventListener('click', () =>
  workbook.range('Sheet1!B2').setValues(1500).then(() => say('said', 'made'), (e) => say('said', e.message)));
</script>`;

test("a page's workbook reads a table's rows, writes as a person clicks, and draws again on each change", async ({
  page,
  context,
}) => {
  await newSpreadsheet(page);
  await salesTable(page);
  await pageWith(page, SALES);
  const frame = shown(page);
  const rows = frame.getByRole('listitem');
  await expect(rows).toHaveText(['EU: 1200', 'US: 2000']);
  await expect(frame.locator('#opened')).toHaveText(
    'A page changes cells only when someone clicks or types in it',
  );

  // A click writes a cell, and the page draws what the workbook holds now.
  await frame.getByRole('button', { name: 'Raise EU' }).click();
  await expect(frame.locator('#said')).toHaveText('made');
  await expect(rows).toHaveText(['EU: 1500', 'US: 2000']);

  // Someone else's change: drawn again too.
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(cell(other, 'B3')).toHaveText('2000');
  await cell(other, 'B3').click();
  await other.keyboard.type('2500\n');
  await expect(rows).toHaveText(['EU: 1500', 'US: 2500']);

  // The Data pane: the table's range, read for its rows; the cell the click changed.
  await ribbon(page).getByRole('tab', { name: 'Data' }).click();
  await panel(page).getByRole('button', { name: 'Data Pane' }).click();
  await expect(pane(page).getByRole('list', { name: 'Read' }).getByRole('listitem')).toHaveText([
    'Sheet1!A1:B3',
  ]);
  await expect(pane(page).getByRole('list', { name: 'Changed' }).getByRole('listitem')).toHaveText([
    'Sheet1!B2',
  ]);

  // As if typed there: the sheet has it, and nothing the page tried as it opened.
  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'B2')).toHaveText('1500');
  await expect(cell(page, 'C1')).toHaveText('');
});

test('Value from Sheet shows its cell, and follows it as it changes', async ({ page, context }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('Revenue');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1200\n');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();
  await ribbon(page).getByRole('tab', { name: 'Insert' }).click();
  await panel(page).getByRole('button', { name: 'Value from Sheet' }).click();
  const dialog = page.getByRole('dialog', { name: 'Value from Sheet' });
  await dialog.getByRole('textbox', { name: 'Cell' }).fill('Sheet1!B1');
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await expect(shown(page).getByText('1200')).toBeVisible();

  const other = await context.newPage();
  await other.goto(page.url());
  await tab(other, 'Sheet1').click();
  await cell(other, 'B1').click();
  await other.keyboard.type('1300\n');
  await expect(shown(page).getByText('1300')).toBeVisible();
});

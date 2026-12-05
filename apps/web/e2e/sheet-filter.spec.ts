import { newSheetWorkbook, openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Page, test } from '@playwright/test';
import { loadCoreNode } from '@usual-office/core/node';
import { Workbook } from '@usual-office/core/sheets';

import { choose, optionsOf, selectIn, toggleFilter } from './ribbon.ts';

// Excel's reference window, where Home shows all its groups (spec/reference/excel).
test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function rowHeader(page: Page, name: string) {
  return page.getByRole('rowheader', { name, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

/** Types rows of inputs from A1, each cell ended by Tab and each row by Enter. */
async function typeRows(page: Page, rows: string[][]) {
  for (const row of rows) {
    for (const [i, input] of row.entries()) {
      await page.keyboard.type(input);
      await page.keyboard.press(i === row.length - 1 ? 'Enter' : 'Tab');
    }
  }
}

const FRUIT = [
  ['Name', 'Amount'],
  ['banana', '25'],
  ['apple', '10'],
  ['cherry', '40'],
  ['apple', '5'],
];

/** The column's text from row 1 down, for the rows shown. */
async function column(page: Page, letter: string, rows: number) {
  const texts: string[] = [];
  for (let row = 1; row <= rows; row++) {
    const at = cell(page, `${letter}${row}`);
    if ((await at.count()) > 0) texts.push((await at.textContent()) ?? '');
  }
  return texts;
}

/** Whether Sort & Filter's Filter is on. */
async function expectFilter(page: Page, on: boolean) {
  await page.getByRole('button', { name: 'Sort & Filter' }).click();
  await expect(
    page
      .getByRole('menu', { name: 'Sort & Filter' })
      .getByRole('menuitemradio', { name: on ? 'Filter' : 'Create Filter', exact: true }),
  ).toHaveAttribute('aria-checked', String(on));
  await page.keyboard.press('Escape');
}
const filterButton = (page: Page, letter: string) =>
  page.getByRole('button', { name: `Filter column ${letter}`, exact: true });
const filterMenu = (page: Page, letter: string) =>
  page.getByRole('dialog', { name: `Filter column ${letter}` });

async function withFilter(page: Page) {
  await newSpreadsheet(page);
  await typeRows(page, FRUIT);
  await cell(page, 'B3').click();
  await toggleFilter(page);
  await expect(filterButton(page, 'A')).toBeVisible();
}

test('Sort & Filter › Filter takes the data around the active cell, and pressing it again removes it', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, FRUIT);
  await cell(page, 'B3').click();
  await expectFilter(page, false);
  await toggleFilter(page);
  await expectFilter(page, true);
  await expect(filterButton(page, 'A')).toBeVisible();
  await expect(filterButton(page, 'B')).toBeVisible();
  await expect(filterButton(page, 'C')).toHaveCount(0);
  // The keyboard stays on the cells.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('B4');

  await toggleFilter(page);
  await expectFilter(page, false);
  await expect(filterButton(page, 'A')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(filterButton(page, 'B')).toBeVisible();

  await saved(page);
  await page.reload();
  await expect(filterButton(page, 'B')).toBeVisible();
  await expectFilter(page, true);
});

test('a selected range becomes the filter', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, FRUIT);
  await cell(page, 'B1').click();
  await cell(page, 'B4').click({ modifiers: ['Shift'] });
  await toggleFilter(page);
  await expect(filterButton(page, 'B')).toBeVisible();
  await expect(filterButton(page, 'A')).toHaveCount(0);
});

/** Opens a column's dropdown, then one of its submenus, and returns the submenu. */
async function submenu(page: Page, letter: string, name: string) {
  await filterButton(page, letter).click();
  await filterMenu(page, letter)
    .getByRole('menuitem', { name, exact: true })
    .or(filterMenu(page, letter).getByRole('menuitemradio', { name, exact: true }))
    .click();
  return page.getByRole('menu', { name, exact: true });
}

const autoFilter = (page: Page) => page.getByRole('dialog', { name: 'Custom Filter' });

test('the dropdown is Excel’s: sorts, clear, colours, the kind’s filters, search and values', async ({
  page,
}) => {
  await withFilter(page);
  await filterButton(page, 'A').click();
  const menu = filterMenu(page, 'A');
  await expect(menu.locator('.filter-menu-items [role^="menuitem"]')).toHaveText([
    'Sort A to Z',
    'Sort Z to A',
    'Sort By Color',
    'Custom Sort',
    'Sheet View',
    "Clear Filter from 'Name'",
    'Filter By Color',
    'Text Filters',
  ]);
  await expect(menu.getByRole('menuitem', { name: "Clear Filter from 'Name'" })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  // No colours in the column: nothing to sort or filter by.
  await expect(menu.getByRole('menuitem', { name: 'Filter By Color' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(menu.getByRole('searchbox', { name: 'Search' })).toBeVisible();
  await expect(menu.getByRole('checkbox')).toHaveCount(4);
  await expect(menu.getByRole('checkbox', { name: 'Select All', exact: true })).toBeChecked();
  await expect(menu.getByRole('button', { name: 'Apply' })).toBeEnabled();
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('filter-menu.png'),
  });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await filterButton(page, 'A').click();
  await menu.getByRole('menuitem', { name: 'Custom Sort', exact: true }).click();
  const customSort = page.getByRole('dialog', { name: 'Custom Sort' });
  await expect(customSort).toBeVisible();
  await customSort.getByRole('button', { name: 'Cancel', exact: true }).click();

  // A column of numbers sorts smallest to largest, and has Number Filters.
  await filterButton(page, 'B').click();
  const amounts = filterMenu(page, 'B');
  await expect(amounts.getByRole('menuitem', { name: 'Sort Smallest to Largest' })).toBeVisible();
  await expect(amounts.getByRole('menuitem', { name: 'Sort Largest to Smallest' })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('number-filter-menu.png'),
  });
  await amounts.getByRole('menuitem', { name: 'Number Filters' }).click();
  await expect(page.getByRole('menu', { name: 'Number Filters' }).getByRole('menuitem')).toHaveText(
    [
      'Equals...',
      'Does Not Equal...',
      'Greater Than...',
      'Less Than...',
      'Between...',
      'Top 10...',
      'Above Average',
      'Below Average',
      'Custom Filter...',
    ],
  );
});

test('filtering by values hides rows, which take no space and which moves skip', async ({
  page,
}) => {
  await withFilter(page);
  await filterButton(page, 'A').click();
  const menu = filterMenu(page, 'A');
  await expect(menu.getByRole('checkbox')).toHaveCount(4);
  await expect(menu.getByRole('checkbox', { name: 'apple' })).toBeChecked();
  await menu.getByRole('checkbox', { name: 'apple' }).uncheck();
  await expect(menu.getByRole('checkbox', { name: 'Select All', exact: true })).not.toBeChecked();
  await menu.getByRole('button', { name: 'Apply' }).click();
  await expect(menu).toBeHidden();

  await expect.poll(() => column(page, 'A', 6)).toEqual(['Name', 'banana', 'cherry', '']);
  await expect(rowHeader(page, '3')).toHaveCount(0);
  await expect(rowHeader(page, '5')).toHaveCount(0);
  await expect(rowHeader(page, '4')).toBeVisible();
  await expect(filterButton(page, 'A')).toHaveAccessibleDescription('Filtered');
  await expect(filterButton(page, 'B')).not.toHaveAccessibleDescription('Filtered');
  // Row 2 sits right on row 4.
  const two = await cell(page, 'A2').boundingBox();
  const four = await cell(page, 'A4').boundingBox();
  expect(Math.round((four?.y ?? 0) - (two?.y ?? 0))).toBe(Math.round(two?.height ?? 0));

  await cell(page, 'A2').click();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('A4');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('A6');

  // Select All, then Apply, shows them again; undo hides them once more.
  await filterButton(page, 'A').click();
  await expect(menu.getByRole('checkbox', { name: 'apple' })).not.toBeChecked();
  await menu.getByRole('checkbox', { name: 'Select All', exact: true }).check();
  await menu.getByRole('button', { name: 'Apply' }).click();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'banana', 'apple', 'cherry', 'apple']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'banana', 'cherry']);

  // Select All is mixed when only some values are checked. Apply requires a checked value.
  await filterButton(page, 'A').click();
  const all = menu.getByRole('checkbox', { name: 'Select All', exact: true });
  await expect(all).toHaveJSProperty('indeterminate', true);
  await all.check();
  await expect(menu.getByRole('checkbox', { name: 'apple' })).toBeChecked();
  await all.uncheck();
  await expect(menu.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await saved(page);
  await page.reload();
  await expect(cell(page, 'A2')).toHaveText('banana');
  await expect(cell(page, 'A3')).toHaveCount(0);
  await expect(filterButton(page, 'A')).toHaveAccessibleDescription('Filtered');
});

test('the search shows only its results, and the list leaves out what other columns hide', async ({
  page,
}) => {
  await withFilter(page);
  await filterButton(page, 'A').click();
  const menu = filterMenu(page, 'A');
  await menu.getByRole('searchbox', { name: 'Search' }).fill('an');
  await expect(menu.getByRole('checkbox')).toHaveCount(2);
  await expect(menu.getByRole('checkbox', { name: 'Select All Search Results' })).toBeChecked();
  await expect(menu.getByRole('checkbox', { name: 'banana' })).toBeChecked();
  await menu.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'banana']);

  await filterButton(page, 'B').click();
  const amounts = filterMenu(page, 'B');
  // Only banana's 25 is left by column A.
  await expect(amounts.getByRole('checkbox')).toHaveCount(2);
  await expect(amounts.getByRole('checkbox', { name: '10' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(amounts).toBeHidden();

  // Clear Filter takes the column's filter off.
  await filterButton(page, 'A').click();
  await menu.getByRole('menuitem', { name: "Clear Filter from 'Name'" }).click();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'banana', 'apple', 'cherry', 'apple']);
  await expect(filterButton(page, 'A')).not.toHaveAccessibleDescription('Filtered');
});

test('Number Filters open the Custom Filter, set to their operator', async ({ page }) => {
  await withFilter(page);
  await (
    await submenu(page, 'B', 'Number Filters')
  )
    .getByRole('menuitem', { name: 'Greater Than...' })
    .click();
  const dialog = autoFilter(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Show items where: Amount', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'First condition' })).toHaveText(
    'is greater than',
  );
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('custom-filter.png'),
  });
  await dialog.getByRole('combobox', { name: 'First value' }).fill('20');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'banana', 'cherry']);

  // Opened again, the item it came from is chosen, and its dialog is filled in.
  const numbers = await submenu(page, 'B', 'Number Filters');
  await expect(numbers.getByRole('menuitemradio', { name: 'Greater Than...' })).toBeChecked();
  await numbers.getByRole('menuitem', { name: 'Between...' }).click();
  await expect(dialog.getByRole('combobox', { name: 'First condition' })).toHaveText(
    'is greater than or equal to',
  );
  await expect(dialog.getByRole('combobox', { name: 'Second condition' })).toHaveText(
    'is less than or equal to',
  );
  await expect(dialog.getByRole('radio', { name: 'And' })).toBeChecked();
  await dialog.getByRole('combobox', { name: 'First value' }).fill('5');
  await dialog.getByRole('combobox', { name: 'Second value' }).fill('25');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'banana', 'apple', 'apple']);

  const again = await submenu(page, 'B', 'Number Filters');
  await expect(again.getByRole('menuitemradio', { name: 'Between...' })).toBeChecked();
  await again.getByRole('menuitemradio', { name: 'Between...' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Second value' })).toHaveValue('25');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'banana', 'cherry']);
  await saved(page);
  await page.reload();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'banana', 'cherry']);
});

test('Text Filters and Custom Filter: two conditions, Or, with wildcards', async ({ page }) => {
  await withFilter(page);
  const text = await submenu(page, 'A', 'Text Filters');
  await expect(text.getByRole('menuitem')).toHaveText([
    'Equals...',
    'Does Not Equal...',
    'Begins With...',
    'Ends With...',
    'Contains...',
    'Does Not Contain...',
    'Custom Filter...',
  ]);
  await text.getByRole('menuitem', { name: 'Custom Filter...' }).click();
  const dialog = autoFilter(page);
  await expect(dialog.getByRole('combobox', { name: 'First condition' })).toHaveText('equals');
  await dialog.getByRole('combobox', { name: 'First value' }).fill('b*');
  await dialog.getByRole('radio', { name: 'Or' }).check();
  await selectIn(dialog.getByRole('combobox', { name: 'Second condition' }), 'begins with');
  await dialog.getByRole('combobox', { name: 'Second value' }).fill('CH');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'banana', 'cherry']);

  const again = await submenu(page, 'A', 'Text Filters');
  await expect(again.getByRole('menuitemradio', { name: 'Custom Filter...' })).toBeChecked();
  await again.getByRole('menuitemradio', { name: 'Custom Filter...' }).click();
  await expect(dialog.getByRole('combobox', { name: 'First value' })).toHaveValue('b*');
  await expect(dialog.getByRole('radio', { name: 'Or' })).toBeChecked();
  await expect(dialog.getByRole('combobox', { name: 'Second condition' })).toHaveText(
    'begins with',
  );
  await expect(dialog.getByRole('combobox', { name: 'Second value' })).toHaveValue('CH');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  // Does Not Contain…
  await (
    await submenu(page, 'A', 'Text Filters')
  )
    .getByRole('menuitem', { name: 'Does Not Contain...' })
    .click();
  await dialog.getByRole('combobox', { name: 'First value' }).fill('an');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'apple', 'cherry', 'apple']);
});

test('Top 10 and the averages', async ({ page }) => {
  await withFilter(page);
  await (
    await submenu(page, 'B', 'Number Filters')
  )
    .getByRole('menuitem', { name: 'Top 10...' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Top 10 Filter - Amount' });
  await expect(dialog).toHaveCSS('width', '370px');
  await expect(dialog.getByRole('combobox', { name: 'Top or bottom' })).toHaveText('Top');
  const count = dialog.getByRole('textbox', { name: 'Number' });
  await expect(count).toHaveValue('10');
  await expect(count).toBeFocused();
  await expect(count).toHaveJSProperty('selectionStart', 0);
  await expect(count).toHaveJSProperty('selectionEnd', 2);
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('top-10-filter.png'),
  });
  await count.fill('2');
  await selectIn(dialog.getByRole('combobox', { name: 'Top or bottom' }), 'Bottom');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '10', '5']);

  const numbers = await submenu(page, 'B', 'Number Filters');
  await expect(numbers.getByRole('menuitemradio', { name: 'Top 10...' })).toBeChecked();
  await numbers.getByRole('menuitem', { name: 'Above Average' }).click();
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '25', '40']);
  await (
    await submenu(page, 'B', 'Number Filters')
  )
    .getByRole('menuitem', { name: 'Below Average' })
    .click();
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '10', '5']);
});

test('filtering and sorting by fill colour', async ({ page }) => {
  await withFilter(page);
  // Fill A3 red.
  await cell(page, 'A3').click();
  await page.getByRole('button', { name: 'Fill Color options' }).click();
  await page
    .getByRole('dialog', { name: 'Fill Color' })
    .getByRole('menuitemradio', { name: 'Red', exact: true })
    .click();
  const colors = await submenu(page, 'A', 'Filter By Color');
  await colors
    .getByRole('group', { name: 'Filter by Cell Color' })
    .getByRole('menuitemradio', { name: '#ff0000' })
    .click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'apple']);
  await expect(filterButton(page, 'A')).toHaveAccessibleDescription('Filtered');

  await filterButton(page, 'A').click();
  await filterMenu(page, 'A').getByRole('menuitem', { name: "Clear Filter from 'Name'" }).click();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'banana', 'apple', 'cherry', 'apple']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'apple']);
  await saved(page);
  await page.reload();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Name', 'apple']);
  await filterButton(page, 'A').click();
  await filterMenu(page, 'A').getByRole('menuitem', { name: "Clear Filter from 'Name'" }).click();

  // Sort by Color puts the red cell first.
  const sorts = await submenu(page, 'A', 'Sort By Color');
  await sorts
    .getByRole('group', { name: 'Sort by Cell Color' })
    .getByRole('menuitemradio', { name: '#ff0000' })
    .click();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'apple', 'banana', 'cherry', 'apple']);
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '10', '25', '40', '5']);
});

test('the dropdown sorts below the header, and the button shows the sort', async ({ page }) => {
  await withFilter(page);
  await filterButton(page, 'B').click();
  await filterMenu(page, 'B').getByRole('menuitem', { name: 'Sort Largest to Smallest' }).click();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'cherry', 'banana', 'apple', 'apple']);
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '40', '25', '10', '5']);
  await expect(filterButton(page, 'B')).toHaveAccessibleDescription('Sorted descending');
  await filterButton(page, 'A').click();
  await filterMenu(page, 'A').getByRole('menuitem', { name: 'Sort A to Z' }).click();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'apple', 'apple', 'banana', 'cherry']);
  await expect(filterButton(page, 'A')).toHaveAccessibleDescription('Sorted ascending');
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'cherry', 'banana', 'apple', 'apple']);
  await saved(page);
  await page.reload();
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '40', '25', '10', '5']);
});

test('Ctrl+Alt+R opens the active column’s filter dropdown, and the keyboard moves in it', async ({
  page,
}) => {
  await withFilter(page);
  await cell(page, 'B2').click();
  await page.keyboard.press('Control+Alt+r');
  const menu = filterMenu(page, 'B');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Sort Smallest to Largest' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Sort Largest to Smallest' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

async function cellMenu(page: Page, address: string) {
  await cell(page, address).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  await menu.getByRole('menuitem', { name: 'Sort', exact: true }).hover();
  return page.getByRole('menu', { name: 'Sort', exact: true });
}

test('Sort range sorts the selected rows by the active cell’s column', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, FRUIT);
  await cell(page, 'B2').click();
  await cell(page, 'A5').click({ modifiers: ['Shift'] });
  const sort = await cellMenu(page, 'B3');
  await sort.getByRole('menuitem', { name: 'Smallest to Largest' }).click();
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '5', '10', '25', '40']);
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'apple', 'apple', 'banana', 'cherry']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '25', '10', '40', '5']);
  await saved(page);
  await page.reload();
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '25', '10', '40', '5']);
});

test('[SHEETS-DATA-001] sorting keeps a moved formula’s currency format', async ({ page }) => {
  loadCoreNode();
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  workbook.apply([
    { type: 'setCell', sheet, row: 0, col: 0, input: 'Qty' },
    { type: 'setCell', sheet, row: 0, col: 1, input: 'Price' },
    { type: 'setCell', sheet, row: 0, col: 2, input: 'Average' },
    { type: 'setCell', sheet, row: 1, col: 0, input: '1' },
    { type: 'setCell', sheet, row: 1, col: 1, input: '$2.00' },
    { type: 'setCell', sheet, row: 2, col: 0, input: '2' },
    { type: 'setCell', sheet, row: 2, col: 1, input: '$4.00' },
    { type: 'setCell', sheet, row: 2, col: 2, input: '=AVERAGE(B2:B3)' },
  ]);
  await openSheetFixture(page, workbook.toJson());
  await expect(cell(page, 'C3')).toHaveText('$3.00');
  await cell(page, 'A2').click();
  await page.getByRole('button', { name: 'Sort & Filter' }).click();
  await page
    .getByRole('menu', { name: 'Sort & Filter' })
    .getByRole('menuitem', { name: 'Sort Descending' })
    .click();
  await expect(cell(page, 'C2')).toHaveText('$4.00');
  await cell(page, 'C2').click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('=AVERAGE(B1:B2)');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'C3')).toHaveText('$3.00');
});

test('advanced range sorting sorts by several columns, under a header row', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, FRUIT);
  await cell(page, 'A1').click();
  await cell(page, 'B5').click({ modifiers: ['Shift'] });
  const sort = await cellMenu(page, 'A1');
  await sort.getByRole('menuitem', { name: 'Custom Sort' }).click();
  const dialog = page.getByRole('dialog', { name: 'Custom Sort' });
  await dialog.getByRole('checkbox', { name: 'My data has headers' }).check();
  await expect(
    dialog.getByRole('listitem', { name: 'Sort by' }).getByRole('combobox', { name: 'Column' }),
  ).toContainText('Name');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await selectIn(
    dialog.getByRole('listitem', { name: 'Then by' }).getByRole('combobox', { name: 'Column' }),
    'Amount',
  );
  const thenBy = dialog.getByRole('listitem', { name: 'Then by' });
  await selectIn(thenBy.getByRole('combobox', { name: 'Order' }), 'Sort Descending');
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'apple', 'apple', 'banana', 'cherry']);
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '10', '5', '25', '40']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'banana', 'apple', 'cherry', 'apple']);
  await saved(page);
  await page.reload();
  await expect
    .poll(() => column(page, 'A', 5))
    .toEqual(['Name', 'banana', 'apple', 'cherry', 'apple']);
});

test('the cell menu sorts the selected full column', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, FRUIT);
  await cell(page, 'A1').click();
  await page.getByRole('columnheader', { name: 'B', exact: true }).click();
  const sort = await cellMenu(page, 'B2');
  await sort.getByRole('menuitem', { name: 'Sort A to Z' }).click();
  // Without frozen rows the header row is sorted too, text after numbers.
  await expect.poll(() => column(page, 'B', 5)).toEqual(['5', '10', '25', '40', 'Amount']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => column(page, 'B', 5)).toEqual(['Amount', '25', '10', '40', '5']);
});

test('Date Filters: the periods follow today while the sheet is open; Before... opens the dialog', async ({
  page,
}) => {
  // Two minutes before local midnight.
  await page.clock.install({ time: new Date('2026-11-28T23:58:00') });
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Due', '=TODAY()'],
    ['11/28/2026'],
    ['11/29/2026'],
    ['11/20/2026'],
    ['10/22/2026'],
  ]);
  await cell(page, 'B1').click();
  await choose(page, 'Format', 'Column Width...');
  const width = page.getByRole('dialog', { name: 'Column Width' });
  await width.getByRole('radio', { name: 'Pixels' }).check();
  await width.getByRole('textbox', { name: 'Value' }).fill('100');
  await width.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'B1')).toHaveText('11/28/2026');
  await cell(page, 'A2').click();
  await toggleFilter(page);
  await filterButton(page, 'A').click();
  await expect(
    filterMenu(page, 'A').getByRole('menuitem', { name: 'Sort Oldest to Newest' }),
  ).toBeVisible();
  await filterMenu(page, 'A').getByRole('menuitem', { name: 'Date Filters' }).click();
  const dates = page.getByRole('menu', { name: 'Date Filters' });
  await expect(dates.getByRole('menuitem')).toHaveText([
    'Equals...',
    'Before...',
    'After...',
    'Between...',
    'Tomorrow',
    'Today',
    'Yesterday',
    'Next Week',
    'This Week',
    'Last Week',
    'Next Month',
    'This Month',
    'Last Month',
    'Next Quarter',
    'This Quarter',
    'Last Quarter',
    'Next Year',
    'This Year',
    'Last Year',
    'Year to Date',
    'All Dates in the Period',
    'Custom Filter...',
  ]);
  await dates.getByRole('menuitem', { name: 'Today' }).click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Due', '11/28/2026']);

  // Past midnight, today is the 29th: TODAY() and the filter follow.
  await page.clock.fastForward(3 * 60_000);
  await expect(cell(page, 'B1')).toHaveText('11/29/2026');
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Due', '11/29/2026']);

  // All Dates in the Period › October.
  await (
    await submenu(page, 'A', 'Date Filters')
  )
    .getByRole('menuitem', { name: 'All Dates in the Period' })
    .click();
  await page
    .getByRole('menu', { name: 'All Dates in the Period' })
    .getByRole('menuitem', { name: 'October' })
    .click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Due', '10/22/2026']);

  // Before… is the Custom Filter's "is before".
  await (
    await submenu(page, 'A', 'Date Filters')
  )
    .getByRole('menuitem', { name: 'Before...' })
    .click();
  const dialog = autoFilter(page);
  const first = dialog.getByRole('combobox', { name: 'First condition' });
  await expect(first).toHaveText('is before');
  expect((await optionsOf(first)).filter((o) => o === 'is before')).toHaveLength(1);
  await dialog.getByRole('combobox', { name: 'First value' }).fill('11/28/2026');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Due', '11/20/2026', '10/22/2026']);
  await saved(page);
  await page.reload();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Due', '11/20/2026', '10/22/2026']);
});

test('Ctrl+Shift+L puts a filter on and takes it off, as Excel; it does not align', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, FRUIT);
  await cell(page, 'B3').click();
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(filterButton(page, 'A')).toBeVisible();
  await expect(cell(page, 'B3').locator('span')).not.toHaveCSS('text-align', 'left');
  await expectFilter(page, true);
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(filterButton(page, 'A')).toHaveCount(0);

  // The search shows the shortcut for creating a filter.
  await page.keyboard.press('Alt+KeyQ');
  await page.getByRole('combobox', { name: 'Search for tools, help, and more' }).fill('filter');
  await expect(
    page
      .getByRole('listbox', { name: 'Search results' })
      .getByRole('option', { name: 'Create Filter', exact: true })
      .first(),
  ).toContainText(/(Ctrl\+Shift\+L|Shift\+⌘\+L)/);
});

test('a date column’s values are grouped by year, month and day, with tri-state boxes', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [['Due'], ['11/28/2026'], ['11/20/2026'], ['10/22/2026'], ['3/5/2025']]);
  await cell(page, 'A2').click();
  await toggleFilter(page);
  await filterButton(page, 'A').click();
  const values = filterMenu(page, 'A').getByRole('group', { name: 'Values' });
  // Years are expanded to show months by default.
  await expect(values.getByRole('checkbox')).toHaveCount(6);
  await expect(values.getByRole('checkbox', { name: '2025' })).toBeChecked();
  await expect(values.getByRole('checkbox', { name: '2026' })).toBeChecked();
  const year = values.getByRole('button', { name: '2026' });
  await expect(year).toHaveAttribute('aria-expanded', 'true');
  await expect(values.getByRole('checkbox', { name: 'October' })).toBeVisible();
  await values.getByRole('button', { name: 'November' }).click();
  await expect(values.getByRole('checkbox', { name: '20', exact: true })).toBeVisible();
  await expect(values.getByRole('checkbox', { name: '28', exact: true })).toBeVisible();

  // Clearing a day leaves its month and year mixed.
  await values.getByRole('checkbox', { name: '20', exact: true }).uncheck();
  const indeterminate = (name: string) =>
    values
      .getByRole('checkbox', { name, exact: true })
      .evaluate((el) => (el as HTMLInputElement).indeterminate);
  expect(await indeterminate('November')).toBe(true);
  expect(await indeterminate('2026')).toBe(true);
  expect(await indeterminate('2025')).toBe(false);
  // Clearing a year clears all its dates.
  await values.getByRole('checkbox', { name: '2025' }).uncheck();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('dates.png') });
  await filterMenu(page, 'A').getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => column(page, 'A', 5)).toEqual(['Due', '11/28/2026', '10/22/2026']);

  // Opened again: the boxes are as left.
  await filterButton(page, 'A').click();
  await expect(values.getByRole('checkbox', { name: '2025' })).not.toBeChecked();
  expect(await indeterminate('2026')).toBe(true);
});

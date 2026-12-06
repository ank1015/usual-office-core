import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Page, test } from '@playwright/test';

import { selectIn } from './ribbon.ts';

// Excel's reference window, where Home shows all its groups (spec/reference/excel).
test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

/** Types each line into the next cell down, from A1. */
async function column(page: Page, lines: string[]) {
  await cell(page, 'A1').click();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  for (const line of lines) {
    await input.fill(line);
    await input.press('Enter');
  }
}

const highlighted = (page: Page, address: string) =>
  cell(page, address).evaluate((el) => getComputedStyle(el, '::before').content !== 'none');

const dialogOf = (page: Page) =>
  page.getByRole('dialog', { name: 'Find and Replace', exact: true });
const findField = (page: Page) =>
  dialogOf(page).getByRole('textbox', { name: 'Find', exact: true });
const replaceField = (page: Page) => dialogOf(page).getByRole('textbox', { name: 'Replace with' });
const nextButton = (page: Page) => dialogOf(page).getByRole('button', { name: 'Find next' });
const replaceAll = (page: Page) => dialogOf(page).getByRole('button', { name: 'Replace all' });
const closeFind = (page: Page) =>
  dialogOf(page).getByRole('button', { name: 'Close', exact: true }).click();
const options = (page: Page) => dialogOf(page).getByText('Search options', { exact: true }).click();
const status = (page: Page) => dialogOf(page).getByRole('status');

test('Find next selects each matching cell, and Escape gives the keys back', async ({ page }) => {
  await newSpreadsheet(page);
  await column(page, ['apple', 'banana', 'Pineapple', '12']);
  await cell(page, 'A2').click();

  await page.keyboard.press('ControlOrMeta+f');
  const find = findField(page);
  await expect(find).toBeFocused();
  await find.fill('APPLE');
  await find.press('Enter');
  // The first match after the active cell, ignoring case.
  await expect(cell(page, 'A3')).toHaveAttribute('aria-selected', 'true');
  expect(await highlighted(page, 'A1')).toBe(true);
  expect(await highlighted(page, 'A2')).toBe(false);

  await nextButton(page).click();
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await options(page);
  await selectIn(dialogOf(page).getByRole('combobox', { name: 'Direction' }), 'Up');
  await nextButton(page).click();
  await expect(cell(page, 'A3')).toHaveAttribute('aria-selected', 'true');

  await find.fill('2');
  await find.press('Enter');
  await expect(cell(page, 'A4')).toHaveAttribute('aria-selected', 'true');
  await find.fill('nothing like it');
  await nextButton(page).click();
  await expect(status(page)).toHaveText("We couldn't find what you were looking for.");

  await page.keyboard.press('Escape');
  await expect(dialogOf(page)).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  await page.keyboard.type('Pear\n');
  await expect(cell(page, 'A4')).toHaveText('Pear');

  await page.getByRole('button', { name: 'Find & Select' }).click();
  await page
    .getByRole('menu', { name: 'Find & Select' })
    .getByRole('menuitem', { name: 'Find', exact: true })
    .click();
  await expect(find).toBeFocused();
  await expect(find).toHaveValue('nothing like it');
});

test('Find next scrolls a far match into view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await newSpreadsheet(page);
  await page.getByRole('textbox', { name: 'Name box' }).fill('C80');
  await page.keyboard.press('Enter');
  await page.keyboard.type('needle\n');
  await page.keyboard.press('ControlOrMeta+Home');
  await expect(cell(page, 'C80')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+f');
  await findField(page).fill('needle');
  await nextButton(page).click();
  await expect(cell(page, 'C80')).toBeInViewport({ ratio: 1 });
  await expect(cell(page, 'C80')).toHaveAttribute('aria-selected', 'true');
});

test('Replace edits the selected match and selects the next case-sensitive match', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await column(page, ['red fox', 'Red hen', 'blue', '=A1&"!"', 'red kite']);

  await page.keyboard.press('ControlOrMeta+Shift+h');
  const dialog = dialogOf(page);
  await findField(page).fill('red');
  await replaceField(page).fill('green');
  await options(page);
  await dialog.getByRole('checkbox', { name: 'Match case' }).check();

  await nextButton(page).click();
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  const replace = dialog.getByRole('button', { name: 'Replace', exact: true });
  await replace.click();
  await expect(cell(page, 'A1')).toHaveText('green fox');
  await expect(cell(page, 'A4')).toHaveText('green fox!');
  await expect(cell(page, 'A2')).toHaveText('Red hen');
  await expect(cell(page, 'A5')).toHaveAttribute('aria-selected', 'true');

  await replace.click();
  await expect(cell(page, 'A5')).toHaveText('green kite');
  await nextButton(page).click();
  await expect(status(page)).toHaveText("We couldn't find what you were looking for.");

  await closeFind(page);
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
});

test('Replace all respects value, regex and whole-cell options and undoes each batch', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await column(page, ['cat', 'a cat and a cat', 'Cat', 'category', '=UPPER("cat")']);

  await page.keyboard.press('ControlOrMeta+f');
  const dialog = dialogOf(page);
  const find = findField(page);
  await find.fill('cat');
  await dialog.getByRole('tab', { name: 'Replace', exact: true }).click();
  await expect(find).toHaveValue('cat');
  await replaceField(page).fill('dog');
  await options(page);
  const lookIn = dialog.getByRole('combobox', { name: 'Look in' });
  await selectIn(lookIn, 'Values');

  await replaceAll(page).click();
  await expect(status(page)).toHaveText('Matches replaced (4)');
  await expect(cell(page, 'A1')).toHaveText('dog');
  await expect(cell(page, 'A2')).toHaveText('a dog and a dog');
  await expect(cell(page, 'A3')).toHaveText('dog');
  await expect(cell(page, 'A4')).toHaveText('dogegory');
  await expect(cell(page, 'A5')).toHaveText('CAT');

  await find.fill('"(c)at"');
  await replaceField(page).fill('"$1ow"');
  const regex = dialog.getByRole('checkbox', { name: 'Search using regular expressions' });
  await regex.check();
  await selectIn(lookIn, 'Formulas');
  await replaceAll(page).click();
  await expect(cell(page, 'A5')).toHaveText('COW');
  await find.fill('dog');
  await dialog.getByRole('checkbox', { name: 'Match entire cell contents' }).check();
  await regex.uncheck();
  await replaceField(page).fill('pup');
  await replaceAll(page).click();
  await expect(status(page)).toHaveText('Matches replaced (2)');
  await expect(cell(page, 'A1')).toHaveText('pup');
  await expect(cell(page, 'A2')).toHaveText('a dog and a dog');

  await closeFind(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A1')).toHaveText('dog');
  await expect(cell(page, 'A3')).toHaveText('dog');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A5')).toHaveText('CAT');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A1')).toHaveText('cat');
  await expect(cell(page, 'A2')).toHaveText('a cat and a cat');
  await expect(cell(page, 'A3')).toHaveText('Cat');
  await expect(cell(page, 'A4')).toHaveText('category');
});

test('Replace all applies to a specific range or the whole workbook', async ({ page }) => {
  await newSpreadsheet(page);
  await column(page, ['x', 'x', 'x']);
  await addGrid(page);
  const sheet2 = page.getByRole('tab', { name: 'Sheet2', exact: true });
  await expect(sheet2).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('textbox', { name: 'Name box' }).fill('B5');
  await page.keyboard.press('Enter');
  await page.keyboard.type('x\n');

  await page.keyboard.press('ControlOrMeta+Shift+h');
  const dialog = dialogOf(page);
  await findField(page).fill('x');
  await options(page);
  const within = dialog.getByRole('combobox', { name: 'Within' });
  await selectIn(within, 'Workbook');
  // From B6 on Sheet2, the next workbook match wraps to Sheet1.
  await nextButton(page).click();
  await expect(page.getByRole('tab', { name: 'Sheet1', selected: true })).toBeVisible();
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');

  await selectIn(within, 'Specific range');
  await dialog.getByRole('textbox', { name: 'Range' }).fill('Sheet1!A2:A3');
  await replaceField(page).fill('y');
  await replaceAll(page).click();
  await expect(status(page)).toHaveText('Matches replaced (2)');
  await expect(cell(page, 'A1')).toHaveText('x');
  await expect(cell(page, 'A2')).toHaveText('y');
  await expect(cell(page, 'A3')).toHaveText('y');

  await selectIn(within, 'Workbook');
  await replaceAll(page).click();
  await expect(status(page)).toHaveText('Matches replaced (2)');
  await expect(cell(page, 'A1')).toHaveText('y');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await sheet2.click();
  await expect(cell(page, 'B5')).toHaveText('y');
});

test('the print view previews the pages, and Print prints the cells as they look', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await column(page, ['Item', 'Rent', 'Food']);
  await cell(page, 'B1').click();
  await page.keyboard.type('Cost\n1200\n300\n');
  await page.evaluate(() => {
    const printed: string[] = [];
    Object.assign(window, { printed });
    window.print = () => {
      printed.push(document.querySelector('[aria-label="Printed pages"]')?.textContent ?? '');
    };
  });

  await page.keyboard.press('ControlOrMeta+p');
  const view = page.getByRole('dialog', { name: 'Print' });
  await expect(view).toBeVisible();
  const first = view.getByLabel('Page 1 of 1');
  await expect(first).toContainText('Item');
  await expect(first).toContainText('1200');

  const choose = async (box: string, item: string) => {
    await view.getByRole('combobox', { name: box, exact: true }).click();
    await view.getByRole('menuitemradio', { name: item, exact: true }).click();
  };
  await choose('Orientation', 'Landscape');
  const box = await first.boundingBox();
  if (box === null) throw new Error('The page is not shown');
  expect(box.width).toBeGreaterThan(box.height);
  await choose('Paper size', 'A4 (8.27"x11.69")');
  await choose('Scaling', 'Fit all columns on one page');
  await choose('Page margins', 'Narrow');
  await choose('Print', 'Selection');
  await expect(view.getByLabel('Page 1 of 1')).not.toContainText('Cost');
  await choose('Print', 'Active sheet');

  await view.getByRole('button', { name: 'Print', exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: string[] }).printed)).toEqual([
    'ItemCostRent1200Food300',
  ]);

  await view.getByRole('button', { name: 'Back to workbook' }).click();
  await expect(view).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();

  // Its keys open it too; an empty sheet has nothing to print.
  await addGrid(page);
  await page.keyboard.press('ControlOrMeta+p');
  await expect(view.getByText("We didn't find anything to print.")).toBeVisible();
  await expect(view.getByRole('button', { name: 'Print', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(view).toBeHidden();
});

test('a long sheet is printed on several pages, or fitted to one', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('textbox', { name: 'Name box' }).fill('A120');
  await page.keyboard.press('Enter');
  await page.keyboard.type('last\n');
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type('Header\n');

  await page.keyboard.press('ControlOrMeta+p');
  const view = page.getByRole('dialog', { name: 'Print' });
  await expect(view.getByLabel('Page 1 of 3')).toContainText('Header');
  await view.getByRole('textbox', { name: 'Page number' }).fill('3');
  await view.getByRole('textbox', { name: 'Page number' }).press('Enter');
  await expect(view.getByLabel('Page 3 of 3')).toContainText('last');
  await view.getByRole('combobox', { name: 'Scaling' }).click();
  await view.getByRole('menuitemradio', { name: 'Fit sheet on one page' }).click();
  await expect(view.getByLabel('Page 1 of 1')).toContainText('last');
});

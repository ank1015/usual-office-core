import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { selectIn } from './ribbon.ts';

// Excel's reference window, where Home shows all its groups (spec/reference/excel).
test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

/** Types each line into the next cell down, from A1. */
async function column(page: Page, lines: string[]) {
  await cell(page, 'A1').click();
  for (const line of lines) await page.keyboard.type(`${line}\n`);
}

const highlighted = (page: Page, address: string) =>
  cell(page, address).evaluate((el) => getComputedStyle(el, '::before').content !== 'none');

test('the find box selects each cell that shows the text, and Escape gives the keys back', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await column(page, ['apple', 'banana', 'Pineapple', '12']);
  await cell(page, 'A2').click();

  await page.keyboard.press('ControlOrMeta+f');
  const find = page.getByRole('textbox', { name: 'Find in sheet' });
  await expect(find).toBeFocused();
  await page.keyboard.type('APPLE');
  // The first match after the active cell, ignoring case.
  await expect(cell(page, 'A3')).toHaveAttribute('aria-selected', 'true');
  const search = page.getByRole('search', { name: 'Find' });
  await expect(search).toContainText('2 of 2');
  expect(await highlighted(page, 'A1')).toBe(true);
  expect(await highlighted(page, 'A2')).toBe(false);

  await page.keyboard.press('Enter');
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await expect(search).toContainText('1 of 2');
  await page.keyboard.press('Shift+Enter');
  await expect(cell(page, 'A3')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Next match' }).click();
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Previous match' }).click();
  await expect(cell(page, 'A3')).toHaveAttribute('aria-selected', 'true');

  // Numbers are found by what they show.
  await find.fill('2');
  await expect(cell(page, 'A4')).toHaveAttribute('aria-selected', 'true');
  await find.fill('nothing like it');
  await expect(search).toContainText('0 of 0');

  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  await page.keyboard.type('pear\n');
  await expect(cell(page, 'A4')).toHaveText('pear');

  // Home's Find & Select › Find opens it again, with what was searched for.
  await page.getByRole('button', { name: 'Find & Select' }).click();
  await page
    .getByRole('menu', { name: 'Find & Select' })
    .getByRole('menuitem', { name: 'Find' })
    .click();
  await expect(find).toBeFocused();
  await expect(find).toHaveValue('nothing like it');
});

test('a match far down the sheet is scrolled into view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await newSpreadsheet(page);
  await page.getByRole('textbox', { name: 'Name box' }).fill('C80');
  await page.keyboard.press('Enter');
  await page.keyboard.type('needle\n');
  await page.keyboard.press('ControlOrMeta+Home');
  await expect(cell(page, 'C80')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('needle');
  await expect(cell(page, 'C80')).toBeInViewport({ ratio: 1 });
  await expect(cell(page, 'C80')).toHaveAttribute('aria-selected', 'true');
});

test('find and replace finds, replaces one, then the next', async ({ page }) => {
  await newSpreadsheet(page);
  await column(page, ['red fox', 'Red hen', 'blue', '=A1&"!"']);

  await page.keyboard.press('ControlOrMeta+Shift+h');
  const dialog = page.getByRole('dialog', { name: 'Find and replace' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('red');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('green');
  await dialog.getByRole('checkbox', { name: 'Match case' }).check();

  await dialog.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('green fox');
  // The formula shows "green fox!" now; it is found by what it shows, but not replaced in.
  await expect(cell(page, 'A4')).toHaveText('green fox!');
  await expect(cell(page, 'A2')).toHaveText('Red hen');

  await dialog.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(dialog.getByText('No results found for "red"')).toBeVisible();

  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
});

test('replace all is one change, undone as one', async ({ page }) => {
  await newSpreadsheet(page);
  await column(page, ['cat', 'a cat and a cat', 'Cat', 'category', '=UPPER("cat")']);

  // The find box's more options open the dialog, with what it was finding.
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('cat');
  await page
    .getByRole('search', { name: 'Find' })
    .getByRole('button', { name: 'More options' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Find and replace' });
  const findText = dialog.getByRole('textbox', { name: 'Find', exact: true });
  await expect(findText).toHaveValue('cat');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('dog');

  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.getByText('Replaced 4 instances of cat with dog')).toBeVisible();
  await expect(cell(page, 'A1')).toHaveText('dog');
  await expect(cell(page, 'A2')).toHaveText('a dog and a dog');
  await expect(cell(page, 'A3')).toHaveText('dog');
  await expect(cell(page, 'A4')).toHaveText('dogegory');
  await expect(cell(page, 'A5')).toHaveText('CAT');

  // Within formulas, entire cells and regular expressions.
  await findText.fill('"(c)at"');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('"$1ow"');
  await dialog.getByRole('checkbox', { name: 'Search using regular expressions' }).check();
  await dialog.getByRole('checkbox', { name: 'Also search within formulas' }).check();
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(cell(page, 'A5')).toHaveText('COW');
  await findText.fill('dog');
  await dialog.getByRole('checkbox', { name: 'Match entire cell contents' }).check();
  await dialog.getByRole('checkbox', { name: 'Search using regular expressions' }).uncheck();
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('pup');
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.getByText('Replaced 2 instances of dog with pup')).toBeVisible();
  await expect(cell(page, 'A1')).toHaveText('pup');
  await expect(cell(page, 'A2')).toHaveText('a dog and a dog');

  await dialog.getByRole('button', { name: 'Done' }).click();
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

test('find and replace searches a specific range, or every sheet', async ({ page }) => {
  await newSpreadsheet(page);
  await column(page, ['x', 'x', 'x']);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('textbox', { name: 'Name box' }).fill('B5');
  await page.keyboard.press('Enter');
  await page.keyboard.type('x\n');

  await page.keyboard.press('ControlOrMeta+Shift+h');
  const dialog = page.getByRole('dialog', { name: 'Find and replace' });
  await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('x');
  // From B6 on Sheet2, the next match is on Sheet1, the search going round.
  await dialog.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Sheet1' })).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');

  await selectIn(dialog.getByRole('combobox', { name: 'Search' }), 'Specific range');
  await dialog.getByRole('textbox', { name: 'Range' }).fill('Sheet1!A2:A3');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('y');
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.getByText('Replaced 2 instances of x with y')).toBeVisible();
  await expect(cell(page, 'A1')).toHaveText('x');
  await expect(cell(page, 'A2')).toHaveText('y');

  await selectIn(dialog.getByRole('combobox', { name: 'Search' }), 'All sheets');
  await dialog.getByRole('button', { name: 'Replace all' }).click();
  await expect(dialog.getByText('Replaced 2 instances of x with y')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('tab', { name: 'Sheet2' }).click();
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
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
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

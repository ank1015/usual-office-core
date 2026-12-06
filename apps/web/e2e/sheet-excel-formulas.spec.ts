import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Formulas, as Excel for the web's (spec/reference/excel, 13, 14, 51, 52, 63, 64): its
// function menus, Insert Function and Function Arguments, Name Manager, Show Formulas and the
// calculation controls do what Excel's do.

import { expect, type Page, test } from '@playwright/test';

import { optionsOf, selectIn } from './ribbon.ts';

test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('tab', { name: 'Formulas' }).click();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function bar(page: Page) {
  return page.getByRole('textbox', { name: 'Cell input' });
}

function ribbon(page: Page) {
  return page.getByRole('toolbar', { name: 'Formulas tools' });
}

function menu(page: Page, name: string) {
  return page.getByRole('menu', { name, exact: true });
}

/** Types inputs into a column of cells, from the one given down. */
async function typeColumn(page: Page, from: string, inputs: string[]) {
  await cell(page, from).click();
  for (const input of inputs) await page.keyboard.type(`${input}\n`);
}

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

test('the ribbon has Excel’s Formulas controls, in its order', async ({ page }) => {
  await newSpreadsheet(page);
  const controls = ribbon(page).locator('button, input');
  const names = await controls.evaluateAll((all: HTMLElement[]) =>
    all.filter((el) => el.offsetParent !== null).map((el) => el.getAttribute('aria-label')),
  );
  expect(names).toEqual([
    'Insert Function',
    'AutoSum',
    'AutoSum options',
    'Financial',
    'Logical',
    'Text',
    'Date & Time',
    'Lookup & Reference',
    'Math & Trig',
    'More Functions',
    'Name Manager',
    'Show Formulas',
    'Calculation Options',
    'Calculation Options list',
    'Calculate Workbook',
    'Calculate Sheet',
  ]);
  await expect(ribbon(page).getByRole('group')).toHaveText([
    /Insert Function/,
    /Name Manager/,
    /Show Formulas/,
    /Calculation Options.*Calculate Workbook.*Calculate Sheet/,
  ]);
  // Its icons are the tab's own, drawn 20px.
  const icon = ribbon(page).getByRole('button', { name: 'Financial' }).locator('svg').first();
  await expect(icon).toHaveAttribute('width', '20');
  await expect(icon.locator('use')).toHaveAttribute('href', '/sheet/ribbon-formulas.svg#financial');
});

test('each category lists its functions A–Z, scrolling, and its commands start an edit', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await ribbon(page).getByRole('button', { name: 'Financial' }).click();
  const financial = menu(page, 'Financial');
  const financialNames = await financial.getByRole('menuitem').allTextContents();
  expect(financialNames.slice(0, 3)).toEqual(['ACCRINT', 'ACCRINTM', 'AMORLINC']);
  expect(financialNames.slice(0, -1)).toEqual(financialNames.slice(0, -1).toSorted());
  expect(financialNames).toEqual(
    expect.arrayContaining([
      'FV',
      'IPMT',
      'IRR',
      'NPER',
      'NPV',
      'PMT',
      'PV',
      'RATE',
      'XIRR',
      'YIELD',
    ]),
  );
  expect(financialNames.at(-1)).toBe('Insert Function...');
  await page.keyboard.press('Escape');

  await ribbon(page).getByRole('button', { name: 'Text' }).click();
  const text = menu(page, 'Text');
  const names = await text.getByRole('menuitem').allTextContents();
  const functions = names.slice(0, -1);
  expect(functions).toEqual(functions.toSorted());
  expect(functions).toEqual(expect.arrayContaining(['T', 'TEXTSPLIT', 'TEXTBEFORE']));
  // Longer than the window: it scrolls, as Excel's does (63).
  const scrolls = await text.evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(scrolls).toBe(true);
  await page.keyboard.press('Escape');

  // Array functions are Lookup & Reference's, as Excel lists them.
  await ribbon(page).getByRole('button', { name: 'Lookup & Reference' }).click();
  await expect(
    menu(page, 'Lookup & Reference').getByRole('menuitem', { name: 'XLOOKUP' }),
  ).toBeVisible();
  await expect(
    menu(page, 'Lookup & Reference').getByRole('menuitem', { name: 'UNIQUE' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await typeColumn(page, 'A1', ['3.14159']);
  await cell(page, 'B1').click();
  await ribbon(page).getByRole('button', { name: 'Math & Trig' }).click();
  await menu(page, 'Math & Trig').getByRole('menuitem', { name: 'ROUND', exact: true }).click();
  await expect(bar(page)).toHaveValue('=ROUND(');
  await expect(page.getByRole('tooltip', { name: 'ROUND help' })).toBeVisible();
  await page.keyboard.type('A1,2)\n');
  await expect(cell(page, 'B1')).toHaveText('3.14');
  await cell(page, 'B1').click();
  await expect(bar(page)).toHaveValue('=ROUND(A1,2)');
});

test('More Functions has Statistical, Engineering, Information and Compatibility', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await ribbon(page).getByRole('button', { name: 'More Functions' }).click();
  const more = menu(page, 'More Functions');
  await expect(more.getByRole('menuitem')).toHaveText([
    'Statistical',
    'Engineering',
    'Information',
    'Compatibility',
  ]);
  await more.getByRole('menuitem', { name: 'Compatibility' }).click();
  const compatibility = menu(page, 'Compatibility');
  await expect(compatibility.getByRole('menuitem', { name: 'STDEV', exact: true })).toBeVisible();
  await compatibility.getByRole('menuitem', { name: 'CEILING', exact: true }).click();
  await expect(bar(page)).toHaveValue('=CEILING(');
  await expect(page.getByRole('tooltip', { name: 'CEILING help' })).toBeVisible();
});

test('AutoSum sums the numbers above, and its menu has Excel’s items', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['4', '5', '6']);
  await cell(page, 'A4').click();
  await ribbon(page).getByRole('button', { name: 'AutoSum', exact: true }).click();
  await expect(bar(page)).toHaveValue('=SUM(A1:A3)');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A4')).toHaveText('15');

  await cell(page, 'B4').click();
  await ribbon(page).getByRole('button', { name: 'AutoSum options' }).click();
  const autoSum = menu(page, 'AutoSum');
  await expect(autoSum.getByRole('menuitem')).toHaveText(
    ['SumOption+=', 'Average', 'Count Numbers', 'Max', 'Min', 'More Functions...'].map((name) =>
      process.platform === 'darwin' ? name : name.replace('Option+', 'Alt+'),
    ),
  );
  await autoSum.getByRole('menuitem', { name: 'More Functions...' }).click();
  await expect(page.getByRole('dialog', { name: 'Insert function' })).toBeVisible();
});

test('Insert function finds a function by category or search; Next asks for its arguments', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['1', '2', '3']);
  await cell(page, 'C1').click();
  await ribbon(page).getByRole('button', { name: 'Insert Function' }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert function' });
  await expect(dialog.getByRole('heading', { name: 'Insert function' })).toBeVisible();
  const search = dialog.getByRole('searchbox', { name: 'Search for a function' });
  await expect(search).toBeFocused();
  const category = dialog.getByRole('combobox', { name: 'Select category' });
  await expect(category).toHaveText('Recently used');
  const list = dialog.getByRole('listbox', { name: 'Functions' });
  await expect(list.getByRole('option')).toHaveText(['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN']);
  await expect(list.getByRole('option', { name: 'SUM' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByText('SUM(number1, [number2], ...)')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
    'href',
    /support\.microsoft\.com/,
  );
  await expect(dialog.getByRole('link', { name: 'Give feedback' })).toBeVisible();

  // Its categories: Recently used, All, then each.
  expect(await optionsOf(category)).toEqual([
    'Recently used',
    'All',
    'Financial',
    'Date & Time',
    'Math & Trig',
    'Statistical',
    'Lookup & Reference',
    'Database',
    'Text',
    'Logical',
    'Information',
    'Engineering',
    'Compatibility',
  ]);
  await selectIn(category, 'Logical');
  await expect(category).toHaveText('Logical');
  await expect(list.getByRole('option').first()).toHaveText('AND');
  await list.getByRole('option', { name: 'IF', exact: true }).click();
  await expect(dialog.getByText('IF(logical_test, value_if_true, [value_if_false])')).toBeVisible();

  for (const name of ['SPLIT', 'ARRAYFORMULA']) {
    await search.fill(name);
    await expect(list.getByRole('option', { name, exact: true })).toHaveCount(0);
  }

  // A search lists what it finds, the function of that name first.
  await search.fill('round');
  await expect(category).toHaveText('Logical');
  await expect(list.getByRole('option').first()).toHaveText('ROUND');
  await search.press('ArrowDown');
  await expect(list.getByRole('option', { name: 'ROUNDDOWN' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await search.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(list.getByRole('option', { name: 'ROUND', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await search.fill('sum');
  await expect(list.getByRole('option').first()).toHaveText('SUM');

  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog).toBeHidden();
  const args = page.getByRole('dialog', { name: 'Function Arguments' });
  await expect(args.getByRole('heading', { name: 'SUM' })).toBeVisible();
  await args.getByRole('textbox', { name: 'Number1' }).fill('A1:A3');
  await expect(args.getByText('= {1,2,3}')).toBeVisible();
  await expect(args.getByText('The number or range of cells to add.')).toBeVisible();
  // Repeating arguments are extended with Add argument.
  await expect(args.getByRole('textbox', { name: 'Number3' })).toHaveCount(0);
  await args.getByRole('textbox', { name: 'Number2' }).fill('10');
  await args.getByRole('button', { name: 'Add argument' }).click();
  await expect(args.getByRole('textbox', { name: 'Number3' })).toBeVisible();
  await expect(args.getByLabel('Formula result')).toHaveText('16');
  await args.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'C1')).toHaveText('16');
  await expect(bar(page)).toHaveValue('=SUM(A1:A3,10)');

  // Back returns to the same function in the picker and leaves the cell as it was.
  await page.getByRole('button', { name: 'Insert function', exact: true }).click();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(args.getByRole('textbox', { name: 'Number1' })).toHaveValue('A1:A3');
  await args.getByRole('button', { name: 'Back' }).click();
  await expect(args).toBeHidden();
  await expect(dialog.getByRole('option', { name: 'SUM', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(cell(page, 'C1')).toHaveText('16');

  // Recently used now has SUM first.
  await ribbon(page).getByRole('button', { name: 'Insert Function' }).click();
  await expect(list.getByRole('option').first()).toHaveText('SUM');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Insert with preview starts editing the cell with the function', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  // The formula bar's fx opens the same dialog.
  await page.getByRole('button', { name: 'Insert function', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert function' });
  await dialog.getByRole('searchbox', { name: 'Search for a function' }).fill('len');
  await dialog.getByRole('button', { name: 'Insert with preview' }).click();
  await expect(dialog).toBeHidden();
  await expect(bar(page)).toHaveValue('=LEN(');
  await page.keyboard.type('"four")\n');
  await expect(cell(page, 'B2')).toHaveText('4');
});

test('Name Manager defines, lists, edits and deletes names', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['0.2', '100']);
  await cell(page, 'A1').click();
  await ribbon(page).getByRole('button', { name: 'Name Manager' }).click();
  const pane = page.getByRole('dialog', { name: 'Name Manager' });
  await expect(pane.getByText('Defined names appear here')).toBeVisible();
  await pane.getByRole('button', { name: 'Define Name...' }).click();

  const form = page.getByRole('form', { name: 'New Name' });
  const name = form.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  const refersTo = form.getByRole('textbox', { name: 'Refers to' });
  await expect(refersTo).toHaveValue('=Sheet1!$A$1');
  await name.fill('TaxRate');
  await form.getByRole('textbox', { name: 'Comment' }).fill('The tax rate');
  await expect(form.getByText('Currently, Scope cannot be edited', { exact: false })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save' })).not.toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await form.getByRole('button', { name: 'Save' }).click();

  const list = pane.getByRole('list', { name: 'Names' });
  const rate = list.getByRole('listitem', { name: 'TaxRate' });
  await expect(rate).toContainText('Sheet1! A1');
  const filter = pane.getByRole('searchbox', { name: 'Search names' });
  await filter.fill('other');
  await expect(rate).toHaveCount(0);
  await filter.clear();
  await cell(page, 'B1').click();
  await rate.getByRole('button', { name: /TaxRate Sheet1/ }).click();
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');

  await cell(page, 'B2').click();
  await page.keyboard.type('=A2*TaxRate\n');
  await expect(cell(page, 'B2')).toHaveText('20');

  // The formula's suggestions list the name, with its comment, beside the functions.
  await cell(page, 'C2').click();
  await page.keyboard.type('=A2*tax');
  const suggestions = page.getByRole('listbox', { name: 'Suggestions' });
  const offered = suggestions.getByRole('option', { name: 'TaxRate' });
  await expect(offered).toContainText('The tax rate');
  await offered.dispatchEvent('pointerdown');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('=A2*TaxRate');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'C2')).toHaveText('20');

  // Refers to's range is picked by selecting cells while it has the keyboard.
  await rate.hover();
  await rate.getByRole('button', { name: 'Edit TaxRate' }).click();
  const edit = page.getByRole('form', { name: 'Edit Name' });
  await edit.getByRole('textbox', { name: 'Refers to' }).click();
  await cell(page, 'A2').click();
  await expect(edit.getByRole('textbox', { name: 'Refers to' })).toHaveValue('=Sheet1!$A$2');
  await edit.getByRole('textbox', { name: 'Name' }).fill('Base');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(list.getByRole('listitem', { name: 'Base' })).toContainText('Sheet1! A2');
  // Renaming a name rewrites the formulas using it.
  await cell(page, 'B2').click();
  await expect(bar(page)).toHaveValue('=A2*Base');
  await expect(cell(page, 'B2')).toHaveText('10000');

  // A name may start with a backslash, as Excel's may.
  await pane.getByRole('button', { name: 'New' }).click();
  await form.getByRole('textbox', { name: 'Name' }).fill('\\Tax');
  await form.getByRole('textbox', { name: 'Refers to' }).fill('=5');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(list.getByRole('listitem', { name: '\\Tax' })).toContainText('=5');

  // A name Excel would refuse is not saved, and says why.
  await pane.getByRole('button', { name: 'New' }).click();
  await form.getByRole('textbox', { name: 'Name' }).fill('A1');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toHaveText(/Verify that the name starts with a letter/);
  await expect(form.getByRole('textbox', { name: 'Name' })).toHaveAttribute('aria-invalid', 'true');
  await expect(form.getByRole('textbox', { name: 'Name' })).toHaveCSS(
    'border-bottom-color',
    'rgb(197, 15, 31)',
  );
  await form.getByRole('textbox', { name: 'Name' }).fill('ValidName');
  await expect(form.getByRole('alert')).toHaveCount(0);
  await form.getByRole('button', { name: 'Cancel' }).click();

  const base = list.getByRole('listitem', { name: 'Base' });
  await base.hover();
  await base.getByRole('button', { name: 'More options for Base' }).click();
  await menu(page, 'Base options').getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete name' });
  await expect(base).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(base).toHaveCount(0);
  await list.getByRole('listitem', { name: '\\Tax' }).hover();
  await list.getByRole('button', { name: 'More options for \\Tax' }).click();
  await menu(page, '\\Tax options').getByRole('menuitem', { name: 'Delete' }).click();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(pane.getByText('Defined names appear here')).toBeVisible();
  await pane.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toBeHidden();
});

test('a name with relative references reads from the cell using it', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['10', '20', '30']);
  // Defined from B2 as =A2: the cell to the left.
  await cell(page, 'B2').click();
  await page.keyboard.press(`${mod}+F3`);
  const pane = page.getByRole('dialog', { name: 'Name Manager' });
  await pane.getByRole('button', { name: 'Define Name...' }).click();
  const form = page.getByRole('form', { name: 'New Name' });
  await form.getByRole('textbox', { name: 'Name' }).fill('Prior');
  await form.getByRole('textbox', { name: 'Refers to' }).fill('=A2');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(pane.getByRole('listitem', { name: 'Prior' })).toContainText('Sheet1! A2');

  await cell(page, 'B3').click();
  await page.keyboard.type('=Prior*2\n');
  await expect(cell(page, 'B3')).toHaveText('60');
  await cell(page, 'B1').click();
  await page.keyboard.type('=Prior\n');
  await expect(cell(page, 'B1')).toHaveText('10');
  // Read from the active cell, the pane shows where it points from there.
  await cell(page, 'B1').click();
  await expect(pane.getByRole('listitem', { name: 'Prior' })).toContainText('Sheet1! A1');
});

test('Show Formulas shows formulas in their cells, and again their values', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['2', '=A1*21']);
  const show = ribbon(page).getByRole('button', { name: 'Show Formulas' });
  await expect(show).toHaveAttribute('aria-pressed', 'false');
  await show.click();
  await expect(show).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, 'A2')).toHaveText('=A1*21');
  await page.keyboard.press('Control+Backquote');
  await expect(show).toHaveAttribute('aria-pressed', 'false');
  await expect(cell(page, 'A2')).toHaveText('42');
});

test('Calculation Options chooses when formulas are worked out; F9 and Shift+F9 calculate', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['1', '=A1*10']);
  const options = ribbon(page).getByRole('combobox', { name: 'Calculation Options' });
  await expect(options).toHaveValue('Automatic');
  await options.click();
  const list = menu(page, 'Calculation Options');
  await expect(list.getByRole('menuitemradio')).toHaveText([
    'Automatic',
    'Automatic Except for Data Tables',
    'Manual',
  ]);
  await expect(list.getByRole('menuitemradio', { name: 'Automatic', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await list.getByRole('menuitemradio', { name: 'Manual' }).click();
  await expect(options).toHaveValue('Manual');

  // In Manual, a change is worked out only when asked.
  await typeColumn(page, 'A1', ['2']);
  await expect(cell(page, 'A2')).toHaveText('10');
  await ribbon(page).getByRole('button', { name: 'Calculate Workbook' }).click();
  await expect(cell(page, 'A2')).toHaveText('20');
  await typeColumn(page, 'A1', ['3']);
  await page.keyboard.press('F9');
  await expect(cell(page, 'A2')).toHaveText('30');
  await typeColumn(page, 'A1', ['4']);
  await page.keyboard.press('Shift+F9');
  await expect(cell(page, 'A2')).toHaveText('40');
  await typeColumn(page, 'A1', ['5']);
  await ribbon(page).getByRole('button', { name: 'Calculate Sheet' }).click();
  await expect(cell(page, 'A2')).toHaveText('50');

  // Back to Automatic, what was left is worked out.
  await typeColumn(page, 'A1', ['6']);
  await options.click();
  await list.getByRole('menuitemradio', { name: 'Automatic', exact: true }).click();
  await expect(options).toHaveValue('Automatic');
  await expect(cell(page, 'A2')).toHaveText('60');
});

test('the shortcuts open Insert Function and Name Manager', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.press('Shift+F3');
  const dialog = page.getByRole('dialog', { name: 'Insert function' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press(`${mod}+F3`);
  await expect(page.getByRole('dialog', { name: 'Name Manager' })).toBeVisible();
});

test('Function Arguments takes a range picked on the grid into the box with the keyboard', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['1', '2', '3']);
  await typeColumn(page, 'B1', ['10']);
  await cell(page, 'C1').click();
  await ribbon(page).getByRole('button', { name: 'Insert Function' }).click();
  await page
    .getByRole('dialog', { name: 'Insert function' })
    .getByRole('button', { name: 'Next' })
    .click();
  const args = page.getByRole('dialog', { name: 'Function Arguments' });
  const first = args.getByRole('textbox', { name: 'Number1' });
  await args.getByRole('button', { name: 'Select range for Number1' }).click();

  // Dragged over A1:A3, the box takes the range, and the keyboard is back in it.
  const from = await cell(page, 'A1').boundingBox();
  const to = await cell(page, 'A3').boundingBox();
  if (from === null || to === null) throw new Error('Not drawn');
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect(first).toHaveValue('A1:A3');
  await expect(first).toBeFocused();
  await expect(args).toBeVisible();
  await expect(args.getByText('= {1,2,3}')).toBeVisible();

  // A click on a cell, for the next box.
  const second = args.getByRole('textbox', { name: 'Number2' });
  await second.click();
  await cell(page, 'B1').click();
  await expect(second).toHaveValue('B1');
  await expect(first).toHaveValue('A1:A3');
  await expect(args.getByLabel('Formula result')).toHaveText('16');

  // Once another control has the keyboard, a click on the grid picks for no box.
  await args.getByRole('link', { name: 'Learn more' }).focus();
  await cell(page, 'D5').click();
  await expect(second).toHaveValue('B1');

  await args.getByRole('button', { name: 'OK' }).click();
  await expect(args).toBeHidden();
  await expect(cell(page, 'C1')).toHaveText('16');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('C1');
  await expect(bar(page)).toHaveValue('=SUM(A1:A3,B1)');
});

test('the empty Name Box offers guidance and opens Name Manager', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Named ranges' }).click();
  const named = menu(page, 'Named ranges');
  await expect(named.getByText(/Create a named range by selecting the range/)).toBeVisible();
  await named.getByRole('menuitem', { name: 'Manage…' }).click();
  await expect(page.getByRole('dialog', { name: 'Name Manager' })).toBeVisible();
});

test('[SHEETS-FORMULA-037] all TEXTSPLIT arguments fit or can be scrolled into view', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await ribbon(page).getByRole('button', { name: 'Insert Function' }).click();
  const picker = page.getByRole('dialog', { name: 'Insert function' });
  await picker.getByRole('searchbox').fill('TEXTSPLIT');
  await picker.getByRole('button', { name: 'Next' }).click();
  const args = page.getByRole('dialog', { name: 'Function Arguments' });
  await expect(args.getByRole('textbox', { name: 'Match_mode' })).toBeInViewport({ ratio: 1 });
  await expect(args.getByRole('textbox', { name: 'Pad_with' })).toBeInViewport({ ratio: 1 });
  await expect(args.getByText('Formula result =', { exact: true })).toBeInViewport();

  await page.setViewportSize({ width: 1000, height: 520 });
  // Short, the boxes scroll under the description, each row its full height: none overlap.
  const tops = await args.locator('.x-function-about, .x-argument').evaluateAll((all) =>
    all.map((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return { top, bottom };
    }),
  );
  for (const [i, box] of tops.entries()) {
    const next = tops[i + 1];
    if (next) expect(next.top).toBeGreaterThanOrEqual(box.bottom);
  }
  for (const [name, input] of [
    ['Text', '"oneXtwo;three"'],
    ['Col_delimiter', '"x"'],
    ['Row_delimiter', '";"'],
    ['Ignore_empty', 'TRUE'],
    ['Match_mode', '1'],
    ['Pad_with', '"pad"'],
  ] as const) {
    await args.getByRole('textbox', { name, exact: true }).fill(input);
  }
  const pad = args.getByRole('textbox', { name: 'Pad_with' });
  await pad.scrollIntoViewIfNeeded();
  await expect(pad).toBeInViewport({ ratio: 1 });
  await expect(args.getByRole('button', { name: 'OK' })).toBeInViewport({ ratio: 1 });
  await args.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'B1')).toHaveText('two');
  await expect(cell(page, 'B2')).toHaveText('pad');
});

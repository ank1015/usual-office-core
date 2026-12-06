import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Editing formulas as in Sheets: coloured references, suggestions, function help, pointing at
// cells, F4, the Functions (Σ) menu, and showing formulas.

import { expect, type Page, test } from '@playwright/test';

import { convertToTable } from './ribbon.ts';

// Excel's reference window, where Home shows all its groups (spec/reference/excel).
test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function bar(page: Page) {
  return page.getByRole('textbox', { name: 'Cell input' });
}

function suggestions(page: Page) {
  return page.getByRole('listbox', { name: 'Suggestions' });
}

/** Types inputs into a column of cells, from the one given down. */
async function typeColumn(page: Page, from: string, inputs: string[]) {
  await cell(page, from).click();
  for (const input of inputs) await page.keyboard.type(`${input}\n`);
}

const BLUE = 'rgb(43, 98, 200)';

test('Option+Enter inserts a newline and wraps the cell', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('first');
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.type('second');
  await expect(bar(page)).toHaveValue('first\nsecond');
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A1')).toHaveText('first second');
  await expect(cell(page, 'A2')).toHaveAttribute('aria-selected', 'true');
  expect((await cell(page, 'A1').boundingBox())?.height ?? 0).toBeGreaterThan(
    (await cell(page, 'A2').boundingBox())?.height ?? 0,
  );
});

test('F2 switches point and edit mode and the status bar follows', async ({ page }) => {
  await newSpreadsheet(page);
  const mode = page.getByLabel('Cell mode');
  await expect(mode).toHaveText('Ready');
  await cell(page, 'C2').click();
  await page.keyboard.type('=A1+');
  await expect(mode).toHaveText('Enter');
  await page.keyboard.press('F2');
  await expect(mode).toHaveText('Edit');
  await page.keyboard.press('ArrowLeft');
  await expect(bar(page)).toHaveValue('=A1+');
  await page.keyboard.press('End');
  await page.keyboard.press('F2');
  await page.keyboard.press('ArrowLeft');
  await expect(mode).toHaveText('Point');
  await expect(bar(page)).toHaveValue('=A1+B2');
  await page.keyboard.press('F2');
  await expect(mode).toHaveText('Edit');
  await page.keyboard.press('F2');
  await expect(mode).toHaveText('Point');
  await page.keyboard.press('F2');
  await page.keyboard.press('ArrowLeft');
  await expect(mode).toHaveText('Edit');
  await expect(bar(page)).toHaveValue('=A1+B2');
  await page.keyboard.press('Escape');
  await expect(mode).toHaveText('Ready');
});

test('Ctrl+Enter fills a selection with translated formulas as one change', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['10', '20', '30']);
  await cell(page, 'B1').click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.type('=A1+$A$1');
  await page.keyboard.press('Control+Enter');
  for (const [address, value] of [
    ['B1', '20'],
    ['B2', '30'],
    ['B3', '40'],
  ] as const) {
    await expect(cell(page, address)).toHaveText(value);
    await expect(cell(page, address)).toHaveAttribute('aria-selected', 'true');
  }
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cell(page, 'B3')).toBeEmpty();
  await expect(cell(page, 'B1')).toBeEmpty();
});

test('text AutoComplete uses a unique prefix from the same column above or below', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['Apple']);
  await typeColumn(page, 'A4', ['Pearl']);
  await typeColumn(page, 'A5', ['Peach']);
  await cell(page, 'A2').click();
  await page.keyboard.type('a');
  await expect(bar(page)).toHaveValue('Apple');
  await expect
    .poll(() => bar(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart))
    .toBe(1);
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A2')).toHaveText('Apple');
  await page.keyboard.type('pe');
  await expect(bar(page)).toHaveValue('pe');
  await page.keyboard.type('ar');
  await expect(bar(page)).toHaveValue('Pearl');
  await page.keyboard.press('Escape');
  await cell(page, 'B2').click();
  await page.keyboard.type('A');
  await expect(bar(page)).toHaveValue('A');
});

test('reference corners resize and borders move the range while keeping its absolute markers', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'F2').click();
  await page.keyboard.type('=SUM($B$2:C3)');
  const outline = page.getByRole('img', { name: 'Reference $B$2:C3' });
  const corner = await outline.locator('[data-corner=se]').boundingBox();
  const target = await cell(page, 'D4').boundingBox();
  if (!corner || !target) throw new Error('Reference handle is missing');
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(bar(page)).toHaveValue('=SUM($B$2:D4)');
  const resized = page.getByRole('img', { name: 'Reference $B$2:D4' });
  const edge = await resized.locator('.formula-range-edge.w').boundingBox();
  if (!edge) throw new Error('Reference border is missing');
  const x = edge.x + edge.width / 2;
  const y = edge.y + edge.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + target.width, y + target.height, { steps: 4 });
  await page.mouse.up();
  await expect(bar(page)).toHaveValue('=SUM($C$3:E5)');
  await expect(page.getByRole('img', { name: 'Reference $C$3:E5' })).toBeVisible();
});

test('a formula’s references are coloured, and their cells outlined in the same colour', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'B4', ['1200', '450', '120', '60', '400']);
  await cell(page, 'B9').click();
  await page.keyboard.type('=SUM(B4:B8)+A1');

  const b9 = cell(page, 'B9');
  await expect(b9.getByText('B4:B8')).toHaveCSS('color', BLUE);
  const a1Color = await b9
    .getByText('A1', { exact: true })
    .evaluate((el) => getComputedStyle(el).color);
  expect(a1Color).not.toBe(BLUE);

  // The range's outline covers B4 to B8, in its colour.
  const outline = page.getByRole('img', { name: 'Reference B4:B8' });
  await expect(outline).toHaveCSS('border-top-color', BLUE);
  const box = await outline.boundingBox();
  const b4 = await cell(page, 'B4').boundingBox();
  const b8 = await cell(page, 'B8').boundingBox();
  if (!box || !b4 || !b8) throw new Error('Not shown');
  expect(Math.abs(box.x - b4.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y - b4.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y + box.height - (b8.y + b8.height))).toBeLessThanOrEqual(1);
  await expect(page.getByRole('img', { name: 'Reference A1' })).toBeVisible();

  // The formula bar shows the same colours: the reference is shown there and in the cell.
  const shown = page.getByText('B4:B8', { exact: true });
  await expect(shown).toHaveCount(2);
  for (const element of await shown.all()) await expect(element).toHaveCSS('color', BLUE);

  await page.keyboard.press('Enter');
  await expect(b9).toHaveText('2230');
  await expect(page.getByRole('img', { name: /^Reference/ })).toHaveCount(0);
});

test('typing a function’s name suggests functions; Tab or Enter puts the chosen one in', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.type('=su');
  const list = suggestions(page);
  await expect(list).toBeVisible();
  await expect(list.getByRole('option').first()).toHaveAccessibleName('SUBSTITUTE');
  await expect(list.getByRole('option').nth(1)).toHaveAccessibleName('SUBTOTAL');
  await expect(list.getByRole('option').first().locator('svg')).toBeVisible();
  await page.keyboard.type('m');
  await expect(list.getByRole('option').first()).toHaveAccessibleName('SUM');
  await expect(list.getByRole('option', { name: 'SUM', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Tab');
  await expect(bar(page)).toHaveValue('=SUM(');
  await expect(list).toBeHidden();
  await page.keyboard.press('Escape');

  // The arrows choose; Enter puts the chosen one in.
  await cell(page, 'A2').click();
  await page.keyboard.type('=cou');
  const options = list.getByRole('option');
  expect(await options.count()).toBeGreaterThan(1);
  const second = (await options.nth(1).getAttribute('aria-label')) ?? '';
  expect(second.startsWith('COU')).toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('Enter');
  await expect(bar(page)).toHaveValue(`=${second}(`);
  // Still editing: the formula goes on.
  await page.keyboard.type('1,2)\n');
  await expect(cell(page, 'A2')).toHaveText('2');
});

test('inside a function’s parentheses, its help shows the argument being typed', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.type('=SUM(');
  const help = page.getByRole('tooltip', { name: 'SUM help' });
  await expect(help).toBeVisible();
  await expect(help.locator('b')).toHaveText('number1');
  await expect(help.getByRole('link', { name: 'SUM', exact: true })).toHaveAttribute('href', /SUM/);
  await expect(help).toContainText('=SUM(A1:A3)');
  await expect(help).toContainText('Adds all the numbers in a range of cells.');

  await page.keyboard.type('1,');
  await expect(help.locator('b')).toHaveText('[number2]');

  // Collapsed, it shows only the syntax, and stays so.
  await help.getByRole('button', { name: 'Collapse function help' }).click();
  await expect(help).not.toContainText('Adds all the numbers');
  await expect(bar(page)).toBeFocused();
  await page.keyboard.type('2)+ROUND(');
  const round = page.getByRole('tooltip', { name: 'ROUND help' });
  await expect(round).toBeVisible();
  await expect(round.locator('p')).toHaveCount(0);
  await round.getByRole('button', { name: 'Expand function help' }).click();
  await expect(round.getByText('Description')).toBeVisible();

  // Outside any call, there is no help.
  await page.keyboard.type('2.5)');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A1')).toHaveText('6');
});

test('clicking and dragging over cells puts their reference into the formula', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'B1', ['1', '2', '3']);
  await cell(page, 'A5').click();
  await page.keyboard.type('=SUM(');
  await cell(page, 'B1').click();
  await expect(bar(page)).toHaveValue('=SUM(B1');
  // Another click replaces the reference just put.
  await cell(page, 'B2').click();
  await expect(bar(page)).toHaveValue('=SUM(B2');
  // Dragging puts a range.
  await cell(page, 'B1').hover();
  await page.mouse.down();
  await cell(page, 'B3').hover();
  await page.mouse.up();
  await expect(bar(page)).toHaveValue('=SUM(B1:B3');
  await expect(page.getByRole('img', { name: 'Reference B1:B3' })).toBeVisible();
  // A column header puts the whole column.
  await page.keyboard.type(',');
  await page.getByRole('columnheader', { name: 'C', exact: true }).click();
  await expect(bar(page)).toHaveValue('=SUM(B1:B3,C:C');

  // Enter puts it, closed, into the cell where editing began.
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A5')).toHaveText('6');
  await expect(cell(page, 'A6')).toHaveAttribute('aria-selected', 'true');
  await cell(page, 'A5').click();
  await expect(bar(page)).toHaveValue('=SUM(B1:B3,C:C)');
});

test('the arrow keys point at cells while a reference can go there', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'B1', ['1', '2', '3', '4']);
  await cell(page, 'C1').click();
  await page.keyboard.type('=');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect(bar(page)).toHaveValue('=B3');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(bar(page)).toHaveValue('=B3:B4');
  await page.keyboard.type('+');
  // From the cell being edited again.
  await page.keyboard.press('ArrowLeft');
  await expect(bar(page)).toHaveValue('=B3:B4+B1');
  // After a number, the arrows move the caret.
  await page.keyboard.type('*2');
  await page.keyboard.press('ArrowLeft');
  await expect(bar(page)).toHaveValue('=B3:B4+B1*2');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'C1')).toHaveText('#VALUE!');
  await expect(cell(page, 'C2')).toHaveAttribute('aria-selected', 'true');
});

test('pointing at another sheet’s cells puts their sheet in the reference', async ({ page }) => {
  await newSpreadsheet(page);
  const tabs = page.getByRole('tablist', { name: 'Documents' });
  await addGrid(page);
  await expect(tabs.getByRole('tab', { name: 'Sheet2', selected: true })).toBeVisible();
  await typeColumn(page, 'B2', ['21']);
  await tabs.getByRole('tab', { name: 'Sheet1' }).click();

  await cell(page, 'A1').click();
  await page.keyboard.type('=2*');
  await tabs.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(tabs.getByRole('tab', { name: 'Sheet2', selected: true })).toBeVisible();
  await expect(bar(page)).toHaveValue('=2*');
  await cell(page, 'B2').click();
  await expect(bar(page)).toHaveValue('=2*Sheet2!B2');
  await expect(page.getByRole('img', { name: 'Reference Sheet2!B2' })).toBeVisible();

  // Enter goes back to the cell where editing began, and puts the formula there.
  await page.keyboard.press('Enter');
  await expect(tabs.getByRole('tab', { name: 'Sheet1', selected: true })).toBeVisible();
  await expect(cell(page, 'A1')).toHaveText('42');
  await expect(cell(page, 'A2')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'B2')).toHaveText('');
});

test('F4 cycles the reference at the caret between relative and absolute', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('=A1+B2');
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('F4');
    seen.push(await bar(page).inputValue());
  }
  expect(seen).toEqual(['=A1+$B$2', '=A1+B$2', '=A1+$B2', '=A1+B2']);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('F4');
  await expect(bar(page)).toHaveValue('=$A$1+B2');
});

test('AutoSum’s menu starts a formula, proposing the numbers above', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'B1', ['Planned', '1200', '450', '120']);
  await cell(page, 'B5').click();
  const autoSum = page.getByRole('button', { name: 'AutoSum options' });
  await autoSum.click();
  const menu = page.getByRole('menu', { name: 'AutoSum' });
  await expect(menu.getByRole('menuitem')).toHaveText(
    [
      'SumOption+=',
      'Average',
      'Count Numbers',
      'Max',
      'Min',
      'Add',
      'Minus',
      'Multiply',
      'Divide',
      'More Functions...',
    ].map((name) => (process.platform === 'darwin' ? name : name.replace('Option+', 'Alt+'))),
  );
  await menu.getByRole('menuitem', { name: 'Sum', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(bar(page)).toHaveValue('=SUM(B2:B4)');
  await expect(page.getByRole('img', { name: 'Reference B2:B4' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(cell(page, 'B5')).toHaveText('1770');

  // Numbers to the left, when there are none above.
  await typeColumn(page, 'D7', ['5']);
  await cell(page, 'E7').click();
  await autoSum.click();
  await menu.getByRole('menuitem', { name: 'Max', exact: true }).click();
  await expect(bar(page)).toHaveValue('=MAX(D7)');
  await page.keyboard.press('Escape');

  // A category, on Formulas, lists its functions; choosing one starts it in the cell.
  await cell(page, 'F1').click();
  await page.getByRole('tab', { name: 'Formulas' }).click();
  await page.getByRole('button', { name: 'Math & Trig', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Math & Trig' })
    .getByRole('menuitem', { name: 'ABS', exact: true })
    .click();
  await expect(bar(page)).toHaveValue('=ABS(');
  await expect(page.getByRole('tooltip', { name: 'ABS help' })).toBeVisible();
  await page.keyboard.type('-3)\n');
  await expect(cell(page, 'F1')).toHaveText('3');
  await cell(page, 'F1').click();
  await expect(bar(page)).toHaveValue('=ABS(-3)');
});

test('editing in the formula bar shows the colours and suggestions there', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['2', '=A1*21']);
  await cell(page, 'A2').click();
  await bar(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('+rou');
  const shown = page.getByText('A1', { exact: true });
  await expect(shown).toHaveCount(2);
  for (const element of await shown.all()) await expect(element).toHaveCSS('color', BLUE);
  await expect(suggestions(page).getByRole('option', { name: 'ROUND', exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.type('0.4');
  await expect(bar(page)).toHaveValue('=A1*21+ROUND(0.4');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A2')).toHaveText('42');
});

test('Ctrl+` shows formulas in their cells, and again their values', async ({ page }) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'A1', ['2', '=A1*21', 'text']);
  await page.keyboard.press('Control+Backquote');
  await expect(cell(page, 'A2')).toHaveText('=A1*21');
  await expect(cell(page, 'A1')).toHaveText('2');
  await expect(cell(page, 'A3')).toHaveText('text');
  await page.keyboard.press('Control+Backquote');
  await expect(cell(page, 'A2')).toHaveText('42');
});

test('suggestions sort alphabetically and scroll to the keyboard selection', async ({ page }) => {
  await newSpreadsheet(page);
  const list = suggestions(page);
  await page.keyboard.type('=S');
  const options = list.getByRole('option');
  const names = await options.evaluateAll((items) =>
    items.map((item) => item.getAttribute('aria-label') ?? ''),
  );
  expect(names.length).toBeGreaterThan(7);
  expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b)));
  await page.keyboard.press('ArrowUp');
  await expect(options.last()).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await page.keyboard.type('=SU');
  await page.keyboard.press('Tab');
  await expect(bar(page)).toHaveValue('=SUBSTITUTE(');
});

test('table references are coloured and outline the part of the table they name; its columns are suggested', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  for (const row of [
    ['Region', 'Units'],
    ['east', '10'],
    ['west', '20'],
  ]) {
    await page.keyboard.type(row[0] ?? '');
    await page.keyboard.press('Tab');
    await page.keyboard.type(`${row[1] ?? ''}\n`);
  }
  await cell(page, 'C3').click();
  await convertToTable(page);
  await expect(page.getByRole('tab', { name: 'Table Design', exact: true })).toBeVisible();

  await cell(page, 'E2').click();
  await page.keyboard.type('=SUM(Tab');
  const list = suggestions(page);
  await expect(list.getByRole('option', { name: 'Table1', exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.type('[');
  await expect(bar(page)).toHaveValue('=SUM(Table1[');
  await expect(list.getByRole('option')).toHaveText([/^Region/, /^Units/]);
  await page.keyboard.type('U');
  await page.keyboard.press('Tab');
  await expect(bar(page)).toHaveValue('=SUM(Table1[Units]');

  // Coloured as a reference, and its cells outlined: the column's data, C3 to C4.
  const e2 = cell(page, 'E2');
  await expect(e2.getByText('Table1[Units]')).toHaveCSS('color', BLUE);
  const outline = page.getByRole('img', { name: 'Reference Table1[Units]' });
  await expect(outline).toHaveCSS('border-top-color', BLUE);
  const box = await outline.boundingBox();
  const c3 = await cell(page, 'C3').boundingBox();
  const c4 = await cell(page, 'C4').boundingBox();
  if (!box || !c3 || !c4) throw new Error('Not shown');
  expect(Math.abs(box.x - c3.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y - c3.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.y + box.height - (c4.y + c4.height))).toBeLessThanOrEqual(1);
  await page.keyboard.type(')+ROWS(Table1[#All])');
  await expect(page.getByRole('img', { name: 'Reference Table1[#All]' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(e2).toHaveText('33');
  await expect(page.getByRole('img', { name: /^Reference/ })).toHaveCount(0);
});

test('typed in the cell, the caret shows in the cell where it is; typed in the bar, only there', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'A1').click();
  await page.keyboard.type('Hello world');
  const caret = cell(page, 'A1').locator('.grid-editor-caret i');
  const text = cell(page, 'A1').locator('.grid-editor > span').first();
  await expect(caret).toBeVisible();
  // At the end of the text, then where the arrows put it.
  const left = async () => (await caret.boundingBox())?.x ?? Number.NaN;
  const box = await text.boundingBox();
  const end = (box?.x ?? 0) + (box?.width ?? 0);
  expect(Math.abs((await left()) - end)).toBeLessThan(1.5);
  // Clear of the last letter, or it is lost in it.
  expect(await left()).toBeGreaterThanOrEqual(end + 0.5);
  await page.keyboard.press('Enter');
  await cell(page, 'A1').click();
  await page.keyboard.press('F2');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  const at5 = await text.evaluate((span) => {
    const range = document.createRange();
    const node = span.firstChild ?? span;
    range.setStart(node, 5);
    range.setEnd(node, 5);
    return range.getBoundingClientRect().left;
  });
  expect(Math.abs((await left()) - at5)).toBeLessThan(1.5);
  await page.keyboard.press('Escape');

  // In the formula bar the caret is the bar's own: the cell shows the text without one.
  await cell(page, 'B2').click();
  await bar(page).click();
  await page.keyboard.type('abc');
  await expect(cell(page, 'B2').locator('.grid-editor')).toHaveText('abc');
  await expect(cell(page, 'B2').locator('.grid-editor-caret')).toHaveCount(0);
});

test('[SHEETS-FORMULA-009] reports an active circular reference and clears it when repaired', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'D4', ['=D4+1']);
  await expect(cell(page, 'D4')).toHaveText('0');
  const warning = page.getByText('Circular References: D4', { exact: true });
  await expect(warning).toHaveRole('status');
  await expect(warning).toBeVisible();
  // SHEETS-CLIP-004: the paste hint and circular warning can share the status bar.
  await cell(page, 'D4').click();
  await bar(page).evaluate((input) =>
    input.dispatchEvent(
      new ClipboardEvent('copy', {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await expect(
    page.getByText('Select destination and press ENTER or choose Paste', { exact: true }),
  ).toBeVisible();
  await expect(warning).toBeVisible();
  await page.keyboard.press('Escape');
  await typeColumn(page, 'D4', ['7']);
  await expect(cell(page, 'D4')).toHaveText('7');
  await expect(warning).toHaveCount(0);
});

test('[SHEETS-FORMULA-010] outlines blocked and successful spills and shows the anchor formula', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeColumn(page, 'E3', ['x']);
  await typeColumn(page, 'E2', ['=SEQUENCE(3)']);
  await cell(page, 'E2').click();
  const error = cell(page, 'E2').getByText('#SPILL!', { exact: true });
  await expect(error).toBeVisible();
  await expect
    .poll(() => error.evaluate((label) => label.scrollWidth <= label.clientWidth))
    .toBe(true);
  await expect(page.getByRole('img', { name: 'Blocked spill range E2:E4' })).toHaveCSS(
    'border-top-style',
    'dashed',
  );
  const errorChecking = cell(page, 'E2').getByRole('button', { name: 'Error checking' });
  await errorChecking.click();
  await expect(cell(page, 'E2').getByRole('status')).toHaveText('#SPILL!');
  await errorChecking.press('Escape');
  await expect(cell(page, 'E2').getByRole('status')).toHaveCount(0);
  await cell(page, 'E3').click();
  await page.keyboard.press('Delete');
  await expect(cell(page, 'E3')).toHaveText('2');
  await expect(cell(page, 'E4')).toHaveText('3');
  await expect(page.getByRole('img', { name: 'Spill range E2:E4' })).toHaveCSS(
    'border-top-style',
    'solid',
  );
  await expect(bar(page)).toHaveValue('=SEQUENCE(3)');
  // Greyed, as Excel's (formula-entry 063).
  await expect(bar(page)).toHaveCSS('color', 'rgb(189, 189, 189)');
  await expect(bar(page)).not.toBeEditable();
  await bar(page).click();
  await page.keyboard.press('Control+;');
  await expect(page.getByRole('dialog', { name: 'Date picker' })).toHaveCount(0);
  await expect(bar(page)).toHaveValue('=SEQUENCE(3)');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'E4')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'F4')).toHaveAttribute('aria-selected', 'true');
  await cell(page, 'F3').click();
  await expect(page.getByRole('img', { name: 'Spill range E2:E4' })).toHaveCount(0);
});

test('autocomplete inserts a LAMBDA helper from the function catalog', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('=makearr');
  await expect(
    suggestions(page).getByRole('option', { name: 'MAKEARRAY', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(bar(page)).toHaveValue('=MAKEARRAY(');
  await page.keyboard.type('2,2,LAMBDA(i,j,i*j))\n');
  await expect(cell(page, 'B2')).toHaveText('4');
});

test('autocomplete keeps a long description to one line, ending in an ellipsis', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'A1').click();
  await page.keyboard.type('=TEXT');
  const selected = suggestions(page).getByRole('option', { name: 'TEXT', exact: true });
  await expect(selected).toHaveAttribute('aria-selected', 'true');
  const about = 'Converts a number into text according to a specified format.';
  const description = selected.getByText(about);
  await expect(description).toBeVisible();
  // Cut, as Excel's is, with "…" from a font that has it, and in full on hover.
  await expect(description).toHaveAttribute('title', about);
  const shown = await description.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      cut: el.scrollWidth > el.clientWidth,
      overflow: style.textOverflow,
      wrap: style.whiteSpace,
      font: style.fontFamily.split(',')[0],
      height: el.getBoundingClientRect().height,
    };
  });
  expect(shown).toMatchObject({ cut: true, overflow: 'ellipsis', wrap: 'nowrap' });
  expect(shown.font).toContain('UI Ellipsis');
  expect(shown.height).toBeLessThan(20);
});

test('[SHEETS-FORMULA-037] the help lists every argument and highlights the one being typed', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'A1').click();
  await page.keyboard.type('=TEXTSPLIT(B1,');
  const help = page.getByRole('tooltip', { name: 'TEXTSPLIT help' });
  const rows = help.locator('.formula-help-arguments > div');
  await expect(rows.locator('dt')).toHaveText([
    'text',
    'col_delimiter',
    '[row_delimiter]',
    '[ignore_empty]',
    '[match_mode]',
    '[pad_with]',
  ]);
  const current = help.locator('.formula-help-arguments [data-current]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText('col_delimiter');
  await expect(current).toContainText('where the text splits into columns');

  await page.keyboard.type('"x",');
  await expect(current).toContainText('row_delimiter');
  await expect(current).toContainText('where the text splits into rows');
  await page.keyboard.type('";",TRUE,1,');
  await expect(current).toContainText('pad_with');
  await expect(current).toContainText('#N/A');
});

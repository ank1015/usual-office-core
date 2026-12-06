import { expect, type Page, test } from '@playwright/test';
import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box' });
const input = (page: Page) => page.getByRole('textbox', { name: 'Cell input' });
const cell = (page: Page, name: string) => page.getByRole('gridcell', { name, exact: true });

async function select(page: Page, address: string) {
  await nameBox(page).fill(address);
  await nameBox(page).press('Enter');
}

test.beforeEach(async ({ page }) => {
  await newSheetWorkbook(page);
});

test('SHEETS-GRID-005: Enter and Tab navigate without starting an edit', async ({ page }) => {
  await page.keyboard.press('Enter');
  await expect(nameBox(page)).toHaveValue('A2');
  await page.keyboard.press('Shift+Enter');
  await expect(nameBox(page)).toHaveValue('A1');
  await page.keyboard.press('Tab');
  await expect(nameBox(page)).toHaveValue('B1');
  await page.keyboard.press('Shift+Tab');
  await expect(nameBox(page)).toHaveValue('A1');
});

test('SHEETS-GRID-005: Enter follows columns and Tab follows rows within a selection', async ({
  page,
}) => {
  await select(page, 'B2:C3');
  for (const [key, address] of [
    ['Enter', 'B3'],
    ['Enter', 'C2'],
    ['Tab', 'B3'],
    ['Shift+Tab', 'C2'],
    ['Shift+Enter', 'B3'],
  ] as const) {
    await page.keyboard.press(key);
    await expect(nameBox(page)).toHaveValue(address);
    for (const selected of ['B2', 'B3', 'C2', 'C3']) {
      await expect(cell(page, selected)).toHaveAttribute('aria-selected', 'true');
    }
  }
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'B3')).toHaveText('7');
  await expect(nameBox(page)).toHaveValue('C2');
});

test('SHEETS-GRID-006: the Name box defines and navigates to a workbook name', async ({ page }) => {
  await select(page, 'B2:C3');
  await select(page, 'Sales');
  await select(page, 'A1');
  await select(page, 'sales');
  await expect(nameBox(page)).toHaveValue('B2');
  await expect(cell(page, 'C3')).toHaveAttribute('aria-selected', 'true');
  await expect(input(page)).toBeFocused();
});

test('SHEETS-GRID-008: AutoSum proposes a contiguous range and totals a selection as one edit', async ({
  page,
}) => {
  await page.keyboard.type('1\n2\n');
  await page.keyboard.press('Alt+=');
  await expect(input(page)).toHaveValue('=SUM(A1:A2)');
  const suggestions = page.getByRole('listbox', { name: 'Suggestions' });
  await expect(suggestions.getByRole('option', { name: 'SUM', exact: true })).toBeVisible();
  await expect(suggestions.getByRole('option', { name: 'SUMIF', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await expect(input(page)).toHaveValue('=SUMIF(A1:A2)');
  await page.keyboard.press('Escape');
  await select(page, 'A1:B2');
  await page.keyboard.press('Alt+=');
  await expect(cell(page, 'A3')).toHaveText('3');
  await expect(cell(page, 'B3')).toHaveText('0');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A3')).toHaveText('');
  await expect(cell(page, 'B3')).toHaveText('');
});

async function dragBorder(page: Page, from: string, to: string, modifier?: string) {
  const start = await cell(page, from).boundingBox();
  const end = await cell(page, to).boundingBox();
  if (!start || !end) throw new Error('The drag source and target must be visible');
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.move(start.x + start.width / 2, start.y + 1);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 5 });
  await page.mouse.up();
  if (modifier) await page.keyboard.up(modifier);
}

test('SHEETS-GRID-011: border drag moves, copies and inserts, with undo', async ({ page }) => {
  await select(page, 'B2');
  await page.keyboard.type('2\n3\n');
  await select(page, 'D2');
  await page.keyboard.type('=SUM(B2:B3)\n');
  await select(page, 'B2:B3');
  await dragBorder(page, 'B2', 'E2');
  await expect(cell(page, 'B2')).toHaveText('');
  await expect(cell(page, 'E2')).toHaveText('2');
  await expect(cell(page, 'D2')).toHaveText('5');
  await select(page, 'D2');
  await expect(input(page)).toHaveValue('=SUM(E2:E3)');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B2')).toHaveText('2');
  await select(page, 'B2:B3');
  await dragBorder(page, 'B2', 'E2', 'Alt');
  await expect(cell(page, 'B2')).toHaveText('2');
  await expect(cell(page, 'E2')).toHaveText('2');
  await select(page, 'B2:B3');
  await dragBorder(page, 'B2', 'E2', 'Shift');
  await expect(cell(page, 'B2')).toHaveText('');
  await expect(cell(page, 'E4')).toHaveText('2');
});

test('SHEETS-GRID-011: Alt-drag copies merged cells as a single undoable edit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  await select(page, 'B2');
  await page.keyboard.type('merged\n');
  await select(page, 'B2:C2');
  await page.getByRole('button', { name: 'Merge & Center options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Merge Cells', exact: true }).click();
  await expect(cell(page, 'B2')).toHaveAttribute('aria-colspan', '2');
  // The merge's top edge spans two columns. Hold it over the second column of the destination.
  await dragBorder(page, 'B2', 'F2', 'Alt');
  await expect(cell(page, 'B2')).toHaveText('merged');
  await expect(cell(page, 'E2')).toHaveText('merged');
  await expect(cell(page, 'E2')).toHaveAttribute('aria-colspan', '2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B2')).toHaveAttribute('aria-colspan', '2');
  await expect(cell(page, 'E2')).toHaveText('');
  await expect(cell(page, 'F2')).toBeVisible();
});

test('SHEETS-GRID-011: a press on a selection edge needs a drag to move the cells', async ({
  page,
}) => {
  await page.keyboard.type('left\n');
  await select(page, 'A1');
  const bounds = await cell(page, 'A1').boundingBox();
  if (!bounds) throw new Error('The selected cell must be visible');
  await page.mouse.click(bounds.x + bounds.width + 1, bounds.y + bounds.height / 2);
  await expect(cell(page, 'A1')).toHaveText('left');
  await expect(cell(page, 'B1')).toHaveText('');
  await expect(nameBox(page)).toHaveValue('A1');
});

test('SHEETS-GRID-005: Alt+Page Down and Up scroll one horizontal viewport', async ({ page }) => {
  const grid = page.getByRole('grid', { name: 'Sheet', exact: true });
  await page.keyboard.press('Alt+PageDown');
  await expect(nameBox(page)).toHaveValue(/^[B-Z][A-Z]*1$/);
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect(await grid.evaluate((element) => element.scrollTop)).toBe(0);
  await page.keyboard.press('Alt+PageUp');
  await expect(nameBox(page)).toHaveValue('A1');
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBe(0);
});

test('SHEETS-GRID-005: Select All first gets the current region and then the sheet', async ({
  page,
}) => {
  for (const [address, value] of [
    ['B2', '1'],
    ['C2', '2'],
    ['B3', '3'],
    ['C3', '4'],
    ['E2', '5'],
  ] as const) {
    await select(page, address);
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
  }
  await select(page, 'C3');
  await page.keyboard.press('ControlOrMeta+a');
  await expect(nameBox(page)).toHaveValue('C3');
  await expect(nameBox(page)).toHaveAttribute('title', 'B2:C3');
  await expect(cell(page, 'B2')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'E2')).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('ControlOrMeta+a');
  await expect(cell(page, 'E2')).toHaveAttribute('aria-selected', 'true');
  await expect(nameBox(page)).toHaveValue('C3');
});

test('SHEETS-GRID-003: the Name box shows the active cell and compact whole-line ranges', async ({
  page,
}) => {
  await select(page, '2:6');
  await expect(nameBox(page)).toHaveValue('A2');
  await expect(nameBox(page)).toHaveAttribute('title', '2:6');
  await select(page, 'B:D');
  await expect(nameBox(page)).toHaveValue('B1');
  await expect(nameBox(page)).toHaveAttribute('title', 'B:D');
});

test('SHEETS-GRID-003: the Name box shows dimensions while a selection is extended', async ({
  page,
}) => {
  await select(page, 'B2');
  await page.keyboard.down('Shift');
  await page.keyboard.down('ArrowDown');
  await expect(nameBox(page)).toHaveValue('2R x 1C');
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('Shift');
  await expect(nameBox(page)).toHaveValue('B2');
});

test('SHEETS-GRID-009: the date shortcut opens a calendar and a date can be chosen', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 5, 13, 7));
  await page.keyboard.press('Control+;');
  const calendar = page.getByRole('dialog', { name: 'Date picker' });
  await expect(calendar).toBeVisible();
  await expect(input(page)).toHaveValue('12/5/2026');
  const goToToday = calendar.getByRole('button', { name: 'Go to Today' });
  await expect(goToToday).toBeDisabled();
  await calendar.getByRole('button', { name: 'Previous month' }).click();
  await expect(calendar.getByText('November 2026')).toBeVisible();
  await goToToday.click();
  await expect(calendar.getByText('December 2026')).toBeVisible();
  await input(page).focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(calendar.getByRole('button', { name: 'Saturday, December 5, 2026' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(calendar).toBeHidden();
  await expect(input(page)).toHaveValue('12/6/2026');
  await expect(input(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(input(page)).toHaveValue('');
});

test('SHEETS-GRID-009: format, date, time and sheet insertion shortcuts', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 5, 13, 7));
  await page.keyboard.type('strike\n');
  await select(page, 'A1');
  await page.keyboard.press('ControlOrMeta+5');
  await expect(cell(page, 'A1').getByText('strike')).toHaveCSS(
    'text-decoration-line',
    'line-through',
  );
  await page.keyboard.press('ControlOrMeta+1');
  const pane = page.getByRole('complementary', { name: 'All formatting options' });
  await expect(pane).toBeVisible();
  await pane.getByRole('button', { name: 'Close', exact: true }).click();

  await select(page, 'A2');
  await page.keyboard.press('Control+;');
  await expect(input(page)).toHaveValue('12/5/2026');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+Shift+;');
  await expect(input(page)).toHaveValue('1:07 PM');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A3')).toHaveText('1:07 PM');

  await select(page, 'A4');
  await page.keyboard.press('Control+;');
  await page.keyboard.press('Control+Shift+;');
  await expect(input(page)).toHaveValue('12/5/2026 1:07 PM');
  await page.keyboard.press('Enter');
  await select(page, 'A2:A3');
  await select(page, 'Dates');
  await page.keyboard.press('Shift+F11');
  const selected = page
    .getByRole('tablist', { name: 'Documents' })
    .getByRole('tab', { selected: true });
  await expect(selected).toHaveAccessibleName(/Sheet2/);
  await expect(page.getByRole('tablist', { name: 'Documents' }).getByRole('tab')).toHaveText([
    'Document 1',
    'Sheet2',
    'Sheet1',
  ]);
  await select(page, 'Dates');
  await expect(selected).toHaveAccessibleName(/Sheet1/);
  await expect(nameBox(page)).toHaveValue('A2');
  await expect(nameBox(page)).toHaveAttribute('title', 'A2:A3');
});

test('SHEETS-GRID-009 and 010: hide shortcuts, unhide shortcuts and double-line controls', async ({
  page,
}) => {
  const row = page.getByRole('rowheader', { name: '3', exact: true });
  const column = page.getByRole('columnheader', { name: 'C', exact: true });
  await select(page, 'C3');
  await page.keyboard.press('Control+9');
  await expect(row).toHaveCount(0);
  await page.keyboard.press('Control+Shift+9');
  await expect(row).toBeVisible();
  await page.keyboard.press('Control+0');
  await expect(column).toHaveCount(0);
  await page.keyboard.press('Control+Shift+0');
  await expect(column).toBeVisible();
  await page.keyboard.press('Control+9');
  const boundary = page.getByRole('button', { name: 'Show row 3', exact: true });
  await expect(boundary).toBeVisible();
  expect(
    await boundary.evaluate(
      (element) => getComputedStyle(element, '::after').borderBlockStartWidth,
    ),
  ).toBe('1px');
  await boundary.click();
  await expect(row).toHaveCount(0);
  await boundary.dblclick();
  await expect(row).toBeVisible();
});

test('SHEETS-GRID-009: open the active cell menu from the keyboard and return to the grid', async ({
  page,
}) => {
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  await select(page, 'C4');
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  const first = menu.getByRole('menuitem', { name: 'Cut', exact: true });
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Copy', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(input(page)).toBeFocused();
  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  const insert = menu.getByRole('menuitem', { name: 'Insert', exact: true });
  await insert.focus();
  await page.keyboard.press('ArrowRight');
  const insertMenu = page.getByRole('menu', { name: 'Insert', exact: true });
  await expect(insertMenu.getByRole('menuitem', { name: '1 Row Above' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(insert).toBeFocused();
  await menu.getByRole('menuitem', { name: 'Clear Contents' }).click();
  await expect(menu).toBeHidden();
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(page)).toHaveValue('C5');
});

test('SHEETS-CLIP-004: keyboard Cell actions exposes Paste Special and Insert Copied Cells', async ({
  page,
}) => {
  await page.keyboard.type('copied\n');
  await select(page, 'A1');
  await input(page).evaluate((element) =>
    element.dispatchEvent(
      new ClipboardEvent('copy', {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await select(page, 'C3');
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Cell actions' });
  const special = menu.getByRole('menuitem', { name: 'Paste Special', exact: true });
  await special.focus();
  await page.keyboard.press('ArrowRight');
  const paste = page.getByRole('menu', { name: 'Paste Special', exact: true });
  await expect(paste.getByRole('menuitem', { name: /^Values only/ })).toBeFocused();
  await expect(paste.getByRole('menuitem')).toHaveCount(6);
  await page.keyboard.press('ArrowLeft');
  await expect(special).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await menu.getByRole('menuitem', { name: 'Insert', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await page
    .getByRole('menu', { name: 'Insert', exact: true })
    .getByRole('menuitem', { name: 'Insert Copied Cells…' })
    .focus();
  await page.keyboard.press('ArrowRight');
  const insert = page.getByRole('menu', { name: 'Insert Copied Cells…' });
  await expect(insert.getByRole('menuitem', { name: 'Shift Cells Right' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cell(page, 'C3')).toHaveText('copied');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'C3')).toHaveText('');
});

test('SHEETS-GRID-009: pane controls accept workbook undo and redo', async ({ page }) => {
  await page.keyboard.type('edit\n');
  await page.keyboard.press('ControlOrMeta+1');
  const pane = page.getByRole('complementary', { name: 'All formatting options' });
  const close = pane.getByRole('button', { name: 'Close', exact: true });
  await close.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A1')).toHaveText('');
  await close.focus();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(cell(page, 'A1')).toHaveText('edit');
});

test('SHEETS-GRID-009: paste and Insert Checkbox keep the grid ready for navigation', async ({
  page,
}) => {
  await input(page).evaluate((target) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'pasted');
    target.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(cell(page, 'A1')).toHaveText('pasted');
  await expect(input(page)).toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)');
  await page.keyboard.press('ArrowRight');
  await expect(nameBox(page)).toHaveValue('B1');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Checkbox', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Checkbox B1' })).toBeVisible();
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveCSS('caret-color', 'rgba(0, 0, 0, 0)');
  await page.keyboard.press('ArrowRight');
  await expect(nameBox(page)).toHaveValue('C1');
});

test('SHEETS-GRID-010: wheel scrolls six rows and a modifier zooms the sheet', async ({ page }) => {
  const grid = page.getByRole('grid', { name: 'Sheet', exact: true });
  await grid.hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(() => grid.evaluate((element) => element.scrollTop)).toBe(120);
  await page.keyboard.down('ControlOrMeta');
  try {
    await page.mouse.wheel(0, -100);
    await expect(page.getByRole('textbox', { name: 'Zoom percentage' })).toHaveValue('110%');
  } finally {
    await page.keyboard.up('ControlOrMeta');
  }
});

test('SHEETS-CHROME-007: cells and headers use the bundled Calibri fallback', async ({ page }) => {
  await page.keyboard.type('Hello\n');
  await expect(cell(page, 'A1').getByText('Hello')).toHaveCSS('font-family', /Calibri.*Carlito/);
  await expect(page.getByRole('columnheader', { name: 'A', exact: true })).toHaveCSS(
    'font-family',
    /Calibri.*Carlito/,
  );
  expect(
    await page.evaluate(async () => (await document.fonts.load('11pt Carlito')).length),
  ).toBeGreaterThan(0);
});

import { openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
import { loadCoreNode } from '@usual-office/core/node';

import { expect, type Page, test } from '@playwright/test';
import { type Op, Workbook } from '@usual-office/core/sheets';

loadCoreNode();

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
// One after another: on a Mac every browser shares the system clipboard.
test.describe.configure({ mode: 'default' });

const BLACK = { style: 'solid', color: '#000000' } as const;

/**
 * Opens a spreadsheet made by the given operations on its first sheet, uploaded as a person
 * would: what it holds (formats, borders) has no other way in yet.
 */
async function open(page: Page, ops: (sheet: string) => Op[] = () => []) {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  for (const op of ops(sheet)) workbook.apply(op);
  await page.setViewportSize({ width: 1280, height: 820 });
  await openSheetFixture(page, workbook.toJson());
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function input(page: Page) {
  return page.getByRole('textbox', { name: 'Cell input' });
}

function mark(page: Page) {
  return page.getByRole('img', { name: 'Copied cells' });
}

/** Selects a range by clicking its first cell and shift-clicking its last. */
async function select(page: Page, from: string, to?: string) {
  await cell(page, from).click();
  if (to !== undefined) await cell(page, to).click({ modifiers: ['Shift'] });
}

/** Right-clicks a cell and picks a grid menu item (an item's name ends with its shortcut). */
async function menu(page: Page, at: string, ...path: string[]) {
  await cell(page, at).click({ button: 'right' });
  for (const name of path) {
    await page
      .getByRole('menuitem')
      .filter({ has: page.getByText(name, { exact: true }) })
      .click();
  }
}

/** Whether the copy's table has a border line (not `border-collapse`). */
const BORDER_LINE = /border-(top|bottom|left|right):/;

async function clipboard(page: Page) {
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const read = async (type: string) =>
      item?.types.includes(type) ? (await item.getType(type)).text() : '';
    return { text: await read('text/plain'), html: await read('text/html') };
  });
}

/** Puts content on the clipboard, as another app would. */
async function fromAnotherApp(page: Page, content: { text: string; html?: string }) {
  await page.evaluate(async ({ text, html }) => {
    const types: Record<string, Blob> = { 'text/plain': new Blob([text], { type: 'text/plain' }) };
    if (html !== undefined) types['text/html'] = new Blob([html], { type: 'text/html' });
    await navigator.clipboard.write([new ClipboardItem(types)]);
  }, content);
}

const bold = (page: Page, address: string) => cell(page, address).locator('span');
const range = (startRow: number, startCol: number, endRow = startRow, endCol = startCol) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

/** A1:B2: a header, a formula, bold and a fill, a border under A2. */
const sample = (sheet: string): Op[] => [
  { type: 'setCell', sheet, row: 0, col: 0, input: 'Item' },
  { type: 'setCell', sheet, row: 0, col: 1, input: '=2*3' },
  { type: 'setCell', sheet, row: 1, col: 0, input: 'Rent' },
  { type: 'setCell', sheet, row: 1, col: 1, input: '1200' },
  { type: 'setFormat', sheet, range: range(0, 0, 0, 1), format: { bold: true } },
  { type: 'setFormat', sheet, range: range(1, 1), format: { fillColor: '#ff0000' } },
  { type: 'setBorders', sheet, range: range(1, 0), borders: { bottom: BLACK } },
];

test('copy puts tab-separated text and a formatted table on the clipboard', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setCell', sheet, row: 2, col: 0, input: 'two\nlines' },
  ]);
  await select(page, 'A1', 'B3');
  await page.keyboard.press('ControlOrMeta+C');

  await expect(mark(page)).toBeVisible();
  const { text, html } = await clipboard(page);
  expect(text).toBe('Item\t6\nRent\t1200\n"two\nlines"\t');
  expect(html).toContain('<table');
  expect(html).toContain('font-weight:bold');
  expect(html).toContain('background-color:#ff0000');
  expect(html).toContain('border-bottom:1px solid #000000');
});

test('paste puts inputs, formats and borders, and is undone as one change', async ({ page }) => {
  await open(page, sample);
  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+C');
  await select(page, 'D4');
  await page.keyboard.press('ControlOrMeta+V');

  await expect(cell(page, 'D4')).toHaveText('Item');
  await expect(cell(page, 'E4')).toHaveText('6');
  await expect(cell(page, 'D5')).toHaveText('Rent');
  await expect(cell(page, 'E5')).toHaveText('1200');
  await expect(bold(page, 'D4')).toHaveCSS('font-weight', '600');
  await expect(bold(page, 'D5')).not.toHaveCSS('font-weight', '600');
  await expect(cell(page, 'E5')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  // What was pasted is selected, and a copy stays marked to paste again.
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveAttribute('title', 'D4:E5');
  await expect(mark(page)).toBeVisible();
  await select(page, 'E4');
  await expect(input(page)).toHaveValue('=2*3');

  // The border came too: copying the pasted cells shows it.
  await select(page, 'D4', 'E5');
  await page.keyboard.press('ControlOrMeta+C');
  expect((await clipboard(page)).html).toContain('border-bottom:1px solid #000000');

  await page.keyboard.press('ControlOrMeta+Z');
  await expect(cell(page, 'D4')).toHaveText('');
  await expect(cell(page, 'E5')).toHaveText('');
  await expect(cell(page, 'E5')).not.toHaveCSS('background-color', 'rgb(255, 0, 0)');
});

test('a selection that is a multiple of the copy repeats it; another pastes it once', async ({
  page,
}) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: 'a' },
    { type: 'setCell', sheet, row: 0, col: 1, input: 'b' },
  ]);
  await select(page, 'A1', 'B1');
  await page.keyboard.press('ControlOrMeta+C');
  await select(page, 'A3', 'D4');
  await page.keyboard.press('ControlOrMeta+V');
  for (const [address, text] of [
    ['A3', 'a'],
    ['B3', 'b'],
    ['C3', 'a'],
    ['D3', 'b'],
    ['A4', 'a'],
    ['D4', 'b'],
  ]) {
    await expect(cell(page, address ?? '')).toHaveText(text ?? '');
  }

  await select(page, 'A6', 'C6');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(cell(page, 'A6')).toHaveText('a');
  await expect(cell(page, 'B6')).toHaveText('b');
  await expect(cell(page, 'C6')).toHaveText('');
});

test('paste goes into every selected range', async ({ page }) => {
  await open(page, (sheet) => [{ type: 'setCell', sheet, row: 0, col: 0, input: 'x' }]);
  await select(page, 'A1');
  await page.keyboard.press('ControlOrMeta+C');
  await select(page, 'C1');
  await cell(page, 'E3').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('ControlOrMeta+V');
  await expect(cell(page, 'C1')).toHaveText('x');
  await expect(cell(page, 'E3')).toHaveText('x');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(cell(page, 'C1')).toHaveText('');
  await expect(cell(page, 'E3')).toHaveText('');
});

test('cut then paste moves the cells, and the marker goes', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setCell', sheet, row: 2, col: 1, input: '=B2' },
  ]);
  await select(page, 'A1', 'B3');
  await page.keyboard.press('ControlOrMeta+X');
  await expect(mark(page)).toBeVisible();
  // Nothing moves until the paste.
  await expect(cell(page, 'A1')).toHaveText('Item');

  await select(page, 'D1');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(cell(page, 'D1')).toHaveText('Item');
  await expect(cell(page, 'E2')).toHaveText('1200');
  await expect(cell(page, 'E2')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  for (const address of ['A1', 'B1', 'A2', 'B2', 'B3']) {
    await expect(cell(page, address)).toHaveText('');
  }
  await expect(cell(page, 'B2')).not.toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await expect(mark(page)).toHaveCount(0);
  // The formula follows B2 because B2 moved with it.
  await select(page, 'E3');
  await expect(input(page)).toHaveValue('=E2');

  await page.keyboard.press('ControlOrMeta+Z');
  await expect(cell(page, 'A1')).toHaveText('Item');
  await expect(cell(page, 'D1')).toHaveText('');
});

test('the marker goes on Escape and on an edit; the copy can still be pasted', async ({ page }) => {
  await open(page, (sheet) => [{ type: 'setCell', sheet, row: 0, col: 0, input: 'x' }]);
  await select(page, 'A1');
  await page.keyboard.press('ControlOrMeta+C');
  await expect(mark(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(mark(page)).toHaveCount(0);
  await select(page, 'B1');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(cell(page, 'B1')).toHaveText('x');

  await select(page, 'A1');
  await page.keyboard.press('ControlOrMeta+C');
  await expect(mark(page)).toBeVisible();
  await select(page, 'A3');
  await page.keyboard.type('typed\n');
  await expect(cell(page, 'A3')).toHaveText('typed');
  await expect(mark(page)).toHaveCount(0);
});

test('a cut whose marker is gone pastes as a copy', async ({ page }) => {
  await open(page, (sheet) => [{ type: 'setCell', sheet, row: 0, col: 0, input: 'x' }]);
  await select(page, 'A1');
  await page.keyboard.press('ControlOrMeta+X');
  await page.keyboard.press('Escape');
  await select(page, 'B1');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(cell(page, 'B1')).toHaveText('x');
  await expect(cell(page, 'A1')).toHaveText('x');
});

test('a paste from another app reads its table, or its tab-separated text, as typed', async ({
  page,
}) => {
  await open(page);
  await fromAnotherApp(page, {
    text: 'ignored',
    html: '<table><tr><td>Name</td><td>Total</td></tr><tr><td colspan="2">=1+2</td></tr></table>',
  });
  await select(page, 'B2');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(cell(page, 'B2')).toHaveText('Name');
  await expect(cell(page, 'C2')).toHaveText('Total');
  await expect(cell(page, 'B3')).toHaveText('3');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveAttribute('title', 'B2:C3');

  await fromAnotherApp(page, { text: '1\t"two\nlines"\r\nTRUE\t\n' });
  await select(page, 'E1');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(cell(page, 'E1')).toHaveText('1');
  await expect(cell(page, 'F1')).toHaveText('two\nlines');
  await expect(cell(page, 'E2')).toHaveText('TRUE');
});

test('Paste special: values only, by the menu and by Ctrl+Shift+V', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setFormat', sheet, range: range(5, 0, 5, 1), format: { italic: true } },
  ]);
  await select(page, 'A1', 'B1');
  await page.keyboard.press('ControlOrMeta+C');
  await menu(page, 'A6', 'Paste Special', 'Values only');
  await expect(cell(page, 'A6')).toHaveText('Item');
  await expect(cell(page, 'B6')).toHaveText('6');
  // The value, not the formula; the cells keep their own format.
  await select(page, 'B6');
  await expect(input(page)).toHaveValue('6');
  await expect(bold(page, 'B6')).not.toHaveCSS('font-weight', '600');
  await expect(bold(page, 'B6')).toHaveCSS('font-style', 'italic');

  await select(page, 'A8');
  await page.keyboard.press('ControlOrMeta+Shift+V');
  await expect(cell(page, 'B8')).toHaveText('6');
  await select(page, 'B8');
  await expect(input(page)).toHaveValue('6');
  await expect(bold(page, 'B8')).not.toHaveCSS('font-weight', '600');
});

test('Paste special: format only, by the menu and by Ctrl+Alt+V', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setCell', sheet, row: 5, col: 0, input: 'kept' },
    { type: 'setCell', sheet, row: 7, col: 0, input: 'also' },
  ]);
  await select(page, 'A1');
  await page.keyboard.press('ControlOrMeta+C');
  await menu(page, 'A6', 'Paste Special', 'Formatting only');
  await expect(cell(page, 'A6')).toHaveText('kept');
  await expect(bold(page, 'A6')).toHaveCSS('font-weight', '600');

  await select(page, 'A8');
  await page.keyboard.press('ControlOrMeta+Alt+V');
  await expect(cell(page, 'A8')).toHaveText('also');
  await expect(bold(page, 'A8')).toHaveCSS('font-weight', '600');
});

test('Paste special: transpose and keep source column widths', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setColumnWidth', sheet, start: 0, end: 0, width: 160 },
  ]);
  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+C');

  await menu(page, 'D1', 'Paste Special', 'Transpose Rows and Columns');
  await expect(cell(page, 'D1')).toHaveText('Item');
  await expect(cell(page, 'D2')).toHaveText('6');
  await expect(cell(page, 'E1')).toHaveText('Rent');
  await expect(cell(page, 'E2')).toHaveText('1200');
  await expect(bold(page, 'D2')).toHaveCSS('font-weight', '600');
  await expect(cell(page, 'E2')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  // A border under A2 is, transposed, right of E1... checked through the copy's table.
  await select(page, 'D1', 'E2');
  await page.keyboard.press('ControlOrMeta+C');
  expect((await clipboard(page)).html).toContain('border-right:1px solid #000000');

  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+C');
  await menu(page, 'G1', 'Paste Special', 'Keep Source Column Widths');
  await expect(cell(page, 'G1')).toHaveText('Item');
  await expect.poll(async () => (await cell(page, 'G1').boundingBox())?.width).toBe(160);
  expect((await cell(page, 'H1').boundingBox())?.width).toBe(64);
});

test("the grid menu's Cut, Copy and Paste use the system clipboard", async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: 'a' },
    { type: 'setCell', sheet, row: 0, col: 1, input: 'b' },
  ]);
  await select(page, 'A1', 'B1');
  await menu(page, 'A1', 'Copy');
  await expect(mark(page)).toBeVisible();
  await expect.poll(async () => (await clipboard(page).catch(() => undefined))?.text).toBe('a\tb');
  await menu(page, 'A3', 'Paste');
  await expect(cell(page, 'A3')).toHaveText('a');
  await expect(cell(page, 'B3')).toHaveText('b');

  await select(page, 'A1');
  await menu(page, 'A1', 'Cut');
  await expect.poll(async () => (await clipboard(page).catch(() => undefined))?.text).toBe('a');
  await menu(page, 'D1', 'Paste');
  await expect(cell(page, 'D1')).toHaveText('a');
  await expect(cell(page, 'A1')).toHaveText('');
});

test('paint format gives the next selection the format, once', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setCell', sheet, row: 4, col: 0, input: 'one' },
    { type: 'setCell', sheet, row: 4, col: 1, input: 'two' },
    { type: 'setCell', sheet, row: 5, col: 0, input: 'three' },
    { type: 'setCell', sheet, row: 6, col: 0, input: 'four' },
  ]);
  const paint = page.getByRole('button', { name: 'Format Painter' });
  await select(page, 'A1');
  await paint.click();
  await expect(paint).toHaveAttribute('aria-pressed', 'true');
  await expect(input(page)).toBeFocused();

  // A dragged selection gets it when the drag ends.
  const from = await cell(page, 'A5').boundingBox();
  const to = await cell(page, 'B5').boundingBox();
  if (!from || !to) throw new Error('The cells are not shown');
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + 10, { steps: 4 });
  await page.mouse.up();
  await expect(bold(page, 'A5')).toHaveCSS('font-weight', '600');
  await expect(bold(page, 'B5')).toHaveCSS('font-weight', '600');
  await expect(paint).toHaveAttribute('aria-pressed', 'false');
  await expect(cell(page, 'A5')).toHaveText('one');

  // Once only.
  await select(page, 'A6');
  await expect(bold(page, 'A6')).not.toHaveCSS('font-weight', '600');

  // Escape cancels it.
  await select(page, 'A1');
  await paint.click();
  await page.keyboard.press('Escape');
  await expect(paint).toHaveAttribute('aria-pressed', 'false');
  await select(page, 'A7');
  await expect(bold(page, 'A7')).not.toHaveCSS('font-weight', '600');

  await page.keyboard.press('ControlOrMeta+Z');
  await expect(bold(page, 'A5')).not.toHaveCSS('font-weight', '600');
});

test('clear formatting clears every selected range, by Ctrl+\\', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setCell', sheet, row: 3, col: 3, input: 'far' },
    { type: 'setFormat', sheet, range: range(3, 3), format: { bold: true } },
  ]);
  await select(page, 'A1');
  await cell(page, 'D4').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(bold(page, 'A1')).not.toHaveCSS('font-weight', '600');
  await expect(bold(page, 'D4')).not.toHaveCSS('font-weight', '600');
  await expect(bold(page, 'B1')).toHaveCSS('font-weight', '600');
  await expect(cell(page, 'A1')).toHaveText('Item');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(bold(page, 'A1')).toHaveCSS('font-weight', '600');
  await expect(bold(page, 'D4')).toHaveCSS('font-weight', '600');

  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(bold(page, 'B1')).not.toHaveCSS('font-weight', '600');
  await expect(cell(page, 'B2')).not.toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+C');
  expect((await clipboard(page)).html).not.toMatch(BORDER_LINE);
});

test('a pasted formula moves its relative references, and keeps $ ones', async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: '1' },
    { type: 'setCell', sheet, row: 1, col: 0, input: '2' },
    { type: 'setCell', sheet, row: 2, col: 0, input: '=A1+A2+$A$1' },
  ]);
  await select(page, 'A3');
  await page.keyboard.press('ControlOrMeta+C');
  // Two columns right and one row down: A1 → C2, A2 → C3; $A$1 stays.
  await select(page, 'C4');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(input(page)).toHaveValue('=C2+C3+$A$1');
  // Off the sheet's top: A1 one row up has no cell, so it is #REF!.
  await select(page, 'A2');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(input(page)).toHaveValue('=#REF!+A1+$A$1');
});

/** Keeps each regression's clipboard isolated from other browser workers. */
async function transfer(page: Page, kind: 'copy' | 'cut', at: string) {
  const data = await input(page).evaluate((element, type) => {
    const clipboardData = new DataTransfer();
    element.dispatchEvent(
      new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }),
    );
    return { html: clipboardData.getData('text/html'), text: clipboardData.getData('text/plain') };
  }, kind);
  await select(page, at);
  await input(page).evaluate((element, { html, text }) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', html);
    clipboardData.setData('text/plain', text);
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);
}

test('[SHEETS-CLIP-001] a cut retargets complete references and undo restores them', async ({
  page,
}) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: '1' },
    { type: 'setCell', sheet, row: 1, col: 0, input: '2' },
    { type: 'setCell', sheet, row: 2, col: 0, input: '3' },
    { type: 'setCell', sheet, row: 0, col: 2, input: '=$A$1+A2' },
    { type: 'setCell', sheet, row: 1, col: 2, input: '=SUM(A1:A3)' },
  ]);
  await select(page, 'A1', 'A2');
  await transfer(page, 'cut', 'E1');
  await expect(cell(page, 'C1')).toHaveText('3');
  await expect(cell(page, 'C2')).toHaveText('3');
  await select(page, 'C1');
  await expect(input(page)).toHaveValue('=$E$1+E2');
  await page.keyboard.press('ControlOrMeta+Z');
  await select(page, 'C1');
  await expect(input(page)).toHaveValue('=$A$1+A2');
  await page.keyboard.press('ControlOrMeta+Shift+Z');
  await expect(input(page)).toHaveValue('=$E$1+E2');
});

test('[SHEETS-CLIP-002] a transposed formula points at the transposed cells', async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 4, col: 0, input: '5' },
    { type: 'setCell', sheet, row: 5, col: 0, input: '7' },
    { type: 'setCell', sheet, row: 4, col: 1, input: '=A5*2' },
    { type: 'setCell', sheet, row: 5, col: 1, input: '=A6*2' },
  ]);
  await select(page, 'A5', 'B6');
  await page.keyboard.press('ControlOrMeta+C');
  await menu(page, 'E5', 'Paste Special', 'Transpose Rows and Columns');
  await expect(cell(page, 'E6')).toHaveText('10');
  await expect(cell(page, 'F6')).toHaveText('14');
  await select(page, 'F6');
  await expect(input(page)).toHaveValue('=F5*2');
});

async function copyForMenu(page: Page, kind: 'copy' | 'cut' = 'copy') {
  await input(page).evaluate((element, type) => {
    element.dispatchEvent(
      new ClipboardEvent(type, {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true,
      }),
    );
  }, kind);
}

async function ribbonPaste(page: Page, choice: string) {
  await page.getByRole('button', { name: 'Paste options', exact: true }).click();
  const item = page
    .getByRole('menu', { name: 'Paste', exact: true })
    .getByRole('menuitem', { name: choice });
  await expect(item).toBeEnabled();
  await item.click();
}

test('[SHEETS-CLIP-002] Values only uses General for percent and date serials', async ({
  page,
}) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: '15%' },
    { type: 'setCell', sheet, row: 0, col: 1, input: '1/5/2025' },
    {
      type: 'setFormat',
      sheet,
      range: range(3, 0, 3, 1),
      format: {
        numberFormat: { kind: 'date', pattern: 'yyyy-mm-dd' },
        italic: true,
      },
    },
  ]);
  await select(page, 'A1', 'B1');
  await copyForMenu(page);
  await select(page, 'A4');
  await ribbonPaste(page, 'Values only');
  await expect(cell(page, 'A4')).toHaveText('0.15');
  await expect(cell(page, 'B4')).toHaveText('45662');
  await expect(bold(page, 'A4')).toHaveCSS('font-style', 'italic');
});

test('[SHEETS-CLIP-004] Cut and Copy have their own Home controls and Paste opens the clipboard modes in order', async ({
  page,
}) => {
  await open(page, sample);
  await select(page, 'A1');
  const clipboardGroup = page.getByRole('group', { name: 'Clipboard', exact: true });
  await expect(clipboardGroup.getByRole('button', { name: 'Cut', exact: true })).toBeVisible();
  await clipboardGroup.getByRole('button', { name: 'Copy', exact: true }).press('Enter');
  await expect(input(page)).toBeFocused();
  await expect(mark(page)).toBeVisible();
  await clipboardGroup.getByRole('button', { name: 'Paste options', exact: true }).click();
  const items = page.getByRole('menu', { name: 'Paste', exact: true }).getByRole('menuitem');
  await expect(items).toHaveText([
    /^Paste/,
    /^Values only/,
    'Formulas only',
    'Formatting only',
    'Link to source',
    'Keep Source Column Widths',
    'Transpose Rows and Columns',
  ]);
});

test('[SHEETS-CLIP-004] formulas and links are enabled and have the same labels in both menus', async ({
  page,
}) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: '3' },
    { type: 'setCell', sheet, row: 0, col: 1, input: '=A1*2' },
    { type: 'setCell', sheet, row: 0, col: 3, input: '4' },
  ]);
  await select(page, 'A1', 'B1');
  await copyForMenu(page);
  await select(page, 'D1');
  await ribbonPaste(page, 'Formulas only');
  await expect(cell(page, 'D1')).toHaveText('4');
  await expect(cell(page, 'E1')).toHaveText('8');
  await select(page, 'G1');
  await ribbonPaste(page, 'Link to source');
  await expect(cell(page, 'G1')).toHaveText('3');
  await expect(cell(page, 'H1')).toHaveText('6');
  await select(page, 'A1');
  await page.keyboard.type('9');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'G1')).toHaveText('9');
  await expect(cell(page, 'H1')).toHaveText('18');

  await cell(page, 'G4').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Paste Special', exact: true }).click();
  const choices = page
    .getByRole('menu', { name: 'Paste Special', exact: true })
    .getByRole('menuitem');
  await expect(choices).toHaveCount(6);
  await expect(choices).toHaveText([
    /^Values only/,
    'Formulas only',
    'Formatting only',
    'Link to source',
    'Keep Source Column Widths',
    'Transpose Rows and Columns',
  ]);
});

test('[SHEETS-CLIP-003] a single cell pastes into a merge and an incompatible paste reports the clash', async ({
  page,
}) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: 'Item' },
    { type: 'setCell', sheet, row: 0, col: 1, input: 'Second item' },
    { type: 'merge', sheet, range: range(3, 2, 3, 3), how: 'all' },
  ]);
  await select(page, 'A1');
  await transfer(page, 'copy', 'C4');
  await expect(cell(page, 'C4')).toHaveText('Item');
  await select(page, 'A1', 'B1');
  await transfer(page, 'copy', 'C4');
  await expect(page.getByRole('alert')).toHaveText("We can't do that to a merged cell.");
  await expect(cell(page, 'C4')).toHaveText('Item');
});

test('[SHEETS-CLIP-004] Enter pastes the active copy and Paste Options replaces it in one undo step', async ({
  page,
}) => {
  await open(page, sample);
  await select(page, 'A1', 'B2');
  await copyForMenu(page);
  await expect(
    page.getByText('Select destination and press ENTER or choose Paste', { exact: true }),
  ).toBeVisible();
  await expect(mark(page)).toHaveCSS('animation-name', 'copy-march');
  await select(page, 'E4');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'E4')).toHaveText('Item');
  await expect(cell(page, 'F4')).toHaveText('6');
  const options = page.getByRole('button', { name: 'Paste Options', exact: true });
  await expect(options).toHaveText('Ctrl');
  await options.click();
  const pasteMenu = page.getByRole('menu', { name: 'Paste Options', exact: true });
  await expect(pasteMenu.getByRole('menuitem')).toHaveText([
    /^Paste/,
    /^Values only/,
    'Formulas only',
    'Formatting only',
    'Link to source',
    'Keep Source Column Widths',
    'Transpose Rows and Columns',
    'Split Text to Columns',
  ]);
  await expect(pasteMenu.getByRole('menuitem', { name: 'Split Text to Columns' })).toBeDisabled();
  await page
    .getByRole('menu', { name: 'Paste Options' })
    .getByRole('menuitem', { name: 'Values only' })
    .click();
  await expect(cell(page, 'F4')).toHaveText('6');
  await expect(bold(page, 'F4')).not.toHaveCSS('font-weight', '600');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(cell(page, 'E4')).toHaveText('');
  await expect(cell(page, 'F4')).toHaveText('');

  await select(page, 'A1');
  await copyForMenu(page, 'cut');
  await expect(mark(page)).toHaveCSS('animation-name', 'copy-march');
  await expect(mark(page)).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.45)');
  await page.keyboard.press('Escape');
  await expect(mark(page)).toHaveCount(0);
  await expect(page.getByText('Select destination and press ENTER or choose Paste')).toHaveCount(0);
});

for (const [direction, shifted] of [
  ['right', 'D3'],
  ['down', 'C4'],
] as const) {
  test(`[SHEETS-CLIP-004] Insert Copied Cells shifts ${direction} and undoes in one step`, async ({
    page,
  }) => {
    await open(page, (sheet) => [
      { type: 'setCell', sheet, row: 0, col: 0, input: 'copied' },
      { type: 'setCell', sheet, row: 2, col: 2, input: 'existing' },
    ]);
    await select(page, 'A1');
    await copyForMenu(page);
    await cell(page, 'C3').click({ button: 'right' });
    for (const [parent, name] of [
      ['Cell actions', 'Insert'],
      ['Insert', 'Insert Copied Cells…'],
      ['Insert Copied Cells…', direction === 'right' ? 'Shift Cells Right' : 'Shift Cells Down'],
    ] as const)
      await page
        .getByRole('menu', { name: parent, exact: true })
        .getByRole('menuitem', { name, exact: true })
        .click();
    await expect(cell(page, 'C3')).toHaveText('copied');
    await expect(cell(page, shifted)).toHaveText('existing');
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(cell(page, 'C3')).toHaveText('existing');
    await expect(cell(page, shifted)).toHaveText('');
  });
}

test('[SHEETS-CLIP-003] notes and comment threads copy and then follow a cut', async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: 'data' },
    { type: 'addComment', sheet, row: 0, col: 0, id: 'comment', author: 'A', text: 'First', at: 1 },
    {
      type: 'replyComment',
      thread: 'comment',
      id: 'reply',
      author: 'B',
      text: 'Reply text',
      at: 2,
    },
    { type: 'setNote', sheet, row: 0, col: 1, text: 'A note' },
  ]);
  await select(page, 'A1', 'B1');
  await transfer(page, 'copy', 'A3');
  await expect(page.getByRole('img', { name: 'Comment in A1' })).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Comment in A3' })).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Note in B3' })).toHaveCount(1);
  await cell(page, 'A3').hover();
  await expect(page.getByText('Reply text')).toBeVisible();
  await select(page, 'A3', 'B3');
  await transfer(page, 'cut', 'A5');
  await expect(page.getByRole('img', { name: 'Comment in A3' })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Note in B3' })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Comment in A5' })).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Note in B5' })).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(page.getByRole('img', { name: 'Comment in A3' })).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Note in B3' })).toHaveCount(1);
});

test('[SHEETS-CLIP-003] HTML tables preserve emphasis and fill and parse grouped numbers', async ({
  page,
}) => {
  await open(page);
  await select(page, 'A1');
  await input(page).evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      'text/html',
      '<table><tr><th>Header</th><td style="background-color: yellow"><b>68,000,000</b></td></tr></table>',
    );
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await expect(bold(page, 'A1')).toHaveCSS('font-weight', '600');
  await expect(bold(page, 'B1')).toHaveCSS('font-weight', '600');
  await expect(cell(page, 'B1')).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  await select(page, 'C1');
  await page.keyboard.type('=B1/1000000');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'C1')).toHaveText('68');
});

test('[SHEETS-CLIP-004] Link to source follows edits on another sheet', async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: '7' },
    { type: 'addSheet', id: 'other', name: "Sam's Sheet" },
  ]);
  await select(page, 'A1');
  await copyForMenu(page);
  await page.getByRole('tab', { name: "Sam's Sheet" }).click();
  await expect(cell(page, 'A1')).toHaveText('');
  await select(page, 'B1');
  await ribbonPaste(page, 'Link to source');
  await expect(cell(page, 'B1')).toHaveText('7');
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await select(page, 'A1');
  await page.keyboard.type('11');
  await page.keyboard.press('Tab');
  await page.getByRole('tab', { name: "Sam's Sheet" }).click();
  await expect(cell(page, 'B1')).toHaveText('11');
});

test('[NUM-02] pasted ISO dates fit their column and are numbers', async ({ page }) => {
  await open(page);
  const data = '2024-01-02\n2024-01-03';
  const grid = cell(page, 'A1');
  await grid.click();
  const width = (await grid.boundingBox())?.width ?? 0;
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);
  await expect(grid).toHaveText('2024-01-02');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  expect((await grid.boundingBox())?.width).toBeGreaterThan(width);
  // Numbers, not text: ISNUMBER says so.
  await cell(page, 'C1').click();
  await page.keyboard.type('=AND(ISNUMBER(A1),ISNUMBER(A2))\n');
  await expect(cell(page, 'C1')).toHaveText('TRUE');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'C1')).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(grid).toHaveText('');
  expect((await grid.boundingBox())?.width).toBe(width);
});

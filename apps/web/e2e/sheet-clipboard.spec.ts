import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

import { chooseImport } from '../../../spec/acceptance/workbooks.ts';
import { loadCoreSync, type Op, Workbook } from '@usual-office/core';

loadCoreSync(
  readFileSync(new URL('../../../packages/core/wasm/usual_wasm_bg.wasm', import.meta.url)),
);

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
  await page.goto('/');
  const chooser = await chooseImport(page);
  await chooser.setFiles({
    name: 'Budget.usheet',
    mimeType: 'application/json',
    buffer: Buffer.from(workbook.toJson()),
  });
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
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
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('D4:E5');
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
  // A moved formula keeps its references.
  await select(page, 'E3');
  await expect(input(page)).toHaveValue('=B2');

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
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('B2:C3');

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
  await menu(page, 'A6', 'Paste special', 'Values only');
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
  await menu(page, 'A6', 'Paste special', 'Format only');
  await expect(cell(page, 'A6')).toHaveText('kept');
  await expect(bold(page, 'A6')).toHaveCSS('font-weight', '600');

  await select(page, 'A8');
  await page.keyboard.press('ControlOrMeta+Alt+V');
  await expect(cell(page, 'A8')).toHaveText('also');
  await expect(bold(page, 'A8')).toHaveCSS('font-weight', '600');
});

test('Paste special: transposed, column widths only, all except borders', async ({ page }) => {
  await open(page, (sheet) => [
    ...sample(sheet),
    { type: 'setColumnWidth', sheet, start: 0, end: 0, width: 160 },
  ]);
  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+C');

  await menu(page, 'D1', 'Paste special', 'Transposed');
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
  await menu(page, 'G1', 'Paste special', 'Column widths only');
  await expect(cell(page, 'G1')).toHaveText('');
  await expect.poll(async () => (await cell(page, 'G1').boundingBox())?.width).toBe(160);
  expect((await cell(page, 'H1').boundingBox())?.width).toBe(64);

  await menu(page, 'A10', 'Paste special', 'All except borders');
  await expect(cell(page, 'A10')).toHaveText('Item');
  await expect(bold(page, 'A10')).toHaveCSS('font-weight', '600');
  await select(page, 'A10', 'B11');
  await page.keyboard.press('ControlOrMeta+C');
  expect((await clipboard(page)).html).not.toMatch(BORDER_LINE);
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

test('clear formatting clears every selected range, by Ctrl+\\ and the menu', async ({ page }) => {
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
  await menu(page, 'B2', 'Clear formatting');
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

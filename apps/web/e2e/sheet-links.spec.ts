import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

import { chooseImport } from '../../../spec/acceptance/workbooks.ts';
import { loadCoreSync, type Op, Workbook } from '@usual-office/core';

import { insertLink } from './ribbon.ts';

loadCoreSync(
  readFileSync(new URL('../../../packages/core/wasm/usual_wasm_bg.wasm', import.meta.url)),
);

const LINK_BLUE = 'rgb(17, 85, 204)';

/** Opens a spreadsheet made by the given operations, uploaded as a person would. */
async function open(page: Page, ops: (sheet: string) => Op[] = () => []) {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  for (const op of ops(sheet)) workbook.apply(op);
  await page.setViewportSize({ width: 1280, height: 820 });
  // No page out of the app is fetched: a link opened in a new tab gets this one.
  await page
    .context()
    .route(/^https?:\/\/(www\.)?example\.(com|org)\//, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Example</title>' }),
    );
  await page.goto('/');
  const chooser = await chooseImport(page);
  await chooser.setFiles({
    name: 'Links.usheet',
    mimeType: 'application/json',
    buffer: Buffer.from(workbook.toJson()),
  });
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const text = (page: Page, address: string) => cell(page, address).locator('span');
const box = (page: Page, name = 'Insert Link') => page.getByRole('dialog', { name });
const chip = (page: Page) => page.getByRole('group', { name: 'Link' });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box' });

async function shownAsLink(page: Page, address: string) {
  await expect(text(page, address)).toHaveCSS('color', LINK_BLUE);
  await expect(text(page, address)).toHaveCSS('text-decoration-line', 'underline');
}

async function notShownAsLink(page: Page, address: string) {
  await expect(text(page, address)).not.toHaveCSS('color', LINK_BLUE);
  await expect(text(page, address)).not.toHaveCSS('text-decoration-line', 'underline');
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

async function reload(page: Page) {
  await saved(page);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

/** Two sheets; A1 of the first says "Docs". */
const twoSheets = (sheet: string): Op[] => [
  { type: 'setCell', sheet, row: 0, col: 0, input: 'Docs' },
  { type: 'addSheet', id: 'sheet-2', name: 'Totals' },
];

test('Ctrl+K opens the Insert Link dialog on a cell: shown as a link, undone, kept', async ({
  page,
}) => {
  await open(page, twoSheets);
  await cell(page, 'A1').click();
  await insertLink(page);

  const dialog = box(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Text to display' })).toHaveValue('Docs');
  await dialog.getByRole('textbox', { name: 'Address' }).fill('example.com');
  await dialog.getByRole('button', { name: 'OK' }).click();

  await expect(dialog).toHaveCount(0);
  await expect(cell(page, 'A1')).toHaveText('Docs');
  await shownAsLink(page, 'A1');
  await expect(chip(page).getByRole('link', { name: 'example.com' })).toHaveAttribute(
    'href',
    'https://example.com',
  );

  await page.keyboard.press('ControlOrMeta+Z');
  await notShownAsLink(page, 'A1');
  await expect(chip(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Y');
  await shownAsLink(page, 'A1');

  await reload(page);
  await shownAsLink(page, 'A1');
  await cell(page, 'A1').click();
  await expect(chip(page).getByRole('link', { name: 'example.com' })).toBeVisible();
});

test('Ctrl+K and the grid menu open the dialog; its text is the cell text', async ({ page }) => {
  await open(page, twoSheets);
  await cell(page, 'B2').click();
  await page.keyboard.press('ControlOrMeta+K');
  await expect(box(page)).toBeVisible();
  // The old Sheets-style box is gone: this is the dialog Insert › Link opens.
  await expect(page.getByRole('combobox', { name: 'Link' })).toHaveCount(0);
  await box(page).getByRole('textbox', { name: 'Text to display' }).fill('Home page');
  await box(page).getByRole('textbox', { name: 'Address' }).fill('https://example.com/home');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'B2')).toHaveText('Home page');
  await shownAsLink(page, 'B2');

  // Blank text is the link itself.
  await cell(page, 'C3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert link' }).click();
  await expect(box(page)).toBeVisible();
  await box(page).getByRole('textbox', { name: 'Address' }).fill('www.example.org');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'C3')).toHaveText('www.example.org');
  await shownAsLink(page, 'C3');

  // Escape closes it, changing nothing.
  await cell(page, 'D4').click();
  await page.keyboard.press('ControlOrMeta+K');
  await box(page).getByRole('textbox', { name: 'Address' }).fill('example.com');
  await page.keyboard.press('Escape');
  await expect(box(page)).toHaveCount(0);
  await expect(cell(page, 'D4')).toHaveText('');
  // The keyboard is back on the cells.
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(page)).toHaveValue('D5');
});

test('Ctrl+K while typing in a cell puts the text in, then links it', async ({ page }) => {
  await open(page);
  await cell(page, 'A1').click();
  await page.keyboard.type('Docs');
  await page.keyboard.press('ControlOrMeta+K');
  await expect(box(page).getByRole('textbox', { name: 'Text to display' })).toHaveValue('Docs');
  await box(page).getByRole('textbox', { name: 'Address' }).fill('example.com');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A1')).toHaveText('Docs');
  await shownAsLink(page, 'A1');
});

test('several cells selected: each filled one is linked, keeping its text', async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setCell', sheet, row: 0, col: 0, input: 'One' },
    { type: 'setCell', sheet, row: 1, col: 0, input: 'Two' },
  ]);
  await cell(page, 'A1').click();
  await cell(page, 'A3').click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+K');
  await expect(box(page).getByRole('textbox', { name: 'Text to display' })).toBeDisabled();
  await box(page).getByRole('textbox', { name: 'Address' }).fill('example.com');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'A1')).toHaveText('One');
  await expect(cell(page, 'A2')).toHaveText('Two');
  await shownAsLink(page, 'A1');
  await shownAsLink(page, 'A2');
  await expect(cell(page, 'A3')).toHaveText('');
});

test('a link to a place in the spreadsheet goes there', async ({ page }) => {
  await open(page, twoSheets);
  await cell(page, 'B2').click();
  await page.keyboard.press('ControlOrMeta+K');
  await box(page).getByRole('tab', { name: 'Place in this document' }).click();
  await box(page).getByRole('textbox', { name: 'Type the cell reference' }).fill('C3:D5');
  await box(page)
    .getByRole('listbox', { name: 'Sheets' })
    .getByRole('option', { name: 'Totals' })
    .click();
  await box(page).getByRole('button', { name: 'OK' }).click();

  await expect(cell(page, 'B2')).toHaveText('Totals!C3:D5');
  await shownAsLink(page, 'B2');
  await chip(page).getByRole('button', { name: 'Totals!C3:D5' }).click();
  await expect(page.getByRole('tab', { name: 'Totals' })).toHaveAttribute('aria-selected', 'true');
  await expect(nameBox(page)).toHaveValue('C3:D5');

  // Ctrl/⌘+click follows it too.
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await expect(nameBox(page)).toHaveValue('B2');
  await cell(page, 'B2').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByRole('tab', { name: 'Totals' })).toHaveAttribute('aria-selected', 'true');
  await expect(nameBox(page)).toHaveValue('C3:D5');

  await reload(page);
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await shownAsLink(page, 'B2');
});

test('the chip opens, copies, edits and removes the link', async ({ page }) => {
  await page.addInitScript(() => {
    // The copy is kept here: every browser on a Mac shares the system clipboard.
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (copied: string) => {
          (window as unknown as { copied: string }).copied = copied;
          return Promise.resolve();
        },
      },
    });
  });
  await open(page, (sheet) => [
    { type: 'setLink', sheet, row: 0, col: 0, url: 'https://example.com/a', text: 'Docs' },
  ]);
  await cell(page, 'A1').click();
  await expect(chip(page)).toBeVisible();
  // Not while another cell is selected.
  await cell(page, 'B1').click();
  await expect(chip(page)).toHaveCount(0);
  await cell(page, 'A1').click();

  const popup = page.waitForEvent('popup');
  await chip(page).getByRole('link', { name: 'https://example.com/a' }).click();
  expect((await popup).url()).toBe('https://example.com/a');

  await chip(page).getByRole('button', { name: 'Copy link' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as { copied?: string }).copied))
    .toBe('https://example.com/a');

  await chip(page).getByRole('button', { name: 'Edit link' }).click();
  const edit = box(page, 'Edit Link');
  await expect(edit.getByRole('textbox', { name: 'Address' })).toHaveValue('https://example.com/a');
  await edit.getByRole('textbox', { name: 'Address' }).fill('https://example.com/b');
  await edit.getByRole('button', { name: 'OK' }).click();
  await expect(chip(page).getByRole('link', { name: 'https://example.com/b' })).toBeVisible();

  await chip(page).getByRole('button', { name: 'Remove link' }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(cell(page, 'A1')).toHaveText('Docs');
  await notShownAsLink(page, 'A1');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(chip(page).getByRole('link', { name: 'https://example.com/b' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Y');
  await reload(page);
  await expect(cell(page, 'A1')).toHaveText('Docs');
  await notShownAsLink(page, 'A1');
});

test('Ctrl/⌘+click opens a link in a new tab', async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setLink', sheet, row: 1, col: 1, url: 'example.com', text: 'Site' },
  ]);
  await cell(page, 'A1').click();
  const popup = page.waitForEvent('popup');
  await cell(page, 'B2').click({ modifiers: ['ControlOrMeta'] });
  expect((await popup).url()).toBe('https://example.com/');
  // The cell was not added to the selection.
  await expect(nameBox(page)).toHaveValue('A1');
});

test('typing an address makes it a link, undone as one change', async ({ page }) => {
  await open(page);
  await cell(page, 'A1').click();
  await page.keyboard.type('https://example.com/typed');
  await page.keyboard.press('Enter');
  await page.keyboard.type('hello');
  await page.keyboard.press('Enter');

  await shownAsLink(page, 'A1');
  await notShownAsLink(page, 'A2');
  await cell(page, 'A1').click();
  await expect(chip(page).getByRole('link', { name: 'https://example.com/typed' })).toBeVisible();

  // Typing over a link keeps it.
  await cell(page, 'A1').click();
  await page.keyboard.type('Typed');
  await page.keyboard.press('Enter');
  await shownAsLink(page, 'A1');
  await page.keyboard.press('ControlOrMeta+Z');
  await page.keyboard.press('ControlOrMeta+Z');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(cell(page, 'A1')).toHaveText('');
  await page.keyboard.press('ControlOrMeta+Y');
  await expect(cell(page, 'A1')).toHaveText('https://example.com/typed');
  await shownAsLink(page, 'A1');

  await reload(page);
  await shownAsLink(page, 'A1');
  // Clearing the cell takes its link off.
  await cell(page, 'A1').click();
  await page.keyboard.press('Delete');
  await page.keyboard.type('plain');
  await page.keyboard.press('Enter');
  await notShownAsLink(page, 'A1');
});

/** Pastes text from another app into the selection, as a paste event brings it. */
async function pasteText(page: Page, pasted: string) {
  await page.getByRole('textbox', { name: 'Cell input' }).evaluate((input, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    input.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, pasted);
}

test('pasting an address makes it a link; copied links paste with their cells', async ({
  page,
}) => {
  await open(page, (sheet) => [
    { type: 'setLink', sheet, row: 0, col: 0, url: 'https://example.com/a', text: 'Docs' },
  ]);
  await cell(page, 'B1').click();
  await pasteText(page, 'www.example.org/pasted');
  await expect(cell(page, 'B1')).toHaveText('www.example.org/pasted');
  await shownAsLink(page, 'B1');
  await pasteText(page, 'not a link');
  await notShownAsLink(page, 'B1');
  await page.keyboard.press('ControlOrMeta+Z');
  await shownAsLink(page, 'B1');

  // Copy and paste within the app, through one clipboard of the events' own.
  await cell(page, 'A1').click();
  await page.getByRole('textbox', { name: 'Cell input' }).evaluate((input) => {
    const data = new DataTransfer();
    const event = (type: string) =>
      new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true });
    input.dispatchEvent(event('copy'));
    (window as unknown as { data: DataTransfer }).data = data;
  });
  await cell(page, 'C3').click();
  await page.getByRole('textbox', { name: 'Cell input' }).evaluate((input) => {
    const data = (window as unknown as { data: DataTransfer }).data;
    input.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(cell(page, 'C3')).toHaveText('Docs');
  await shownAsLink(page, 'C3');
  await reload(page);
  await shownAsLink(page, 'C3');
  await shownAsLink(page, 'B1');
});

test('clear formatting takes links off, keeping the text; a typed address stays', async ({
  page,
}) => {
  await open(page, (sheet) => [
    { type: 'setLink', sheet, row: 0, col: 0, url: 'https://example.com/a', text: 'Docs' },
    { type: 'setCell', sheet, row: 1, col: 0, input: 'https://example.com/b' },
    { type: 'setLink', sheet, row: 1, col: 0, url: 'https://example.com/b' },
  ]);
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(cell(page, 'A1')).toHaveText('Docs');
  await notShownAsLink(page, 'A1');
  await shownAsLink(page, 'A2');
  await page.keyboard.press('ControlOrMeta+Z');
  await shownAsLink(page, 'A1');
});

test('a linked cell with a text colour shows that colour', async ({ page }) => {
  await open(page, (sheet) => [
    { type: 'setLink', sheet, row: 0, col: 0, url: 'example.com', text: 'Red' },
    {
      type: 'setFormat',
      sheet,
      range: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 },
      format: { textColor: '#ff0000' },
    },
  ]);
  await expect(text(page, 'A1')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(text(page, 'A1')).toHaveCSS('text-decoration-line', 'underline');
});

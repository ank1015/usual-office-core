import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Page Layout, its print view and the File menu, as Excel for the web's (spec/reference/excel
// 12, 23, 55, 66): each control does what Excel's does.

import { readFileSync } from 'node:fs';

import { expect, type Locator, type Page, test } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

/** Goes to a cell by the Name box, and types there. */
async function typeAt(page: Page, address: string, text: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
  await page.keyboard.type(`${text}\n`);
}

async function select(page: Page, range: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(range);
  await page.keyboard.press('Enter');
}

async function pageLayout(page: Page) {
  await page.getByRole('tab', { name: 'Page Layout' }).click();
  return page.getByRole('toolbar', { name: 'Page Layout tools' });
}

/** A ribbon menu's item, once its button is pressed. */
function item(page: Page, menu: string, name: string) {
  return page.getByRole('menu', { name: menu, exact: true }).getByRole('menuitem', {
    name,
    exact: true,
  });
}

function printView(page: Page) {
  return page.getByRole('dialog', { name: 'Print', exact: true });
}

async function openPrintView(page: Page) {
  await (await pageLayout(page)).getByRole('button', { name: 'Page Setup' }).click();
  const view = printView(page);
  await expect(view).toBeVisible();
  return view;
}

async function closePrintView(page: Page) {
  await printView(page).getByRole('button', { name: 'Back to workbook' }).click();
  await expect(printView(page)).toBeHidden();
}

async function choose(view: Locator, box: string, choice: string) {
  await view.getByRole('combobox', { name: box, exact: true }).click();
  await view.getByRole('menuitemradio', { name: choice, exact: true }).click();
}

/** The preview's page count, as its navigation says it. */
function pageCount(view: Locator) {
  return view.getByRole('navigation', { name: 'Pages' });
}

async function goToPage(view: Locator, n: number) {
  const box = view.getByRole('textbox', { name: 'Page number' });
  await box.fill(String(n));
  await box.press('Enter');
}

test.describe('Page Layout', () => {
  test('has Excel’s controls: Page Setup, Print Area, Breaks | Sheet Right-to-Left', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    const tools = await pageLayout(page);
    await expect(tools.getByRole('button')).toHaveText([
      'Page Setup',
      'Print Area',
      'Breaks',
      'Sheet Right-to-Left',
    ]);
    await expect(tools.getByRole('group', { name: 'Page Setup' })).toBeVisible();
    await expect(tools.getByRole('group', { name: 'Sheet Options' })).toBeVisible();
  });

  test('Print Area sets what prints, adds to it and clears it', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'first');
    await typeAt(page, 'A2', 'second');
    await typeAt(page, 'D5', 'far');
    const tools = await pageLayout(page);

    await tools.getByRole('button', { name: 'Print Area' }).click();
    await expect(item(page, 'Print Area', 'Clear Print Area')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(item(page, 'Print Area', 'Add to Print Area')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await tools.getByRole('button', { name: 'Print Area' }).click();

    await select(page, 'A1:A2');
    await tools.getByRole('button', { name: 'Print Area' }).click();
    await item(page, 'Print Area', 'Set Print Area').click();
    let view = await openPrintView(page);
    await expect(view.getByLabel('Page 1 of 1')).toContainText('second');
    await expect(view.getByLabel('Page 1 of 1')).not.toContainText('far');
    // Ignore print area prints the whole sheet.
    await view.getByRole('checkbox', { name: 'Ignore print area' }).check();
    await expect(view.getByLabel('Page 1 of 1')).toContainText('far');
    await closePrintView(page);

    await select(page, 'D5');
    await tools.getByRole('button', { name: 'Print Area' }).click();
    await item(page, 'Print Area', 'Add to Print Area').click();
    view = await openPrintView(page);
    // Apart, each area is printed on a page of its own.
    await expect(pageCount(view)).toContainText('of 2');
    await goToPage(view, 2);
    await expect(view.getByLabel('Page 2 of 2')).toContainText('far');
    await closePrintView(page);

    await tools.getByRole('button', { name: 'Print Area' }).click();
    await item(page, 'Print Area', 'Clear Print Area').click();
    await tools.getByRole('button', { name: 'Print Area' }).click();
    await expect(item(page, 'Print Area', 'Clear Print Area')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('Breaks inserts, removes and resets page breaks', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'top');
    await typeAt(page, 'C10', 'bottom');
    const tools = await pageLayout(page);
    const breaks = (name: string) => item(page, 'Breaks', name);

    // There is no break to put before A1.
    await select(page, 'A1');
    await tools.getByRole('button', { name: 'Breaks' }).click();
    await expect(breaks('Insert Page Break')).toHaveAttribute('aria-disabled', 'true');
    await expect(breaks('Remove Page Break')).toHaveAttribute('aria-disabled', 'true');
    await expect(breaks('Reset All Page Breaks')).toHaveAttribute('aria-disabled', 'true');
    await tools.getByRole('button', { name: 'Breaks' }).click();

    // In column A, a break goes above the cell only.
    await select(page, 'A5');
    await tools.getByRole('button', { name: 'Breaks' }).click();
    await breaks('Insert Page Break').click();
    await expect(page.locator('.sheet-page-break-row')).toHaveCSS('border-top-style', 'solid');
    let view = await openPrintView(page);
    await expect(pageCount(view)).toContainText('of 2');
    await expect(view.getByLabel('Page 1 of 2')).toContainText('top');
    await goToPage(view, 2);
    await expect(view.getByLabel('Page 2 of 2')).toContainText('bottom');
    await closePrintView(page);

    await select(page, 'A5');
    await tools.getByRole('button', { name: 'Breaks' }).click();
    await breaks('Remove Page Break').click();
    view = await openPrintView(page);
    await expect(pageCount(view)).toContainText('of 1');
    await closePrintView(page);

    // Elsewhere, above and left of it: four pages.
    await select(page, 'B5');
    await tools.getByRole('button', { name: 'Breaks' }).click();
    await breaks('Insert Page Break').click();
    view = await openPrintView(page);
    await expect(pageCount(view)).toContainText('of 4');
    await closePrintView(page);

    await tools.getByRole('button', { name: 'Breaks' }).click();
    await breaks('Reset All Page Breaks').click();
    view = await openPrintView(page);
    await expect(pageCount(view)).toContainText('of 1');
  });

  test('Sheet Right-to-Left turns the sheet around, and back', async ({ page }) => {
    await newSpreadsheet(page);
    const tools = await pageLayout(page);
    const toggle = tools.getByRole('button', { name: 'Sheet Right-to-Left' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const a = await cell(page, 'A1').boundingBox();
    const b = await cell(page, 'B1').boundingBox();
    if (a === null || b === null) throw new Error('The cells are not shown');
    expect(a.x).toBeGreaterThan(b.x);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('the print view', () => {
  test('is Excel’s: Back to workbook, the preview, the printer and the settings in cards', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'Item');
    const view = await openPrintView(page);
    // The top bar stays.
    await expect(page.getByRole('textbox', { name: 'File name' })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Back to workbook' })).toBeFocused();
    const settings = view.getByRole('complementary', { name: 'Print settings' });
    await expect(settings.getByRole('heading', { name: 'Printer' })).toBeVisible();
    await expect(settings.getByRole('button', { name: 'Print', exact: true })).toBeEnabled();
    await expect(settings.getByRole('combobox', { name: 'Printer' })).toHaveText(
      'My local printer',
    );

    // Excel's defaults.
    const boxes: [string, string][] = [
      ['Print', 'Active sheet'],
      ['Paper size', 'Letter (8.5"x11")'],
      ['Orientation', 'Portrait'],
      ['Page margins', 'Normal'],
      ['Scaling', 'No scaling'],
    ];
    for (const [name, value] of boxes)
      await expect(settings.getByRole('combobox', { name, exact: true })).toHaveText(value);
    for (const name of [
      'Ignore print area',
      'Gridlines',
      'Row and column headings',
      'Black and white',
      'Horizontally',
      'Vertically',
    ])
      await expect(settings.getByRole('checkbox', { name, exact: true })).not.toBeChecked();

    // Each card folds away, and opens again.
    const card = settings.getByRole('button', { name: 'Page setup' });
    await expect(card).toHaveAttribute('aria-expanded', 'true');
    await card.click();
    await expect(settings.getByRole('combobox', { name: 'Paper size' })).toBeHidden();
    await card.click();
    await expect(settings.getByRole('combobox', { name: 'Paper size' })).toBeVisible();
    for (const name of ['Format options', 'Headers and footers', 'Print titles'])
      await expect(settings.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('Escape');
    await expect(view).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  });

  test('pages go by with the arrows and the page box', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A100', 'last');
    const view = await openPrintView(page);
    await expect(view.getByLabel('Page 1 of 3')).toBeVisible();
    await expect(view.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    await view.getByRole('button', { name: 'Next page' }).click();
    await expect(view.getByLabel('Page 2 of 3')).toBeVisible();
    await view.getByRole('button', { name: 'Next page' }).click();
    await expect(view.getByLabel('Page 3 of 3')).toContainText('last');
    await expect(view.getByRole('button', { name: 'Next page' })).toBeDisabled();
    await view.getByRole('button', { name: 'Previous page' }).click();
    await expect(view.getByLabel('Page 2 of 3')).toBeVisible();
    await goToPage(view, 1);
    await expect(view.getByLabel('Page 1 of 3')).toBeVisible();
  });

  test('its settings are the sheet’s, kept and undone as each change', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'Item');
    let view = await openPrintView(page);
    await choose(view, 'Orientation', 'Landscape');
    await choose(view, 'Paper size', 'A4 (8.27"x11.69")');
    await view.getByRole('checkbox', { name: 'Gridlines' }).check();
    await closePrintView(page);

    view = await openPrintView(page);
    await expect(view.getByRole('combobox', { name: 'Orientation' })).toHaveText('Landscape');
    await expect(view.getByRole('combobox', { name: 'Paper size' })).toHaveText(
      'A4 (8.27"x11.69")',
    );
    await expect(view.getByRole('checkbox', { name: 'Gridlines' })).toBeChecked();
    await closePrintView(page);

    await page.keyboard.press('ControlOrMeta+z');
    view = await openPrintView(page);
    await expect(view.getByRole('checkbox', { name: 'Gridlines' })).not.toBeChecked();
    await expect(view.getByRole('combobox', { name: 'Paper size' })).toHaveText(
      'A4 (8.27"x11.69")',
    );
    await closePrintView(page);

    // Kept with the file.
    await expect(page.getByRole('status')).toHaveText('Saved to this device');
    await page.reload();
    await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
    view = await openPrintView(page);
    await expect(view.getByRole('combobox', { name: 'Orientation' })).toHaveText('Landscape');
  });

  test('Print chooses the active sheet, the entire workbook or the selection', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'one');
    await typeAt(page, 'C3', 'corner');
    await addGrid(page);
    await typeAt(page, 'A1', 'two');
    const first = page.getByRole('tab', { name: 'Sheet1', exact: true });
    await first.click();
    await expect(page.locator('.sheet-surface')).toHaveAttribute(
      'data-sheet',
      (await first.getAttribute('data-sheet-id')) ?? '',
    );
    await select(page, 'C3');
    const view = await openPrintView(page);
    await expect(view.getByLabel('Page 1 of 1')).toContainText('one');
    await choose(view, 'Print', 'Entire workbook');
    await expect(pageCount(view)).toContainText('of 2');
    await goToPage(view, 2);
    await expect(view.getByLabel('Page 2 of 2')).toContainText('two');
    await choose(view, 'Print', 'Selection');
    await expect(view.getByLabel('Page 1 of 1')).toContainText('corner');
    await expect(view.getByLabel('Page 1 of 1')).not.toContainText('one');
  });

  test('Orientation, Paper size, Page margins and Scaling lay out the pages', async ({ page }) => {
    await newSpreadsheet(page);
    // Twelve columns: wider than Letter's portrait page between normal margins.
    await typeAt(page, 'L1', 'wide');
    await typeAt(page, 'A120', 'long');
    await expect(page.locator('.sheet-page-break-row')).toHaveCount(0);
    await expect(page.locator('.sheet-page-break-column')).toHaveCount(0);
    const grid = page.getByRole('grid', { name: 'Sheet' });
    const scroll = () => grid.evaluate((el) => [el.scrollLeft, el.scrollTop]);
    const original = await scroll();
    const view = await openPrintView(page);
    await expect(pageCount(view)).toContainText('of 6');
    await view.getByRole('combobox', { name: 'Paper size' }).click();
    const paper = view.getByRole('menu', { name: 'Paper size' });
    await expect(paper).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(paper.getByRole('menuitemradio', { name: /Letter/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(paper.getByRole('menuitemradio', { name: /B4/ })).toHaveText('B4 (10.12"x14.33")');
    await expect(paper.getByRole('menuitemradio', { name: /B5/ })).toHaveText('B5 (7.17"x10.12")');
    await page.keyboard.press('Escape');
    await closePrintView(page);
    await expect.poll(scroll).toEqual(original);
    await expect(page.locator('.sheet-page-break-column')).toHaveCSS(
      'border-inline-start-style',
      'dashed',
    );
    await openPrintView(page);

    await choose(view, 'Orientation', 'Landscape');
    const shown = view.getByLabel(/^Page 1 of/);
    const box = await shown.boundingBox();
    if (box === null) throw new Error('The page is not shown');
    expect(box.width).toBeGreaterThan(box.height);
    await choose(view, 'Orientation', 'Portrait');

    await choose(view, 'Page margins', 'Narrow');
    // Narrow margins leave room for the twelve columns.
    await expect(pageCount(view)).toContainText('of 3');
    await choose(view, 'Page margins', 'Wide');
    await expect(pageCount(view)).toContainText('of 6');

    await view.getByRole('combobox', { name: 'Page margins' }).click();
    await expect(view.getByRole('menuitemradio', { name: 'Narrow' })).toContainText('Left: 0.25″');
    await view.getByRole('menuitemradio', { name: 'Custom margins…' }).click();
    const margins = page.getByRole('dialog', { name: 'Custom Margins' });
    await margins.getByRole('spinbutton', { name: 'Left (inches)' }).fill('0.2');
    await margins.getByRole('spinbutton', { name: 'Right (inches)' }).fill('0.2');
    await margins.getByRole('button', { name: 'OK' }).click();
    await expect(margins).toBeHidden();
    await expect(view.getByRole('combobox', { name: 'Page margins' })).toHaveText('Custom margins');
    await expect(pageCount(view)).toContainText('of 3');

    await choose(view, 'Scaling', 'Fit all columns on one page');
    await expect(pageCount(view)).toContainText('of 3');
    await choose(view, 'Scaling', 'Fit all rows on one page');
    await expect(pageCount(view)).toContainText('of 1');
    await choose(view, 'Scaling', 'Fit sheet on one page');
    await expect(pageCount(view)).toContainText('of 1');
    await choose(view, 'Scaling', 'No scaling');
    await expect(pageCount(view)).toContainText('of 3');

    await view.getByRole('combobox', { name: 'Scaling' }).click();
    await view.getByRole('menuitemradio', { name: 'Custom scaling…' }).click();
    const scaling = page.getByRole('dialog', { name: 'Custom Scaling' });
    await scaling.getByRole('spinbutton', { name: 'Percent of normal size' }).fill('5');
    await expect(scaling.getByRole('button', { name: 'OK' })).toBeDisabled();
    await scaling.getByRole('spinbutton', { name: 'Percent of normal size' }).fill('50');
    await scaling.getByRole('button', { name: 'OK' }).click();
    await expect(view.getByRole('combobox', { name: 'Scaling' })).toHaveText('Custom scaling');
    await expect(pageCount(view)).toContainText('of 2');

    await view.getByRole('combobox', { name: 'Scaling' }).click();
    await view.getByRole('menuitemradio', { name: 'Custom scaling…' }).click();
    await scaling.getByRole('radio', { name: /Fit to/ }).check();
    await scaling.getByRole('spinbutton', { name: 'Pages wide' }).fill('1');
    await scaling.getByRole('spinbutton', { name: 'Pages tall' }).fill('1');
    await scaling.getByRole('button', { name: 'OK' }).click();
    await expect(pageCount(view)).toContainText('of 1');
  });

  test('Format options draw gridlines and headings, and center the cells', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'Item');
    const view = await openPrintView(page);
    const printed = view.getByLabel('Page 1 of 1');
    const text = printed.getByText('Item', { exact: true });
    const border = () =>
      text.evaluate((el) => getComputedStyle(el.parentElement ?? el).borderRightStyle);
    expect(await border()).toBe('none');
    await view.getByRole('checkbox', { name: 'Gridlines' }).check();
    await expect.poll(border).toBe('solid');

    await view.getByRole('checkbox', { name: 'Row and column headings' }).check();
    await expect(printed.getByText('A', { exact: true })).toBeVisible();
    await expect(printed.getByText('1', { exact: true })).toBeVisible();

    const left = async () => (await text.boundingBox())?.x ?? 0;
    const before = await left();
    await view.getByRole('checkbox', { name: 'Horizontally' }).check();
    await expect.poll(left).toBeGreaterThan(before + 100);
    await view.getByRole('checkbox', { name: 'Vertically' }).check();
    await view.getByRole('checkbox', { name: 'Black and white' }).check();
    await expect(view.getByRole('checkbox', { name: 'Black and white' })).toBeChecked();
    await expect(view.getByRole('checkbox', { name: 'Vertically' })).toBeChecked();
  });

  test('headers and footers show Excel’s codes, with a different first page', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A100', 'last');
    const view = await openPrintView(page);
    const footer = view.getByRole('textbox', { name: 'Footer center' });
    await footer.fill('Page &P of &N');
    await footer.press('Enter');
    await expect(view.getByLabel('Page 1 of 3')).toContainText('Page 1 of 3');

    // The codes go where the keyboard is.
    await view.getByRole('textbox', { name: 'Header left' }).click();
    await view.getByRole('button', { name: 'Insert Sheet name' }).click();
    await expect(view.getByRole('textbox', { name: 'Header left' })).toHaveValue('&A');
    await view.getByRole('textbox', { name: 'Header right' }).click();
    await view.getByRole('button', { name: 'Insert File name' }).click();
    await expect(view.getByLabel('Page 1 of 3')).toContainText('Sheet1');
    await expect(view.getByLabel('Page 1 of 3')).toContainText('Untitled workbook');

    await view.getByRole('checkbox', { name: 'Different first page' }).check();
    const cover = view.getByRole('textbox', { name: 'First page header center' });
    await cover.fill('Cover');
    await cover.press('Enter');
    await expect(view.getByLabel('Page 1 of 3')).toContainText('Cover');
    await expect(view.getByLabel('Page 1 of 3')).not.toContainText('Sheet1');
    await view.getByRole('button', { name: 'Next page' }).click();
    await expect(view.getByLabel('Page 2 of 3')).toContainText('Page 2 of 3');
    await expect(view.getByLabel('Page 2 of 3')).toContainText('Sheet1');
  });

  test('a header’s formatting codes are drawn: bold, italic, underline, font, size, colour', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'Item');
    const view = await openPrintView(page);
    const header = view.getByRole('textbox', { name: 'Header center' });
    await header.fill('&"Georgia,Italic"&B&16Report&B &UQ&U&KFF0000 page &P');
    await header.press('Enter');
    const sheet = view.getByLabel('Page 1 of 1');
    await expect(sheet).toContainText('Report Q page 1');
    // The codes are not shown as text.
    await expect(sheet).not.toContainText('&');
    const report = sheet.getByText('Report', { exact: true });
    await expect(report).toHaveCSS('font-weight', '700');
    await expect(report).toHaveCSS('font-style', 'italic');
    await expect(report).toHaveCSS('font-family', /^"?Georgia/);
    await expect(report).toHaveCSS('font-size', '21.3333px');
    const q = sheet.getByText('Q', { exact: true });
    await expect(q).toHaveCSS('font-weight', '400');
    await expect(q).toHaveCSS('text-decoration-line', 'underline');
    await expect(sheet.getByText('page 1', { exact: true })).toHaveCSS('color', 'rgb(255, 0, 0)');
    await page.screenshot({ path: test.info().outputPath('header.png') });
  });

  test('print titles repeat on every page, and pages go down or over first', async ({ page }) => {
    await newSpreadsheet(page);
    await typeAt(page, 'A1', 'Title');
    await typeAt(page, 'A100', 'last');
    await typeAt(page, 'L1', 'wide');
    const view = await openPrintView(page);
    await goToPage(view, 2);
    await expect(view.getByLabel('Page 2 of 6')).not.toContainText('Title');

    const rows = view.getByRole('textbox', { name: 'Rows to repeat at top' });
    await rows.fill('abc');
    await rows.press('Enter');
    await expect(rows).toHaveAttribute('aria-invalid', 'true');
    await rows.fill('$1:$1');
    await rows.press('Enter');
    await expect(rows).not.toHaveAttribute('aria-invalid');
    await expect(view.getByLabel('Page 2 of 6')).toContainText('Title');

    // Down, then over: the second page is below the first.
    await expect(view.getByLabel('Page 2 of 6')).not.toContainText('wide');
    await view.getByRole('radio', { name: 'Over, then down' }).check();
    await expect(view.getByLabel('Page 2 of 6')).toContainText('wide');

    const columns = view.getByRole('textbox', { name: 'Columns to repeat at left' });
    await columns.fill('A:A');
    await columns.press('Enter');
    await expect(columns).toHaveValue('$A:$A');
    await expect(view.getByLabel('Page 2 of 6')).toContainText('Title');
  });
});

function file(page: Page) {
  return page.getByRole('menu', { name: 'File', exact: true });
}

async function openFile(page: Page, ...path: string[]) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  let menu = file(page);
  for (const [i, name] of path.entries()) {
    await menu.getByRole('menuitem', { name, exact: true }).click();
    if (i < path.length - 1) menu = page.getByRole('menu', { name, exact: true });
  }
}

async function rename(page: Page, name: string) {
  await openFile(page, 'Rename');
  const box = page.getByRole('textbox', { name: 'File name' });
  await expect(box).toBeFocused();
  await box.fill(name);
  await box.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

test.describe('the File menu', () => {
  test('is Excel’s: the saved line, then its commands', async ({ page }) => {
    await newSpreadsheet(page);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    const menu = file(page);
    await expect(menu.getByText('Saved to this device')).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText([
      'New',
      'Open',
      'Create a Copy',
      'Export',
      'Version History',
      'Print',
      'Rename',
      'Delete',
      'Info',
      'Options',
    ]);
  });

  test('New opens a blank workbook, and Open the recent ones', async ({ page }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('kept\n');
    await rename(page, 'Budget');
    const first = page.url();

    await openFile(page, 'New', 'Blank workbook');
    await expect.poll(() => page.url()).not.toBe(first);
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Untitled workbook');
    await expect(page.getByRole('tab', { name: 'Document 1' })).toBeVisible();

    await openFile(page, 'Open');
    const open = page.getByRole('menu', { name: 'Open', exact: true });
    await expect(open.getByText('Recently Opened')).toBeVisible();
    await open.getByRole('menuitem', { name: 'Budget' }).click();
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Budget');
    await expect(cell(page, 'A1')).toHaveText('kept');
  });

  test('Create a Copy downloads the grids or copies the workbook on this device', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('kept\n');
    await rename(page, 'Budget');

    const downloading = page.waitForEvent('download');
    await openFile(page, 'Create a Copy', 'Download a copy');
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('Budget.usheet');

    await openFile(page, 'Create a Copy', 'Create a copy on this device');
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Copy of Budget');
    await expect(cell(page, 'A1')).toHaveText('kept');
  });

  test('Export downloads the workbook and the sheet as CSV, and prints to PDF', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('Item\nRent, food\n');
    await typeAt(page, 'B1', 'Cost');
    await page.keyboard.type('1200\n');
    await rename(page, 'Budget');

    let downloading = page.waitForEvent('download');
    await openFile(page, 'Export', 'Download as Workbook (.usheet)');
    expect((await downloading).suggestedFilename()).toBe('Budget.usheet');

    downloading = page.waitForEvent('download');
    await openFile(page, 'Export', 'Download as CSV UTF-8 (.csv)');
    const csv = await downloading;
    expect(csv.suggestedFilename()).toBe('Sheet1.csv');
    expect(readFileSync(await csv.path(), 'utf8')).toBe('﻿Item,Cost\r\n"Rent, food",1200\r\n');

    await openFile(page, 'Export', 'Download as PDF (.pdf)');
    await expect(printView(page)).toBeVisible();
  });

  test('Print opens the print view, Rename the file name, and Info tells of the file', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('Item\n');
    await openFile(page, 'Print');
    await expect(printView(page)).toBeVisible();
    await closePrintView(page);

    await rename(page, 'Budget');
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Budget');

    await openFile(page, 'Info');
    const info = page.getByRole('menu', { name: 'Info' }).getByRole('definition');
    await expect(info.first()).toHaveText('Budget');
    await expect(info.nth(1)).toHaveText('1');
    await expect(info.nth(2)).toHaveText('1');
    await expect(info.nth(3)).toHaveText('This device');
    await expect(info.nth(4)).toHaveText(/^\d+(\.\d)? (bytes|KB)$/);
  });
});

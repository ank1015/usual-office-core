import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// A sheet at Excel's size: 1,048,576 rows and 16,384 columns, scrolled as Excel scrolls it.

import { expect, type Locator, type Page, test } from '@playwright/test';

const LAST = 'XFD1048576';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(grid(page)).toBeVisible();
}

const grid = (page: Page) => page.getByRole('grid', { name: 'Sheet', exact: true });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const columnHeader = (page: Page, name: string) =>
  page.getByRole('columnheader', { name, exact: true });
const rowHeader = (page: Page, name: string) => page.getByRole('rowheader', { name, exact: true });

async function goTo(page: Page, address: string) {
  await nameBox(page).fill(address);
  await nameBox(page).press('Enter');
}

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not shown');
  return found;
}

test('the name box goes to the last cell, XFD1048576, and Ctrl+Home back to A1', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await goTo(page, LAST);
  await expect(nameBox(page)).toHaveValue(LAST);
  await expect(cell(page, LAST)).toBeInViewport({ ratio: 1 });
  await expect(columnHeader(page, 'XFD')).toBeInViewport({ ratio: 1 });
  await expect(rowHeader(page, '1048576')).toBeInViewport({ ratio: 1 });
  await page.keyboard.type('end');
  await page.keyboard.press('Enter');
  // Enter on the last row stays there.
  await expect(cell(page, LAST)).toHaveText('end');

  await page.keyboard.press('ControlOrMeta+Home');
  await expect(nameBox(page)).toHaveValue('A1');
  await expect(cell(page, 'A1')).toBeInViewport({ ratio: 1 });
  // Ctrl+End: the last row and last column with anything in them.
  await page.keyboard.press('ControlOrMeta+End');
  await expect(nameBox(page)).toHaveValue(LAST);
  await expect(cell(page, LAST)).toBeInViewport({ ratio: 1 });
});

test('Ctrl+End goes to the used range’s last row and column, not the sheet’s', async ({ page }) => {
  await newSpreadsheet(page);
  await goTo(page, 'C40');
  await page.keyboard.type('x\n');
  await goTo(page, 'F7');
  await page.keyboard.type('y\n');
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('ControlOrMeta+End');
  await expect(nameBox(page)).toHaveValue('F40');
  // Ctrl+Down from the end of the data goes to the sheet's last row.
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await expect(nameBox(page)).toHaveValue('F1048576');
  await page.keyboard.press('ControlOrMeta+ArrowRight');
  await expect(nameBox(page)).toHaveValue(LAST);
});

test('no Add rows footer: scrolling goes on past the used rows', async ({ page }) => {
  await newSpreadsheet(page);
  await expect(page.getByRole('textbox', { name: 'Rows to add' })).toHaveCount(0);
  const heights: number[] = [];
  for (let i = 0; i < 3; i++) {
    await grid(page).evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect
      .poll(() => grid(page).evaluate((element) => element.scrollHeight))
      .toBeGreaterThan(heights.at(-1) ?? 0);
    heights.push(await grid(page).evaluate((element) => element.scrollHeight));
  }
  // Each time at the end, the grid went on further.
  expect(heights[2]).toBeGreaterThan(heights[0] ?? 0);
  // No Add rows footer under the cells (the sheet bar's Add is another).
  await expect(grid(page).getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
});

test('a selection on row 1 and column A draws no line of its own over the headers', async ({
  page,
}) => {
  await newSpreadsheet(page);
  // The cell's top and left edges are where the headers end: nothing drawn above or before it.
  const a1 = await box(cell(page, 'A1'));
  const header = await box(columnHeader(page, 'A'));
  const row = await box(rowHeader(page, '1'));
  expect(Math.abs(a1.y - (header.y + header.height))).toBeLessThanOrEqual(1);
  expect(Math.abs(a1.x - (row.x + row.width))).toBeLessThanOrEqual(1);
  const outline = await cell(page, 'A1').evaluate((element) => {
    const style = getComputedStyle(element, '::after');
    return { top: style.borderTopWidth, left: style.borderLeftWidth, inset: style.top };
  });
  expect(outline).toEqual({ top: '0px', left: '0px', inset: '0px' });
  // The headers are highlighted with Excel's green line on their inner edge.
  await expect(columnHeader(page, 'A')).toHaveAttribute('data-on', 'true');
  await expect(rowHeader(page, '1')).toHaveAttribute('data-on', 'true');
  for (const shadow of [
    await columnHeader(page, 'A').evaluate((element) => getComputedStyle(element).boxShadow),
    await rowHeader(page, '1').evaluate((element) => getComputedStyle(element).boxShadow),
  ])
    expect(shadow).toMatch(/-2px/);

  // The whole column A and the whole row 1 alike.
  await columnHeader(page, 'A').click();
  const column = await cell(page, 'A5').evaluate((element) => {
    const style = getComputedStyle(element, '::after');
    return [style.borderLeftWidth, style.borderRightWidth];
  });
  expect(column).toEqual(['0px', '2px']);
  await rowHeader(page, '1').click();
  const top = await cell(page, 'C1').evaluate((element) => {
    const style = getComputedStyle(element, '::after');
    return [style.borderTopWidth, style.borderBottomWidth];
  });
  expect(top).toEqual(['0px', '2px']);
});

test('inserting rows that would push cells off the sheet shows Excel’s message', async ({
  page,
}) => {
  // Wide enough for the Home tab's Insert button.
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSpreadsheet(page);
  await goTo(page, 'A1048576');
  await page.keyboard.type('last\n');
  await goTo(page, 'B2');
  await page.getByRole('button', { name: 'Insert options' }).click();
  await page.getByRole('menuitem', { name: 'Insert Rows Above' }).click();
  const message = page.getByRole('dialog', { name: "Can't insert cells" });
  await expect(message).toBeVisible();
  await expect(message).toContainText(
    "To prevent possible loss of data, nonblank cells can't be shifted off of the worksheet.",
  );
  await message.getByRole('button', { name: 'OK' }).click();
  await expect(message).toHaveCount(0);
  // Nothing moved.
  await goTo(page, 'A1048576');
  await expect(cell(page, 'A1048576')).toHaveText('last');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a fill on a whole column paints every row, down to the last', async ({ page }) => {
  await newSpreadsheet(page);
  await columnHeader(page, 'C').click();
  await expect(nameBox(page)).toHaveAttribute('title', 'C:C');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.getByRole('button', { name: 'Fill Color options' }).click();
  await page
    .getByRole('dialog', { name: 'Fill Color' })
    .getByRole('menuitemradio', { name: 'Green', exact: true })
    .click();
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  const fill = async (address: string) =>
    cell(page, address).evaluate((element) => getComputedStyle(element).backgroundColor);
  const filled = 'rgb(0, 176, 80)';
  await goTo(page, 'D2');
  expect(await fill('C2')).toBe(filled);
  for (const address of ['C500000', 'C1048576']) {
    await goTo(page, address);
    await expect(cell(page, address)).toBeInViewport({ ratio: 1 });
    await page.keyboard.type('far\n');
    await expect(cell(page, address)).toHaveText('far');
    await goTo(page, `D${address.slice(1)}`);
    // Not selected now: its own fill shows.
    expect(await fill(address)).toBe(filled);
    const weight = await cell(page, address).evaluate((element) => {
      const text = element.querySelector('span');
      return text === null ? '' : getComputedStyle(text).fontWeight;
    });
    expect(Number(weight)).toBeGreaterThanOrEqual(600);
  }
});

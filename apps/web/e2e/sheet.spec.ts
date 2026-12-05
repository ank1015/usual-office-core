import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

test('what is typed goes into the cells, as fast as it is typed', async ({ page }) => {
  await newSpreadsheet(page);
  // No waiting between keys: an agent, or a quick typist, types like this.
  await page.keyboard.type('Item');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Cost\n');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('Rent');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1200\ntrue\n');

  await expect(cell(page, 'A1')).toHaveText('Item');
  await expect(cell(page, 'B1')).toHaveText('Cost');
  await expect(cell(page, 'A2')).toHaveText('Rent');
  await expect(cell(page, 'B2')).toHaveText('1200');
  // Enter after a Tab goes back to the column the Tab began in, as in Sheets.
  await expect(cell(page, 'A3')).toHaveText('TRUE');
});

test('keyboard navigation reveals cells beyond the grid viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await newSpreadsheet(page);

  for (let col = 0; col < 13; col++) await page.keyboard.press('ArrowRight');
  const n1 = cell(page, 'N1');
  await expect(n1).toHaveAttribute('aria-selected', 'true');
  await expect(n1).toBeInViewport({ ratio: 1 });
  await page.keyboard.type('42');
  await page.keyboard.press('Enter');
  await expect(n1).toHaveText('42');
  await expect(n1).toBeInViewport({ ratio: 1 });

  for (let row = 0; row < 30; row++) await page.keyboard.press('ArrowDown');
  const n32 = cell(page, 'N32');
  await expect(n32).toHaveAttribute('aria-selected', 'true');
  await expect(n32).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
});

test('a label wider than the default column remains readable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await newSpreadsheet(page);
  await page.keyboard.type('Monthly budget');
  await page.keyboard.press('Enter');

  const a1 = cell(page, 'A1');
  await expect(a1).toHaveText('Monthly budget');
  await expect(a1).toBeInViewport({ ratio: 1 });
  const label = () =>
    a1.evaluate(async (element) => {
      await document.fonts.ready;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const text = walker.nextNode();
      if (!text?.parentElement) throw new Error('The label has no rendered text container');
      const container = text.parentElement;
      return {
        clipped: container.scrollWidth > container.clientWidth,
        right: container.getBoundingClientRect().right,
      };
    });
  const a1Box = await a1.boundingBox();
  if (!a1Box) throw new Error('A1 is not shown');
  expect(a1Box.width).toBe(64);
  const inEmptySpace = await label();
  expect(inEmptySpace.clipped).toBe(false);
  expect(inEmptySpace.right).toBeGreaterThan(a1Box.x + a1Box.width);

  await cell(page, 'B1').click();
  await page.keyboard.type('Next\n');
  await expect(cell(page, 'B1')).toHaveText('Next');
  const blocked = await label();
  expect(blocked.clipped).toBe(true);
  expect(blocked.right).toBeLessThanOrEqual(a1Box.x + a1Box.width);
});

test('clicking a partially visible cell reveals it without scrolling during a range drag', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await newSpreadsheet(page);
  const sheet = page.getByRole('grid', { name: 'Sheet', exact: true });
  // The last column partly in view at 1280 pixels, and the one before it.
  const m1 = cell(page, 'T1');
  const l2 = cell(page, 'S2');
  const name = page.getByRole('textbox', { name: 'Name box', exact: true });
  await expect(m1).toBeInViewport();
  await expect(l2).toBeInViewport({ ratio: 1 });
  const m1Box = await m1.boundingBox();
  const l2Box = await l2.boundingBox();
  if (!m1Box || !l2Box) throw new Error('The drag endpoints are not shown');
  const right = await sheet.evaluate((el) => el.getBoundingClientRect().left + el.clientWidth);
  const start = { x: right - 2, y: m1Box.y + m1Box.height / 2 };
  expect(start.x).toBeGreaterThan(m1Box.x);
  expect(right).toBeLessThan(m1Box.x + m1Box.width);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await expect(name).toHaveValue('T1');
  expect(await sheet.evaluate((el) => el.scrollLeft)).toBe(0);
  await page.mouse.move(l2Box.x + l2Box.width / 2, l2Box.y + l2Box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(name).toHaveValue('S1:T2');
  expect(await sheet.evaluate((el) => el.scrollLeft)).toBe(0);

  await page.mouse.click(start.x, start.y);
  await expect(name).toHaveValue('T1');
  await expect(m1).toBeInViewport({ ratio: 1 });
  // Scrolled as little as shows it clear of the scroll bar over the cells' right edge.
  expect(await sheet.evaluate((el) => el.scrollLeft)).toBe(m1Box.x + m1Box.width - right + 10);
});

test('a spreadsheet is still there after a reload', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('textbox', { name: 'File name' }).fill('Budget');
  await page.keyboard.press('Enter');
  await cell(page, 'C4').click();
  await page.keyboard.type('42\n');
  await saved(page);

  await page.reload();
  await expect(cell(page, 'C4')).toHaveText('42');
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Budget');

  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Budget' })).toBeVisible();
});

test('editing a cell keeps or drops what was typed', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('first\n');
  await page.keyboard.press('ArrowUp');

  // Escape drops the edit.
  await page.keyboard.type('second');
  await page.keyboard.press('Escape');
  await expect(cell(page, 'A1')).toHaveText('first');

  // Enter on a cell edits what it has.
  await page.keyboard.press('Enter');
  await page.keyboard.type(' and more\n');
  await expect(cell(page, 'A1')).toHaveText('first and more');

  // Delete empties it.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Delete');
  await expect(cell(page, 'A1')).toHaveText('');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('');
});

test('double-clicking a cell still edits its input in the formula bar', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await page.keyboard.type('first\n');

  await cell(page, 'B2').dblclick();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  await expect(input).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more\n');
  await expect(cell(page, 'B2')).toHaveText('first and more');
  await expect(cell(page, 'B3')).toHaveAttribute('aria-selected', 'true');
});

test('a file can be deleted from the workspace', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('textbox', { name: 'File name' }).fill('To delete');
  await page.keyboard.press('Enter');
  await saved(page);
  await page.goto('/');

  await page.getByRole('button', { name: 'More actions for To delete' }).click();
  await page
    .getByRole('menu', { name: 'Actions for To delete' })
    .getByRole('menuitem', { name: 'Delete' })
    .click();
  await page
    .getByRole('dialog', { name: 'Delete To delete?' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(page.getByRole('link', { name: 'To delete' })).toHaveCount(0);
});

test('leaving a sheet name edit by clicking another tab opens that sheet', async ({ page }) => {
  await newSpreadsheet(page);
  const tabs = page.getByRole('tablist', { name: 'Sheets' });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await tabs.getByRole('tab', { name: 'Sheet1' }).dblclick();
  const name = tabs.getByRole('textbox', { name: 'Sheet name' });
  // Typing replaces the selected name; clicking away keeps the changed name.
  await page.keyboard.type('sHeEt1');
  await expect(name).toHaveValue('sHeEt1');
  await tabs.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(tabs.getByRole('tab')).toHaveText(['sHeEt1', 'Sheet2']);
  await expect(tabs.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Add', exact: true }).click();

  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await expect(tabs.getByRole('tab')).toHaveText(['sHeEt1', 'Sheet2', 'Sheet3']);
});

test('renaming the open sheet refreshes formulas without reopening it', async ({ page }) => {
  await newSpreadsheet(page);
  const bar = page.getByRole('textbox', { name: 'Cell input' });
  for (const [address, input] of [
    ['A1', '2'],
    ['A2', '=Sheet1!A1*21'],
    ['D2', '=Spending!A1+1'],
  ] as const) {
    await cell(page, address).click();
    await bar.fill(input);
    await bar.press('Enter');
  }
  await expect(cell(page, 'A2')).toHaveText('42');
  await expect(cell(page, 'D2')).toHaveText('#REF!');

  const tabs = page.getByRole('tablist', { name: 'Sheets' });
  await tabs.getByRole('tab', { name: 'Sheet1' }).dblclick();
  const name = tabs.getByRole('textbox', { name: 'Sheet name' });
  await name.fill('Spending');
  await name.press('Enter');
  await expect(tabs.getByRole('tab', { name: 'Spending', selected: true })).toBeVisible();
  // Spending!A1 now gives 2, so the previously missing reference gives 2 + 1.
  await expect.soft(cell(page, 'D2')).toHaveText('3');
  await cell(page, 'A2').click();
  await expect(bar).toHaveValue('=Spending!A1*21');
  await expect(cell(page, 'A2')).toHaveText('42');
});

test('adding a sheet while renaming uses the name just entered', async ({ page }) => {
  await newSpreadsheet(page);
  const tabs = page.getByRole('tablist', { name: 'Sheets' });
  await tabs.getByRole('tab', { name: 'Sheet1' }).dblclick();
  await tabs.getByRole('textbox', { name: 'Sheet name' }).fill('Sheet2');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();

  // The rename freed Sheet1 before the add chose the first free name.
  await expect(tabs.getByRole('tab')).toHaveText(['Sheet2', 'Sheet1']);
  await expect(tabs.getByRole('tab', { name: 'Sheet1' })).toHaveAttribute('aria-selected', 'true');
});

test('adding a sheet while leaving an invalid rename still shows the refusal', async ({ page }) => {
  await newSpreadsheet(page);
  const tabs = page.getByRole('tablist', { name: 'Sheets' });
  await tabs.getByRole('tab', { name: 'Sheet1' }).dblclick();
  await tabs.getByRole('textbox', { name: 'Sheet name' }).fill('a/b');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();

  await expect(tabs.getByRole('tab')).toHaveText(['Sheet1', 'Sheet2']);
  await expect(tabs.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('alert')).toContainText('"a/b" is not a sheet name: it has one of');
});

test('adding a sheet keeps its selected tab and Add in view on a narrow screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await newSpreadsheet(page);
  const tabs = page.getByRole('tablist', { name: 'Sheets' });
  const add = page.getByRole('button', { name: 'Add', exact: true });
  const addSheet = async () => {
    await add.click();
    await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  };
  for (let n = 2; n <= 4; n++) await addSheet();
  await expect(add).toBeInViewport({ ratio: 1 });
  await addSheet();

  const added = tabs.getByRole('tab', { name: 'Sheet5', selected: true });
  await expect(added).toBeInViewport({ ratio: 1 });
  await expect(add).toBeInViewport({ ratio: 1 });
});

async function abortNextFileWrite(page: Page) {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, value, key);
      this.transaction.abort();
      return request;
    };
  });
}

test('a saved rename does not hide a failed workbook save', async ({ page, context }) => {
  await newSpreadsheet(page);
  await abortNextFileWrite(page);
  await cell(page, 'A1').click();
  await page.keyboard.type('Needs saving\n');
  await expect(page.getByRole('status')).toHaveText('Not saved');

  const name = page.getByRole('textbox', { name: 'File name' });
  await name.fill('Budget');
  await name.press('Enter');
  const reader = await context.newPage();
  await reader.goto(page.url());
  await expect(reader.getByRole('textbox', { name: 'File name' })).toHaveValue('Budget');
  await expect(cell(reader, 'A1')).toHaveText('');
  await expect(page.getByRole('status')).toHaveText('Not saved');

  await cell(page, 'B1').click();
  await page.keyboard.type('Next edit\n');
  await saved(page);
  await page.reload();
  await expect(cell(page, 'A1')).toHaveText('Needs saving');
  await expect(cell(page, 'B1')).toHaveText('Next edit');
});

test('a saved workbook does not hide a failed rename, which can be resubmitted', async ({
  page,
  context,
}) => {
  await newSpreadsheet(page);
  await abortNextFileWrite(page);
  const name = page.getByRole('textbox', { name: 'File name' });
  await name.fill('Budget');
  await name.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Not saved');

  await cell(page, 'A1').click();
  await page.keyboard.type('Stored in the workbook\n');
  const reader = await context.newPage();
  await reader.goto(page.url());
  await expect(cell(reader, 'A1')).toHaveText('Stored in the workbook');
  await expect(reader.getByRole('textbox', { name: 'File name' })).toHaveValue('Untitled workbook');
  await expect(page.getByRole('status')).toHaveText('Not saved');

  await name.press('Enter');
  await saved(page);
  await page.reload();
  await expect(name).toHaveValue('Budget');
  await expect(cell(page, 'A1')).toHaveText('Stored in the workbook');
});

test('a stored cell edit leaves a failed title dirty until it is explicitly saved', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await abortNextFileWrite(page);
  const title = page.getByRole('textbox', { name: 'File name' });
  await title.fill('Keep this title');
  await title.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Not saved');
  await cell(page, 'A1').click();
  await page.keyboard.type('keep this cell\n');
  await expect(cell(page, 'A1')).toHaveText('keep this cell');
  await expect(page.getByRole('status')).toHaveText('Not saved');
  await title.press('Enter');
  await saved(page);
  await page.reload();
  await expect(title).toHaveValue('Keep this title');
  await expect(cell(page, 'A1')).toHaveText('keep this cell');
});

test('Enter after Tabs goes to the next row of the column the Tabs began in', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  for (const [text, key] of [
    ['Rent', 'Tab'],
    ['1200', 'Tab'],
    ['12', 'Enter'],
    ['Food', 'Tab'],
    ['450', 'Enter'],
  ] as const) {
    await page.keyboard.type(text);
    await page.keyboard.press(key);
  }
  await expect(cell(page, 'B2')).toHaveText('Rent');
  await expect(cell(page, 'D2')).toHaveText('12');
  await expect(cell(page, 'B3')).toHaveText('Food');
  await expect(cell(page, 'C3')).toHaveText('450');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('B4');
  // An arrow ends the run: Enter then goes straight down.
  await page.keyboard.type('x');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('y');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('D5');
});

import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// The workbook's status bar as the user asked for it (SHEETS-CHROME-006): no tab arrows, cell
// mode, circular references or Customize Status Bar; the tabs' icons and names on one line;
// Workbook Statistics beside the zoom; Full Screen as a document's Focus (SHEETS-CHROME-010).

import { expect, type Locator, type Page, test } from '@playwright/test';

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Documents' });
const tab = (page: Page, name: string) => tabs(page).getByRole('tab', { name, exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const status = (page: Page) => page.getByRole('group', { name: 'Workbook status' });

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error('Not drawn');
  return found;
}

const middle = (b: { y: number; height: number }) => b.y + b.height / 2;

/** Where a tab's icon and name are, against the tab. */
async function tabParts(t: Locator) {
  const whole = await box(t);
  const icon = await box(t.locator('svg.x-icon').first());
  const name = await box(t.locator('.workbook-tab-name'));
  return {
    iconOffset: middle(icon) - middle(whole),
    nameOffset: middle(name) - middle(whole),
    padding: icon.x - whole.x,
    gap: name.x - (icon.x + icon.width),
    nameTop: name.y,
    nameHeight: name.height,
  };
}

test.describe('the tabs', () => {
  test('a document’s and a sheet’s icon and name are centred on one line, spaced alike', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    const check = async () => {
      const doc = await tabParts(tab(page, 'Document 1'));
      const sheet = await tabParts(tab(page, 'Sheet1'));
      for (const parts of [doc, sheet]) {
        expect(Math.abs(parts.iconOffset)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(parts.nameOffset)).toBeLessThanOrEqual(0.5);
      }
      expect(doc.padding).toBeCloseTo(sheet.padding, 1);
      expect(doc.gap).toBeCloseTo(sheet.gap, 1);
      expect(doc.gap).toBeGreaterThanOrEqual(4);
      // The names' lines are the same: the same top and height, so the same baseline.
      expect(doc.nameTop).toBeCloseTo(sheet.nameTop, 1);
      expect(doc.nameHeight).toBeCloseTo(sheet.nameHeight, 1);
    };
    // As a sheet shows them, and as a document shows them.
    await check();
    await tab(page, 'Document 1').click();
    await expect(page.getByRole('group', { name: 'Document status' })).toBeVisible();
    await check();
  });
});

test.describe('the bar', () => {
  test.use({ viewport: { width: 1512, height: 806 } });

  test('has no tab arrows, cell mode, circular references or Customize Status Bar', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    // A1 refers to itself.
    await page.keyboard.type('=A1+1\n');
    await expect(cell(page, 'A1')).toHaveText('0');
    await expect(status(page).getByRole('button', { name: /^Scroll tabs/ })).toHaveCount(0);
    await expect(status(page).getByText('Ready', { exact: true })).toHaveCount(0);
    await expect(status(page).getByText(/Circular References/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Customize Status Bar' })).toHaveCount(0);
    await status(page).click({ button: 'right', position: { x: 700, y: 16 } });
    await expect(page.getByRole('menu', { name: 'Customize Status Bar' })).toHaveCount(0);
    // At the left, the tab list's button comes first.
    const first = await box(status(page).getByRole('button').first());
    const list = await box(status(page).getByRole('button', { name: 'Hide Document Tabs' }));
    expect(list.x).toBe(first.x);
  });

  test('Workbook Statistics is at the right, beside the zoom, after the selection’s statistics', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('1\n2\n');
    await cell(page, 'A1').click();
    await page.keyboard.press('Shift+ArrowDown');
    const statistics = await box(status(page).getByRole('button', { name: 'Workbook Statistics' }));
    const zoom = await box(status(page).getByRole('group', { name: 'Zoom' }));
    const summary = await box(status(page).getByRole('group', { name: 'Selection statistics' }));
    const add = await box(status(page).getByRole('button', { name: 'Add Document' }));
    // Right of the middle, just before the zoom, after the selection's statistics.
    expect(statistics.x).toBeGreaterThan(1512 / 2);
    expect(statistics.x).toBeGreaterThan(add.x + add.width + 200);
    const toZoom = zoom.x - (statistics.x + statistics.width);
    expect(toZoom).toBeGreaterThanOrEqual(0);
    expect(toZoom).toBeLessThanOrEqual(12);
    expect(summary.x + summary.width).toBeLessThanOrEqual(statistics.x);
    // Its place does not move with a copy.
    await page.getByRole('textbox', { name: 'Cell input' }).evaluate((input) =>
      input.dispatchEvent(
        new ClipboardEvent('copy', {
          clipboardData: new DataTransfer(),
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await expect(
      status(page).getByText('Select destination and press ENTER or choose Paste'),
    ).toBeVisible();
    expect((await box(status(page).getByRole('button', { name: 'Workbook Statistics' }))).x).toBe(
      statistics.x,
    );
    await page.keyboard.press('Escape');
    await status(page).getByRole('button', { name: 'Workbook Statistics' }).click();
    await expect(page.getByRole('dialog', { name: 'Workbook Statistics' })).toBeVisible();
  });
});

async function expectFullScreen(page: Page) {
  await expect(page.getByRole('textbox', { name: 'File name' })).toBeHidden();
  await expect(page.getByRole('tablist', { name: 'Workbook commands' })).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Name box' })).toBeHidden();
  await expect(status(page)).toBeHidden();
  await expect(page.getByRole('columnheader', { name: 'A', exact: true })).toBeVisible();
  await expect(page.getByRole('rowheader', { name: '1', exact: true })).toBeVisible();
  // The headers and cells from the window's top.
  expect((await box(page.getByRole('button', { name: 'Select all' }))).y).toBeLessThanOrEqual(1);
  // The ✕ at the top right, as a document's Focus has it.
  const exit = await box(page.getByRole('button', { name: 'Exit Full Screen' }));
  expect(exit.y).toBeCloseTo(12, 0);
  expect(1512 - (exit.x + exit.width)).toBeCloseTo(20, 0);
}

async function expectChrome(page: Page) {
  await expect(page.getByRole('textbox', { name: 'File name' })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Workbook commands' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Name box' })).toBeVisible();
  await expect(status(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Exit Full Screen' })).toHaveCount(0);
}

test.describe('Full Screen', () => {
  test.use({ viewport: { width: 1512, height: 806 } });

  test('the status bar’s button shows the sheet alone, still working; Escape ends it', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await page.keyboard.type('before\n');
    await status(page).getByRole('button', { name: 'Full Screen' }).click();
    await expectFullScreen(page);

    // The keyboard is still in the cells: typing, Enter, the arrows.
    await page.keyboard.type('typed\n');
    await expect(cell(page, 'A2')).toHaveText('typed');
    await expect(cell(page, 'A3')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'B3')).toHaveAttribute('aria-selected', 'true');
    // Clicking selects; Shift+click extends.
    await cell(page, 'C2').click();
    await cell(page, 'D4').click({ modifiers: ['Shift'] });
    await expect(cell(page, 'D4')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 'C3')).toHaveAttribute('aria-selected', 'true');
    // Double-click edits.
    await cell(page, 'A1').dblclick();
    await page.keyboard.press('End');
    await page.keyboard.type(' edited');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'A1')).toHaveText('before edited');
    // It scrolls.
    const grid = page.getByRole('grid', { name: 'Sheet' });
    await grid.hover();
    await page.mouse.wheel(0, 800);
    await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Control+Home');
    await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBe(0);

    // Escape first cancels an edit, staying in Full Screen.
    await page.keyboard.type('draft');
    await page.keyboard.press('Escape');
    await expect(cell(page, 'A1')).toHaveText('before edited');
    await expectFullScreen(page);
    // Then it ends Full Screen, the keyboard still in the cells.
    await page.keyboard.press('Escape');
    await expectChrome(page);
    await page.keyboard.type('after\n');
    await expect(cell(page, 'A1')).toHaveText('after');
  });

  test('View › Full Screen shows it too; its ✕ ends it', async ({ page }) => {
    await newSpreadsheet(page);
    await page.getByRole('tab', { name: 'View', exact: true }).click();
    await page
      .getByRole('tabpanel', { name: 'View', exact: true })
      .getByRole('button', { name: 'Full Screen' })
      .click();
    await expectFullScreen(page);
    await page.keyboard.type('in\n');
    await expect(cell(page, 'A1')).toHaveText('in');
    await page.getByRole('button', { name: 'Exit Full Screen' }).click();
    await expectChrome(page);
    // The keyboard goes back to the cells.
    await page.keyboard.type('out\n');
    await expect(cell(page, 'A2')).toHaveText('out');
  });
});

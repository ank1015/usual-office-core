// The fill handle, Ctrl+D and Ctrl+R, and zoom: as Google Sheets does them.

import { readFileSync } from 'node:fs';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { chooseImport } from '../../../spec/acceptance/workbooks.ts';
import { loadCoreSync, type Op, Workbook } from '@usual-office/core';

loadCoreSync(
  readFileSync(new URL('../../../packages/core/wasm/usual_wasm_bg.wasm', import.meta.url)),
);

/** Opens a spreadsheet made by the given operations on its first sheet, through Import. */
async function open(page: Page, ops: (sheet: string) => Op[] = () => []) {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  for (const op of ops(sheet)) workbook.apply(op);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto('/');
  const chooser = await chooseImport(page);
  await chooser.setFiles({
    name: 'Fill.usheet',
    mimeType: 'application/json',
    buffer: Buffer.from(workbook.toJson()),
  });
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(grid(page)).toBeVisible();
}

/** Inputs by address, as operations. */
function inputs(cells: Record<string, string>) {
  return (sheet: string): Op[] =>
    Object.entries(cells).map(([address, input]) => {
      const col = address.charCodeAt(0) - 65;
      const row = Number(address.slice(1)) - 1;
      return { type: 'setCell', sheet, row, col, input };
    });
}

const grid = (page: Page) => page.getByRole('grid', { name: 'Sheet', exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const input = (page: Page) => page.getByRole('textbox', { name: 'Cell input' });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const handle = (page: Page) => page.getByRole('button', { name: 'Fill handle', exact: true });
const outline = (page: Page) => page.getByRole('img', { name: 'Cells to fill', exact: true });
const zoomButton = (page: Page) => page.getByRole('button', { name: 'Zoom', exact: true });

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not shown');
  return found;
}

async function select(page: Page, from: string, to?: string) {
  await cell(page, from).click();
  if (to !== undefined) await cell(page, to).click({ modifiers: ['Shift'] });
}

/** Drags the fill handle to the middle of a cell; `toggle` holds Ctrl (⌘) as it is let go. */
async function dragHandle(page: Page, to: string, toggle = false) {
  const from = await box(handle(page));
  const target = await box(cell(page, to));
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 4 });
  await expect(outline(page).first()).toBeVisible();
  if (toggle) await page.keyboard.down('ControlOrMeta');
  await page.mouse.up();
  if (toggle) await page.keyboard.up('ControlOrMeta');
  await expect(outline(page)).toHaveCount(0);
}

/** Waits for each cell to show its text. */
async function expectTexts(page: Page, addresses: string[], shown: string[]) {
  for (const [i, address] of addresses.entries()) {
    await expect(cell(page, address)).toHaveText(shown[i] ?? '');
  }
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

async function setZoom(page: Page, percent: string) {
  await zoomButton(page).click();
  await page.getByRole('menuitemradio', { name: percent, exact: true }).click();
  await expect(zoomButton(page)).toHaveText(percent);
}

test.describe('the fill handle', () => {
  test('sits on the selection’s bottom-right corner', async ({ page }) => {
    await open(page);
    await select(page, 'B2', 'C4');
    const corner = await box(cell(page, 'C4'));
    const square = await box(handle(page));
    expect(Math.abs(square.x + square.width / 2 - (corner.x + corner.width))).toBeLessThan(3);
    expect(Math.abs(square.y + square.height / 2 - (corner.y + corner.height))).toBeLessThan(3);
    // Not for several ranges, nor while a cell is edited.
    await cell(page, 'E6').click({ modifiers: ['ControlOrMeta'] });
    await expect(handle(page)).toHaveCount(0);
    await cell(page, 'E6').click();
    await expect(handle(page)).toHaveCount(1);
    await page.keyboard.press('F2');
    await expect(handle(page)).toHaveCount(0);
  });

  test('copies one number, and counts it on with Ctrl; one undo each', async ({ page }) => {
    await open(page, inputs({ A1: '5' }));
    await select(page, 'A1');
    await dragHandle(page, 'A4');
    await expectTexts(page, ['A2', 'A3', 'A4'], ['5', '5', '5']);
    // The filled range is selected.
    await expect(nameBox(page)).toHaveValue('A1:A4');
    await page.keyboard.press('ControlOrMeta+z');
    await expectTexts(page, ['A2', 'A3', 'A4'], ['', '', '']);

    await select(page, 'A1');
    await dragHandle(page, 'A4', true);
    await expectTexts(page, ['A2', 'A3', 'A4'], ['6', '7', '8']);
    await saved(page);
  });

  test('continues several numbers by their step, down and up', async ({ page }) => {
    await open(page, inputs({ A1: '1', A2: '3', B4: '10', B5: '20' }));
    await select(page, 'A1', 'A2');
    await dragHandle(page, 'A5');
    await expectTexts(page, ['A3', 'A4', 'A5'], ['5', '7', '9']);
    await select(page, 'B4', 'B5');
    await dragHandle(page, 'B2');
    await expectTexts(page, ['B2', 'B3'], ['-10', '0']);
  });

  test('counts on text ending in a number, across', async ({ page }) => {
    await open(page, inputs({ A1: 'Item 1', A2: 'Week 09' }));
    await select(page, 'A1', 'A2');
    await dragHandle(page, 'D2');
    await expectTexts(page, ['B1', 'C1', 'D1'], ['Item 2', 'Item 3', 'Item 4']);
    await expectTexts(page, ['B2', 'C2', 'D2'], ['Week 10', 'Week 11', 'Week 12']);
  });

  test('continues dates by day, and by month when a month apart', async ({ page }) => {
    await open(page, inputs({ A1: '1/31/2027', B1: '1/15/2027', B2: '2/15/2027' }));
    await select(page, 'A1');
    await dragHandle(page, 'A3');
    await expectTexts(page, ['A2', 'A3'], ['2/1/2027', '2/2/2027']);
    await select(page, 'B1', 'B2');
    await dragHandle(page, 'B4');
    await expectTexts(page, ['B3', 'B4'], ['3/15/2027', '4/15/2027']);
  });

  test('continues weekday and month names', async ({ page }) => {
    await open(page, inputs({ A1: 'Mon', B1: 'January', C1: 'FRI' }));
    await select(page, 'A1', 'C1');
    await dragHandle(page, 'C4');
    await expectTexts(page, ['A2', 'A3', 'A4'], ['Tue', 'Wed', 'Thu']);
    await expectTexts(page, ['B2', 'B3', 'B4'], ['February', 'March', 'April']);
    await expectTexts(page, ['C2', 'C3', 'C4'], ['SAT', 'SUN', 'MON']);
  });

  test('moves formulas and copies formats', async ({ page }) => {
    await open(page, (sheet) => [
      ...inputs({ A1: '1', A2: '2', A3: '3', B1: '=A1*2' })(sheet),
      {
        type: 'setFormat',
        sheet,
        range: { startRow: 0, startCol: 1, endRow: 0, endCol: 1 },
        format: { bold: true },
      },
    ]);
    await select(page, 'B1');
    await dragHandle(page, 'B3');
    await expectTexts(page, ['B2', 'B3'], ['4', '6']);
    await expect(cell(page, 'B3').locator('span')).toHaveCSS('font-weight', '600');
    await select(page, 'B3');
    await expect(input(page)).toHaveValue('=A3*2');
  });

  test('dragged back inside the selection clears the cells left out', async ({ page }) => {
    await open(page, inputs({ A1: 'a', A2: 'b', A3: 'c', A4: 'd' }));
    await select(page, 'A1', 'A4');
    await dragHandle(page, 'A2');
    await expectTexts(page, ['A1', 'A2', 'A3', 'A4'], ['a', 'b', '', '']);
    await expect(nameBox(page)).toHaveValue('A1:A2');
    await page.keyboard.press('ControlOrMeta+z');
    await expectTexts(page, ['A3', 'A4'], ['c', 'd']);
  });

  test('double-clicked, fills down as far as the column beside goes', async ({ page }) => {
    await open(page, inputs({ A1: '1', A2: '2', A3: '3', A4: '4', A5: '5', B1: '=A1+10' }));
    await select(page, 'B1');
    await handle(page).dblclick();
    await expectTexts(page, ['B2', 'B3', 'B4', 'B5', 'B6'], ['12', '13', '14', '15', '']);
    await expect(nameBox(page)).toHaveValue('B1:B5');
    // The double-click did not start editing.
    await expect(cell(page, 'B1')).not.toHaveClass(/editing/);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(cell(page, 'B2')).toHaveText('');
  });
});

test.describe('Ctrl+D and Ctrl+R', () => {
  test('fill down from the top row and right from the left column, copied', async ({ page }) => {
    await open(page, inputs({ A1: 'Item 1', B1: '=A1', D1: 'x' }));
    await select(page, 'A1', 'B3');
    await page.keyboard.press('ControlOrMeta+d');
    await expectTexts(page, ['A2', 'A3'], ['Item 1', 'Item 1']);
    await select(page, 'B3');
    await expect(input(page)).toHaveValue('=A3');

    // One row: the row above comes down.
    await select(page, 'D2');
    await page.keyboard.press('ControlOrMeta+d');
    await expect(cell(page, 'D2')).toHaveText('x');

    await select(page, 'D1', 'F1');
    await page.keyboard.press('ControlOrMeta+r');
    await expectTexts(page, ['E1', 'F1'], ['x', 'x']);
    await page.keyboard.press('ControlOrMeta+z');
    await expectTexts(page, ['E1', 'F1'], ['', '']);
    await saved(page);
  });
});

test.describe('zoom', () => {
  test('the menu sets it; the grid is drawn at that scale; not kept in the file', async ({
    page,
  }) => {
    await open(page, inputs({ A1: 'one' }));
    await expect(zoomButton(page)).toHaveText('100%');
    const at100 = await box(cell(page, 'B2'));
    await zoomButton(page).click();
    await expect(page.getByRole('menuitemradio', { name: '100%' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByRole('menuitemradio')).toHaveText([
      '50%',
      '75%',
      '90%',
      '100%',
      '125%',
      '150%',
      '200%',
    ]);
    await page.getByRole('menuitemradio', { name: '150%' }).click();
    await expect(zoomButton(page)).toHaveText('150%');
    const at150 = await box(cell(page, 'B2'));
    expect(at150.width).toBeCloseTo(at100.width * 1.5, 0);
    expect(at150.height).toBeCloseTo(at100.height * 1.5, 0);
    const header = await box(page.getByRole('columnheader', { name: 'B', exact: true }));
    expect(header.width).toBeCloseTo(at150.width, 0);
    // The keyboard is back on the cells.
    await page.keyboard.type('two');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'A1')).toHaveText('two');
    await saved(page);
    await page.reload();
    await expect(zoomButton(page)).toHaveText('100%');
  });

  for (const percent of ['50%', '200%']) {
    test(`clicks, drags and the keyboard find the right cells at ${percent}`, async ({ page }) => {
      await open(page, inputs({ A1: 'Item 1' }));
      await setZoom(page, percent);
      await cell(page, 'C5').click();
      await expect(nameBox(page)).toHaveValue('C5');
      // A click near a cell's corner is still that cell.
      const d7 = await box(cell(page, 'D7'));
      await page.mouse.click(d7.x + 3, d7.y + 3);
      await expect(nameBox(page)).toHaveValue('D7');
      await page.mouse.click(d7.x + d7.width - 3, d7.y + d7.height - 3);
      await expect(nameBox(page)).toHaveValue('D7');
      // A drag selects the cells it goes over.
      const b2 = await box(cell(page, 'B2'));
      const c4 = await box(cell(page, 'C4'));
      await page.mouse.move(b2.x + 5, b2.y + 5);
      await page.mouse.down();
      await page.mouse.move(c4.x + c4.width - 5, c4.y + c4.height - 5, { steps: 4 });
      await page.mouse.up();
      await expect(nameBox(page)).toHaveValue('B2:C4');
      // The keyboard reveals the cells it moves to.
      await cell(page, 'A1').click();
      for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowDown');
      await expect(nameBox(page)).toHaveValue('A61');
      await expect(cell(page, 'A61')).toBeInViewport({ ratio: 1 });
      for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
      await expect(nameBox(page)).toHaveValue('AE61');
      await expect(cell(page, 'AE61')).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('ControlOrMeta+Home');
      await expect(cell(page, 'A1')).toBeInViewport({ ratio: 1 });
      // The fill handle works scaled too.
      await dragHandle(page, 'A3');
      await expectTexts(page, ['A2', 'A3'], ['Item 2', 'Item 3']);
    });
  }

  test('resizing a column and freezing by the divider follow the pointer, scaled', async ({
    page,
  }) => {
    await open(page);
    await setZoom(page, '200%');
    const edge = await box(page.getByRole('separator', { name: 'Resize column B', exact: true }));
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 + 100, edge.y + edge.height / 2, { steps: 4 });
    await page.mouse.up();
    // 100 window pixels at 200% are 50 of the column's: 114 wide, drawn 228.
    await expect
      .poll(async () => (await box(page.getByRole('columnheader', { name: 'B' }))).width)
      .toBeCloseTo(228, 0);
    // The divider dragged to the end of column A freezes it.
    const divider = await box(page.getByRole('separator', { name: 'Frozen columns', exact: true }));
    const a = await box(cell(page, 'A1'));
    await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width - 2, divider.y + divider.height / 2, { steps: 4 });
    await page.mouse.up();
    await grid(page).evaluate((g) => g.scrollTo({ left: 2000 }));
    await expect.poll(async () => (await box(cell(page, 'A1'))).x).toBeCloseTo(a.x, 0);
  });

  test('frozen rows and columns scale and keep their place', async ({ page }) => {
    await open(page, (sheet) => [
      ...inputs({ A1: 'corner', B1: 'top', A2: 'left' })(sheet),
      { type: 'freeze', sheet, rows: 1, columns: 1 },
    ]);
    await setZoom(page, '200%');
    const corner = await box(cell(page, 'A1'));
    expect(corner.width).toBeCloseTo(128, 0);
    // The first scrolled cell starts right after the frozen ones.
    const b2 = await box(cell(page, 'B2'));
    expect(b2.x).toBeCloseTo(corner.x + corner.width, 0);
    expect(b2.y).toBeCloseTo(corner.y + corner.height, 0);
    // Scrolled far, the frozen cells stay, and clicks on them and beside them hit.
    await cell(page, 'B2').click();
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'L42')).toBeInViewport({ ratio: 1 });
    const top = await box(cell(page, 'B1').or(cell(page, 'L1')).first());
    expect(top.y).toBeCloseTo(corner.y, 0);
    // Clicked with the mouse where they are drawn: a locator's click would first scroll the
    // grid to bring a frozen (sticky) cell to where it would be unfrozen.
    for (const address of ['A1', 'L1', 'A42']) {
      const at = await box(cell(page, address));
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      await expect(nameBox(page)).toHaveValue(address);
    }
    // The fill handle, in the frozen column's pane, fills (up, here: row 42 is at the bottom).
    await page.keyboard.type('Row 42');
    await page.keyboard.press('Tab');
    const a42 = await box(cell(page, 'A42'));
    await page.mouse.click(a42.x + a42.width / 2, a42.y + a42.height / 2);
    await dragHandle(page, 'A40');
    await expect(cell(page, 'A40')).toHaveText('Row 40');
    await expect(cell(page, 'A41')).toHaveText('Row 41');
  });
});

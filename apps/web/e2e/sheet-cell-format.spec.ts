import { inflateSync } from 'node:zlib';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { chooseImport, newSheet } from '../../../spec/acceptance/workbooks.ts';

import { selectIn } from './ribbon.ts';

async function newSpreadsheet(page: Page) {
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function tool(page: Page, name: string) {
  return page.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', {
    name,
    exact: true,
  });
}

function menu(page: Page, name: string) {
  return page.getByRole('menu', { name, exact: true });
}

const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

async function reload(page: Page) {
  await saved(page);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

async function select(page: Page, range: string, selected = range) {
  await nameBox(page).fill(range);
  await nameBox(page).press('Enter');
  await expect(nameBox(page)).toHaveValue(selected);
}

async function type(page: Page, at: string, text: string) {
  await select(page, at);
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(cell(page, at)).toHaveText(text);
}

async function undo(page: Page) {
  await tool(page, 'Undo').click();
}

/** Opens Home's Alignment menu. */
async function alignment(page: Page) {
  await tool(page, 'Alignment').click();
  return menu(page, 'Alignment');
}

/** Opens Format Cells on its Alignment page. */
async function alignmentPane(page: Page) {
  await tool(page, 'Format').click();
  await menu(page, 'Format').getByRole('menuitem', { name: 'Format Cells' }).click();
  const pane = page.getByRole('complementary', { name: 'Format Cells' });
  await pane.getByRole('button', { name: 'Alignment' }).click();
  return pane;
}

/** Opens Borders' menu. */
async function borders(page: Page) {
  await tool(page, 'Borders options').click();
  return menu(page, 'Borders');
}

/** The element showing a cell's text. */
function label(target: Locator) {
  return target.locator('span').first();
}

/** The icon a toolbar button shows, by the name of its symbol. */
async function iconOf(button: Locator) {
  return button.locator('use').first().getAttribute('href');
}

async function box(target: Locator) {
  const found = await target.boundingBox();
  if (found === null) throw new Error('Not shown');
  return found;
}

/** The colour of one pixel of the page, as `#rrggbb`. */
async function pixel(page: Page, x: number, y: number) {
  const png = await page.screenshot({
    clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 },
  });
  let at = 8;
  let channels = 3;
  const data: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const kind = png.toString('ascii', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') channels = body[9] === 6 ? 4 : 3;
    if (kind === 'IDAT') data.push(body);
    at += 12 + length;
  }
  // One pixel in one row: every filter leaves it as it is.
  const raw = inflateSync(Buffer.concat(data));
  return `#${[...raw.subarray(1, 1 + Math.min(3, channels))].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

test('horizontal align: the menu, its shortcuts, undo and reload', async ({ page }) => {
  await newSpreadsheet(page);
  await type(page, 'A1', 'Hi');
  await select(page, 'A1');
  const button = tool(page, 'Alignment');
  expect(await iconOf(button)).toContain('#align-left');
  let align = await alignment(page);
  // General: none of the three is chosen, as in Excel.
  await expect(align.getByRole('menuitemradio', { name: 'Align Left' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await align.getByRole('menuitemradio', { name: 'Center' }).click();
  await expect(align).toBeHidden();
  await expect(label(cell(page, 'A1'))).toHaveCSS('text-align', 'center');
  expect(await iconOf(button)).toContain('#align-center');
  align = await alignment(page);
  await expect(align.getByRole('menuitemradio', { name: 'Center' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(align.getByRole('menuitemradio', { name: 'Align Left' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  // The menu has the keyboard once open: Escape closes it.
  await expect(align.getByRole('menuitemradio', { name: 'Center' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(align).toBeHidden();

  await page.keyboard.press('ControlOrMeta+Shift+R');
  await expect(label(cell(page, 'A1'))).toHaveCSS('text-align', 'right');
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await expect(label(cell(page, 'A1'))).toHaveCSS('text-align', 'center');
  await page.keyboard.press('ControlOrMeta+Shift+R');
  await undo(page);
  await expect(label(cell(page, 'A1'))).toHaveCSS('text-align', 'center');

  await reload(page);
  await expect(label(cell(page, 'A1'))).toHaveCSS('text-align', 'center');
  expect(await iconOf(tool(page, 'Alignment'))).toContain('#align-center');
});

test('vertical align and wrapping: wrapped text shows on several lines', async ({ page }) => {
  await newSpreadsheet(page);
  await type(page, 'B2', 'A long line of text that wraps in its cell');
  await select(page, 'B2');
  const b2 = cell(page, 'B2');
  expect((await box(b2)).height).toBe(20);

  await tool(page, 'Wrap Text').click();
  // The row grows to fit the lines, as in Excel.
  await expect.poll(async () => (await box(b2)).height).toBeGreaterThan(50);
  const lines = await box(label(b2));
  expect(lines.height).toBeGreaterThan(45);
  expect(lines.width).toBeLessThanOrEqual(64);
  expect((await box(cell(page, 'A2'))).height).toBe((await box(b2)).height);
  await expect(tool(page, 'Wrap Text')).toHaveAttribute('aria-pressed', 'true');

  const vertical = await alignment(page);
  await expect(vertical.getByRole('menuitemradio', { name: 'Bottom Align' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await vertical.getByRole('menuitemradio', { name: 'Top Align' }).click();
  await expect.poll(async () => (await box(label(b2))).y - (await box(b2)).y).toBeLessThan(2);

  const pane = await alignmentPane(page);
  await selectIn(pane.getByRole('combobox', { name: 'Text control' }), 'Clip');
  await expect.poll(async () => (await box(b2)).height).toBe(20);
  await expect(label(b2)).toHaveCSS('white-space', 'nowrap');
  await pane.getByRole('button', { name: 'Close' }).click();

  await undo(page);
  await expect.poll(async () => (await box(b2)).height).toBeGreaterThan(50);
  await reload(page);
  await expect.poll(async () => (await box(cell(page, 'B2'))).height).toBeGreaterThan(50);
  const after = cell(page, 'B2');
  await expect.poll(async () => (await box(label(after))).y - (await box(after)).y).toBeLessThan(2);
});

test('text rotation: the choices and a custom angle', async ({ page }) => {
  await newSpreadsheet(page);
  await type(page, 'A1', 'Rotated');
  await select(page, 'A1');
  const a1 = cell(page, 'A1');
  const turned = () => label(a1).evaluate((el) => new DOMMatrix(getComputedStyle(el).transform));

  let choices = await alignment(page);
  for (const name of [
    'Diagonal Up (45 deg)',
    'Diagonal Down (-45 deg)',
    'Vertical by Letter',
    'Rotate Up (90 deg)',
    'Rotate Down (-90 deg)',
  ])
    await expect(choices.getByRole('menuitem', { name })).toBeVisible();
  await choices.getByRole('menuitem', { name: 'Rotate Up (90 deg)' }).click();
  // Turned a quarter anticlockwise: its text reads upwards, and the row grows to hold it.
  await expect.poll(async () => Math.round((await turned()).b)).toBe(-1);
  await expect.poll(async () => (await box(a1)).height).toBeGreaterThan(50);
  const upright = await box(label(a1));
  expect(upright.height).toBeGreaterThan(upright.width);

  // Format Cells takes any angle.
  const pane = await alignmentPane(page);
  const angle = pane.getByRole('spinbutton', { name: 'Custom angle' });
  await expect(angle).toHaveValue('90');
  await angle.fill('30');
  await angle.press('Enter');
  await expect.poll(async () => (await turned()).b).toBeCloseTo(-0.5, 2);
  await expect(angle).toHaveValue('30');
  await pane.getByRole('button', { name: 'Close' }).click();

  choices = await alignment(page);
  await choices.getByRole('menuitem', { name: 'Vertical by Letter' }).click();
  await expect(label(a1)).toHaveCSS('writing-mode', 'vertical-rl');

  // Choosing it again takes it off, as in Excel.
  choices = await alignment(page);
  await choices.getByRole('menuitem', { name: 'Vertical by Letter' }).click();
  await expect(label(a1)).toHaveCSS('transform', 'none');
  await expect(label(a1)).toHaveCSS('writing-mode', 'horizontal-tb');
  await expect.poll(async () => (await box(a1)).height).toBe(20);

  await undo(page);
  await expect(label(a1)).toHaveCSS('writing-mode', 'vertical-rl');
  await undo(page);
  await reload(page);
  await expect.poll(async () => (await turned()).b).toBeCloseTo(-0.5, 2);
});

test('borders: each choice, colour and style, drawn on the right lines', async ({ page }) => {
  await newSpreadsheet(page);
  await select(page, 'B2:C3');
  let menuOf = await borders(page);
  for (const name of [
    'Bottom Border',
    'Top Border',
    'Left Border',
    'Right Border',
    'No Border',
    'All Borders',
    'Outside Borders',
    'Thick Box Border',
    'Bottom Double Border',
    'Thick Bottom Border',
    'Top and Bottom Border',
    'Top and Thick Bottom Border',
    'Top and Double Bottom Border',
    'Inside Horizontal Border',
    'Inside Vertical Border',
    'Inside Borders',
    'Border Color',
    'Border Style',
    'More Border Styles',
  ])
    await expect(menuOf.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await menuOf.getByRole('menuitem', { name: 'All Borders' }).click();

  const b2 = await box(cell(page, 'B2'));
  const c3 = await box(cell(page, 'C3'));
  const midX = b2.x + b2.width / 2;
  const midY = b2.y + b2.height / 2;
  // The lines above B2, left of B2, between B2 and B3, between B2 and C2, and right of C3.
  // (The selection is drawn over the lines on its inner side.)
  const top = () => pixel(page, midX, b2.y - 1);
  const left = () => pixel(page, b2.x - 1, midY);
  const inner = () => pixel(page, midX, b2.y + b2.height - 1);
  const between = () => pixel(page, b2.x + b2.width - 1, midY);
  const outside = () => pixel(page, midX, b2.y - 3);
  await expect.poll(top).toBe('#000000');
  await expect.poll(left).toBe('#000000');
  await expect.poll(inner).toBe('#000000');
  await expect.poll(between).toBe('#000000');
  expect(await outside()).toBe('#ffffff');
  expect(await pixel(page, c3.x + c3.width + 20, c3.y + 10)).toBe('#ffffff');
  // The main part applies the last chosen.
  await expect(tool(page, 'Borders')).toHaveAttribute('data-tip', 'All Borders');

  // A colour and a style apply to the borders chosen next.
  menuOf = await borders(page);
  await menuOf.getByRole('menuitem', { name: 'Border Color', exact: true }).click();
  await menu(page, 'Border Color').getByRole('menuitemradio', { name: 'Red', exact: true }).click();
  menuOf = await borders(page);
  await menuOf.getByRole('menuitem', { name: 'Border Style', exact: true }).click();
  await menu(page, 'Border Style').getByRole('menuitemradio', { name: 'Thick' }).click();
  expect(await top()).toBe('#000000');
  menuOf = await borders(page);
  await menuOf.getByRole('menuitem', { name: 'Outside Borders' }).click();
  await expect.poll(top).toBe('#ff0000');
  expect(await pixel(page, midX, b2.y - 2)).toBe('#ff0000');
  expect(await pixel(page, b2.x - 2, midY)).toBe('#ff0000');
  expect(await left()).toBe('#ff0000');
  expect(await inner()).toBe('#000000');
  // No Border takes them all off.
  menuOf = await borders(page);
  await menuOf.getByRole('menuitem', { name: 'No Border' }).click();
  await expect.poll(top).not.toBe('#ff0000');
  await expect.poll(inner).not.toBe('#000000');

  await undo(page);
  await expect.poll(inner).toBe('#000000');
  await expect.poll(top).toBe('#ff0000');

  await reload(page);
  await expect.poll(top).toBe('#ff0000');
  await expect.poll(inner).toBe('#000000');

  // Lines inside a merged cell are not drawn.
  await select(page, 'B2:C3');
  await tool(page, 'Merge & Center').click();
  await expect(cell(page, 'C3')).toHaveCount(0);
  await select(page, 'H20');
  await expect.poll(inner).toBe('#ffffff');
  await expect.poll(between).toBe('#ffffff');
  expect(await top()).toBe('#ff0000');
});

test('dashed, dotted and double borders, and borders across the viewport', async ({ page }) => {
  await newSpreadsheet(page);
  await select(page, 'B2');
  await (await borders(page)).getByRole('menuitem', { name: 'Bottom Double Border' }).click();
  // Away from the selection, which is drawn over the lines on its inner side.
  await select(page, 'H20');
  const b2 = await box(cell(page, 'B2'));
  const y = b2.y + b2.height - 1;
  await expect.poll(() => pixel(page, b2.x + 30, y - 1)).toBe('#000000');
  expect(await pixel(page, b2.x + 30, y)).toBe('#ffffff');
  expect(await pixel(page, b2.x + 30, y + 1)).toBe('#000000');

  await select(page, 'B2');
  await (await borders(page)).getByRole('menuitem', { name: 'Border Style', exact: true }).click();
  await menu(page, 'Border Style').getByRole('menuitemradio', { name: 'Dotted' }).click();
  await (await borders(page)).getByRole('menuitem', { name: 'Top Border' }).click();
  const dots = [];
  for (let x = 10; x < 14; x++) dots.push(await pixel(page, b2.x + x, b2.y - 1));
  expect(new Set(dots).has('#000000')).toBe(true);
  expect(dots.every((dot) => dot === '#000000')).toBe(false);

  // A border far down the sheet is drawn once it is scrolled to.
  await select(page, 'D200');
  await (await borders(page)).getByRole('menuitem', { name: 'Border Style', exact: true }).click();
  await menu(page, 'Border Style').getByRole('menuitemradio', { name: 'Thin' }).click();
  await (await borders(page)).getByRole('menuitem', { name: 'Left Border' }).click();
  const d200 = await box(cell(page, 'D200'));
  await expect.poll(() => pixel(page, d200.x - 1, d200.y + 10)).toBe('#000000');
});

test('merging: the warning, one cell drawn, selecting and moving over it', async ({ page }) => {
  await newSpreadsheet(page);
  await type(page, 'A1', 'top left');
  await type(page, 'B2', 'gone');
  await select(page, 'A1:B2');
  const merge = tool(page, 'Merge & Center');

  // Merging cells that hold more than the top-left value asks first.
  await merge.click();
  const warning = page.getByRole('dialog', { name: 'Merge cells' });
  await expect(warning).toContainText('only keeps the upper-left value');
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(warning).toBeHidden();
  await expect(cell(page, 'B2')).toHaveText('gone');
  await merge.click();
  await warning.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'B2')).toHaveCount(0);
  await expect(cell(page, 'B1')).toHaveCount(0);
  const a1 = cell(page, 'A1');
  await expect(a1).toHaveText('top left');
  expect(await box(a1)).toMatchObject({ width: 128, height: 40 });
  await expect(nameBox(page)).toHaveValue('A1');

  // Clicking any part selects the whole merged cell.
  await select(page, 'D5');
  const a1Box = await box(a1);
  await page.mouse.click(a1Box.x + 100, a1Box.y + 30);
  await expect(nameBox(page)).toHaveValue('A1');
  await expect(a1).toHaveAttribute('aria-selected', 'true');

  // Arrow keys move over it as one cell.
  await page.keyboard.press('ArrowRight');
  await expect(nameBox(page)).toHaveValue('C1');
  await page.keyboard.press('ArrowLeft');
  await expect(nameBox(page)).toHaveValue('A1');
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(page)).toHaveValue('A3');
  await page.keyboard.press('ArrowUp');
  await expect(nameBox(page)).toHaveValue('A1');
  await select(page, 'B3');
  await page.keyboard.press('ArrowUp');
  await expect(nameBox(page)).toHaveValue('A1');

  // A selection grows to take in the merged cells it touches.
  await select(page, 'C2');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(nameBox(page)).toHaveValue('A1:C2');
  // Shrinking leaves the merged cell whole; the rows it took in stay.
  await page.keyboard.press('Shift+ArrowRight');
  await expect(nameBox(page)).toHaveValue('C1:C2');
  await select(page, 'B2:C3', 'A1:C3');

  // Editing goes to the top-left.
  await select(page, 'A1');
  await page.keyboard.type('edited');
  await page.keyboard.press('Enter');
  await expect(a1).toHaveText('edited');
  await expect(nameBox(page)).toHaveValue('A3');
  await a1.dblclick();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('edited');
  await page.keyboard.press('Escape');

  // The menu enables what changes the selection.
  await select(page, 'A1');
  await page.getByRole('button', { name: 'Merge & Center options' }).click();
  const choices = menu(page, 'Merge & Center');
  await expect(choices.getByRole('menuitem', { name: 'Merge Cells', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(choices.getByRole('menuitem', { name: 'Unmerge Cells' })).not.toHaveAttribute(
    'aria-disabled',
  );
  await expect(choices.getByRole('menuitem', { name: 'Merge Across' })).not.toHaveAttribute(
    'aria-disabled',
  );
  await choices.getByRole('menuitem', { name: 'Unmerge Cells' }).click();
  await expect(cell(page, 'B2')).toHaveText('');
  await expect(cell(page, 'A1')).toHaveText('edited');
  expect((await box(cell(page, 'A1'))).width).toBe(64);

  await undo(page);
  await expect(cell(page, 'B2')).toHaveCount(0);
  await reload(page);
  await expect(cell(page, 'B2')).toHaveCount(0);
  expect(await box(cell(page, 'A1'))).toMatchObject({ width: 128, height: 40 });

  // The button unmerges a merged cell.
  await select(page, 'A1');
  await tool(page, 'Merge & Center').click();
  await expect(cell(page, 'B2')).toBeVisible();
});

test('Merge Across merges each row; Merge Cells merges the whole range', async ({ page }) => {
  await newSpreadsheet(page);
  await select(page, 'B2:C3');
  await page.getByRole('button', { name: 'Merge & Center options' }).click();
  const choices = menu(page, 'Merge & Center');
  await expect(choices.getByRole('menuitem', { name: 'Unmerge Cells' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await choices.getByRole('menuitem', { name: 'Merge Across' }).click();
  await expect(cell(page, 'C2')).toHaveCount(0);
  await expect(cell(page, 'C3')).toHaveCount(0);
  expect(await box(cell(page, 'B2'))).toMatchObject({ width: 128, height: 20 });
  expect(await box(cell(page, 'B3'))).toMatchObject({ width: 128, height: 20 });

  await page.getByRole('button', { name: 'Merge & Center options' }).click();
  await choices.getByRole('menuitem', { name: 'Merge Cells', exact: true }).click();
  await expect(cell(page, 'B3')).toHaveCount(0);
  expect(await box(cell(page, 'B2'))).toMatchObject({ width: 128, height: 40 });

  await reload(page);
  await expect(cell(page, 'B3')).toHaveCount(0);
  expect(await box(cell(page, 'B2'))).toMatchObject({ width: 128, height: 40 });
});

/** Opens a workbook with this layout, through Import. */
async function openLayout(page: Page, layout: Record<string, unknown>) {
  await page.setViewportSize({ width: 1400, height: 820 });
  await page.goto('/');
  const chooser = await chooseImport(page);
  const sheet = {
    id: 'sheet-1',
    name: 'Sheet1',
    color: null,
    hidden: false,
    layout: { rowCount: 1000, columnCount: 26, rows: [], columns: [], ...layout },
    cells: [],
    formats: [],
    horizontal: [],
    vertical: [],
    merges: [],
  };
  const file = { format: 'usual-office/workbook', version: 2, sheets: [sheet] };
  await chooser.setFiles({
    name: 'Layout.usheet',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

test('merged cells and borders in frozen rows and over hidden rows', async ({ page }) => {
  await openLayout(page, { frozenRows: 2, frozenColumns: 0, rows: [{ row: 5, hidden: true }] });
  // In the frozen rows.
  await select(page, 'A1:B2');
  await tool(page, 'Merge & Center').click();
  await expect(cell(page, 'B2')).toHaveCount(0);
  expect(await box(cell(page, 'A1'))).toMatchObject({ width: 128, height: 40 });
  // Over a hidden row, which takes no space in the merged cell.
  await select(page, 'A5:B7');
  await tool(page, 'Merge & Center').click();
  expect(await box(cell(page, 'A5'))).toMatchObject({ width: 128, height: 40 });
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(page)).toHaveValue('A8');
  await page.keyboard.press('ArrowUp');
  await expect(nameBox(page)).toHaveValue('A5');

  await select(page, 'D1:D3');
  await (await borders(page)).getByRole('menuitem', { name: 'All Borders' }).click();
  await select(page, 'H40');
  const d1 = await box(cell(page, 'D1'));
  const frozenLine = () => pixel(page, d1.x + 30, d1.y + d1.height - 1);
  await expect.poll(frozenLine).toBe('#000000');
  // Scrolled down, the frozen rows keep their merged cell and borders.
  await page.getByRole('grid', { name: 'Sheet' }).evaluate((el) => el.scrollTo(0, 400));
  await expect(cell(page, 'A5')).toHaveCount(0);
  await expect.poll(frozenLine).toBe('#000000');
  await expect(cell(page, 'A1')).toBeVisible();
  await reload(page);
  await expect(cell(page, 'B2')).toHaveCount(0);
  await page.getByRole('grid', { name: 'Sheet' }).evaluate((el) => el.scrollTo(0, 0));
  expect(await box(cell(page, 'A5'))).toMatchObject({ width: 128, height: 40 });
});

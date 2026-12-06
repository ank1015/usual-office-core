import { expect, type Page, test } from '@playwright/test';
import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

const cell = (page: Page, name: string) => page.getByRole('gridcell', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menu = (page: Page, name: string) => page.getByRole('menu', { name, exact: true });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });

async function select(page: Page, range: string) {
  const name = page.getByRole('textbox', { name: 'Name box' });
  await name.fill(range);
  await name.press('Enter');
}

async function clearMenu(page: Page) {
  await button(page, 'More options').click();
  await item(page, 'Clear').click();
  return menu(page, 'Clear');
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
  await expect(cell(page, 'A1')).toBeVisible();
});

test('SHEETS-HOME-UI-001 Fill copies from the chosen edge and makes a bounded series', async ({
  page,
}) => {
  await page.keyboard.type('2\n');
  await select(page, 'A1:A5');
  await button(page, 'More options').click();
  await item(page, 'Fill').click();
  await menu(page, 'Fill').getByRole('menuitem', { name: 'Series...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Series' });
  await dialog.getByRole('radio', { name: 'Growth' }).check();
  await dialog.getByRole('spinbutton', { name: 'Step value' }).fill('3');
  await dialog.getByRole('spinbutton', { name: 'Stop value' }).fill('20');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'A3')).toHaveText('18');
  await expect(cell(page, 'A4')).toHaveText('');
  await select(page, 'A3:C3');
  await page.keyboard.press('Control+r');
  await expect(cell(page, 'C3')).toHaveText('18');
  await select(page, 'C1:C3');
  await button(page, 'More options').click();
  await item(page, 'Fill').click();
  await menu(page, 'Fill').getByRole('menuitem', { name: 'Up', exact: true }).click();
  await expect(cell(page, 'C1')).toHaveText('18');
});

test('SHEETS-HOME-UI-001 Auto Fill Options replaces the drag as one undo step', async ({
  page,
}) => {
  await page.keyboard.type('5\n');
  await cell(page, 'A1').click();
  await button(page, 'Bold').click();
  const handle = await button(page, 'Fill handle').boundingBox();
  const target = await cell(page, 'A3').boundingBox();
  if (!handle || !target) throw new Error('Fill handle or target is missing');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 4 });
  await page.mouse.up();
  await button(page, 'Auto Fill Options').click();
  await item(page, 'Fill Formatting Only').click();
  await expect(cell(page, 'A3')).toHaveText('');
  await button(page, 'Auto Fill Options').click();
  await item(page, 'Fill Series').click();
  await expect(cell(page, 'A3')).toHaveText('7');
  await button(page, 'Auto Fill Options').click();
  await item(page, 'Fill Without Formatting').click();
  await expect(cell(page, 'A3')).toHaveText('7');
  await expect(cell(page, 'A3').locator('span').first()).not.toHaveCSS('font-weight', '600');
  await button(page, 'Undo').click();
  await expect(cell(page, 'A3')).toHaveText('');
  await expect(cell(page, 'A1')).toHaveText('5');
});

test('SHEETS-HOME-UI-002 Remove Hyperlinks keeps URL text and is undoable', async ({ page }) => {
  let clear = await clearMenu(page);
  await expect(clear.getByRole('menuitem', { name: 'Clear Comments', exact: true })).toBeDisabled();
  await expect(clear.getByRole('menuitem', { name: 'Clear Notes', exact: true })).toBeDisabled();
  await expect(clear.getByRole('menuitem', { name: 'Remove Hyperlinks' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await cell(page, 'A1').click();
  await page.keyboard.type('https://example.com\n');
  await cell(page, 'A1').click();
  clear = await clearMenu(page);
  await clear.getByRole('menuitem', { name: 'Remove Hyperlinks' }).click();
  await expect(cell(page, 'A1')).toHaveText('https://example.com');
  clear = await clearMenu(page);
  await expect(clear.getByRole('menuitem', { name: 'Remove Hyperlinks' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await button(page, 'Undo').click();
  clear = await clearMenu(page);
  await expect(clear.getByRole('menuitem', { name: 'Remove Hyperlinks' })).toBeEnabled();
});

test('SHEETS-HOME-UI-003 the color palettes and custom picker update cell formatting', async ({
  page,
}) => {
  await page.keyboard.type('sample\n');
  await cell(page, 'A1').click();
  await button(page, 'Font Color options').click();
  const palette = page.getByRole('dialog', { name: 'Font Color' });
  await expect(palette.getByRole('menuitem').first()).toHaveText('Automatic');
  await expect(palette.getByRole('menuitem', { name: 'Eyedropper' })).toHaveCount(0);
  await palette.getByRole('menuitem', { name: 'More Colors...' }).click();
  const custom = page.getByRole('dialog', { name: 'Custom Colors' });
  await expect(custom.getByRole('group', { name: 'Saturation and brightness' })).toBeVisible();
  await expect(custom.getByRole('slider', { name: 'Hue' })).toBeVisible();
  await custom.getByRole('textbox', { name: 'Hex' }).fill('#112233');
  await expect(custom.getByRole('textbox', { name: 'Blue' })).toHaveValue('51');
  await custom.getByRole('textbox', { name: 'Red' }).fill('85');
  await expect(custom.getByRole('textbox', { name: 'Hex' })).toHaveValue('#552233');
  await custom.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'A1').locator('span').first()).toHaveCSS('color', 'rgb(85, 34, 51)');
  await button(page, 'Borders options').click();
  await item(page, 'Border Style').click();
  const styles = menu(page, 'Border Style').getByRole('menuitemradio');
  await expect(styles).toHaveText(['Thin', 'Dashed', 'Dotted', 'Medium', 'Thick', 'Double']);
  const [sample, name] = await Promise.all([
    styles.first().locator('.line-sample').boundingBox(),
    styles.first().getByText('Thin').boundingBox(),
  ]);
  if (!sample || !name) throw new Error('Border sample or label is missing');
  expect(sample.x + sample.width).toBeLessThanOrEqual(name.x);
});

test('SHEETS-HOME-UI-003 font lists and hyperlink styles apply the displayed formatting', async ({
  page,
}) => {
  await page.keyboard.type('sample\n');
  await cell(page, 'A1').click();
  await button(page, 'Font Size list').click();
  const sizes = menu(page, 'Font Size').getByRole('menuitemradio');
  await expect(sizes).toHaveText([
    '8',
    '9',
    '10',
    '11',
    '12',
    '14',
    '16',
    '18',
    '20',
    '24',
    '26',
    '28',
    '36',
    '48',
    '72',
  ]);
  await expect(
    menu(page, 'Font Size').getByRole('menuitemradio', { name: '11', exact: true }),
  ).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await button(page, 'Cell Styles').click();
  await expect(item(page, 'Followed Hyperlink')).toBeVisible();
  await expect(item(page, 'Heading 1').locator('.x-style-tile')).toHaveCSS('white-space', 'nowrap');
  await item(page, 'Hyperlink').click();
  const text = cell(page, 'A1').locator('span').first();
  await expect(text).toHaveCSS('color', 'rgb(5, 99, 193)');
  await expect(text).toHaveCSS('text-decoration-line', 'underline');
});

test('SHEETS-HOME-UI-003 Format Cells changes font, fit, merges, and diagonals', async ({
  page,
}) => {
  await page.keyboard.type('A long value in a narrow column\n');
  await cell(page, 'A1').click();
  await button(page, 'More Font Options').click();
  await item(page, 'More Font Styles').click();
  const pane = page.getByRole('complementary', { name: 'All formatting options' });
  await pane.getByRole('button', { name: 'Bold', exact: true }).click();
  await pane.getByRole('button', { name: 'Italic', exact: true }).click();
  await pane.getByRole('button', { name: 'Grow Font', exact: true }).click();
  const text = cell(page, 'A1').locator('span').first();
  await expect(text).toHaveCSS('font-weight', '600');
  await expect(text).toHaveCSS('font-style', 'italic');
  await pane.getByRole('tab', { name: 'Alignment', exact: true }).click();
  await expect(pane.getByRole('spinbutton', { name: 'Indent' })).toBeVisible();
  await pane.getByRole('button', { name: 'Shrink to Fit' }).click();
  await expect
    .poll(async () => parseFloat(await text.evaluate((el) => getComputedStyle(el).fontSize)))
    .toBeLessThan(16);
  await expect(pane.getByRole('button', { name: 'Merge', exact: true })).toBeVisible();
  await pane.getByRole('tab', { name: 'Border', exact: true }).click();
  await pane.getByRole('button', { name: 'Dashed', exact: true }).click();
  await pane.getByRole('button', { name: 'Diagonal Up', exact: true }).click();
  // Excel's dashes: three pixels on, one off (SHEETS-GRID-012).
  await expect(cell(page, 'A1').locator('.grid-cell-diagonals path')).toHaveAttribute(
    'stroke-dasharray',
    '3 1',
  );
  await button(page, 'Undo').click();
  await expect(cell(page, 'A1').locator('.grid-cell-diagonals')).toHaveCount(0);
});

for (const headings of [true, false]) {
  test(`SHEETS-HOME-UI-003 the Border tools draw and erase a cell edge with headings ${headings ? 'shown' : 'hidden'}`, async ({
    page,
  }) => {
    if (!headings) {
      await page.getByRole('tab', { name: 'View', exact: true }).click();
      await page
        .getByRole('tabpanel', { name: 'View', exact: true })
        .getByRole('button', { name: 'Headings', exact: true })
        .click();
      await expect(page.getByRole('columnheader')).toHaveCount(0);
      await page.getByRole('tab', { name: 'Home', exact: true }).click();
    }
    await button(page, 'Borders options').click();
    await item(page, 'More Border Styles').click();
    const pane = page.getByRole('complementary', { name: 'All formatting options' });
    await pane.getByRole('button', { name: 'Draw Border', exact: true }).click();
    await cell(page, 'A2').click({ position: { x: 30, y: 2 } });
    const borders = page.locator('.grid-borders');
    await expect(borders.first()).toBeAttached();
    await pane.getByRole('button', { name: 'Erase Border', exact: true }).click();
    await cell(page, 'A2').click({ position: { x: 30, y: 2 } });
    await expect(borders).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('grid', { name: 'Sheet' })).not.toHaveAttribute(
      'data-border-drawing',
    );
  });
}

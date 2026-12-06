import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Locator, type Page, test } from '@playwright/test';

// Excel's reference window, where Home shows all its groups (spec/reference/excel).
test.use({ viewport: { width: 1512, height: 806 } });

async function newSpreadsheet(page: Page) {
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

/** The cell's text as drawn. */
function text(page: Page, address: string) {
  return cell(page, address).locator('span');
}

function toolbar(page: Page) {
  return page.getByRole('toolbar', { name: 'Formatting' });
}

function tool(page: Page, name: string) {
  return toolbar(page).getByRole('button', { name, exact: true });
}

function sizeBox(page: Page) {
  return toolbar(page).getByRole('combobox', { name: 'Font Size', exact: true });
}

function fontBox(page: Page) {
  return toolbar(page).getByRole('combobox', { name: 'Font', exact: true });
}

/** Opens the Font box's list, with Office Fonts unfolded. */
async function fonts(page: Page) {
  await tool(page, 'Font list').click();
  const menu = page.getByRole('menu', { name: 'Font' });
  await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  const office = menu.getByRole('button', { name: 'Office Fonts' });
  if ((await office.getAttribute('aria-expanded')) === 'false') await office.click();
  return menu;
}

/** Chooses an item of More Font Options. */
async function moreFont(page: Page, item: string) {
  await tool(page, 'More Font Options').click();
  await page
    .getByRole('menu', { name: 'More Font Options' })
    .getByRole('menuitem', { name: item, exact: true })
    .click();
}

/** Picks a colour from Font Color's or Fill Color's dropdown. */
async function pick(page: Page, which: 'Font Color' | 'Fill Color', color: string) {
  await toolbar(page)
    .getByRole('button', { name: `${which} options` })
    .click();
  const picker = page.getByRole('dialog', { name: which });
  await picker.getByRole('menuitemradio', { name: color, exact: true }).click();
  await expect(picker).toBeHidden();
}

function cellInput(page: Page) {
  return page.getByRole('textbox', { name: 'Cell input' });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

/** Types values into cells, from A1 down. */
async function fill(page: Page, values: string[]) {
  for (const value of values) await page.keyboard.type(`${value}\n`);
}

/** The colour of the bar under a colour tool's icon: what its main part applies. */
function bar(at: Locator) {
  return at.evaluate((el) => getComputedStyle(el).getPropertyValue('--swatch'));
}

const strikeKeys = process.platform === 'darwin' ? 'Meta+Shift+X' : 'Alt+Shift+5';

test('the font list has Excel’s fonts, each in itself, and sets the font of every selected range', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await fill(page, ['one', 'two', 'three']);
  await cell(page, 'A1').click();
  await expect(fontBox(page)).toHaveValue('Calibri (Body)');

  await tool(page, 'Font list').click();
  const menu = page.getByRole('menu', { name: 'Font' });
  // Most Recently Used has the theme's fonts; Office Fonts is folded.
  await expect(menu.getByRole('menuitemradio')).toHaveText([
    'Calibri LightHeadings',
    'CalibriBody',
  ]);
  await expect(menu.getByRole('menuitemradio', { name: 'Calibri', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await menu.getByRole('button', { name: 'Office Fonts' }).click();
  for (const font of ['Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana']) {
    const item = menu.getByRole('menuitemradio', { name: font, exact: true });
    await expect(item).toHaveCSS('font-family', new RegExp(`^"?${font}"?,`));
    await expect(item).toHaveAttribute('aria-checked', 'false');
  }

  // A1, and A3 added with Ctrl/⌘.
  await page.keyboard.press('Escape');
  await expect(cellInput(page)).toBeFocused();
  await cell(page, 'A3').click({ modifiers: ['ControlOrMeta'] });
  await (await fonts(page)).getByRole('menuitemradio', { name: 'Georgia' }).click();
  await expect(menu).toBeHidden();
  await expect(cellInput(page)).toBeFocused();
  await expect(text(page, 'A1')).toHaveCSS('font-family', /^Georgia,/);
  await expect(text(page, 'A3')).toHaveCSS('font-family', /^Georgia,/);
  await expect(text(page, 'A2')).toHaveCSS('font-family', /^Calibri,/);
  await expect(fontBox(page)).toHaveValue('Georgia');

  await fonts(page);
  await expect(menu.getByRole('menuitemradio', { name: 'Georgia' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(menu.getByRole('menuitemradio', { name: 'Calibri' }).first()).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await page.keyboard.press('Escape');
  await cell(page, 'A2').click();
  await expect(fontBox(page)).toHaveValue('Calibri (Body)');

  // A font typed in the box applies on Enter.
  await fontBox(page).click();
  await fontBox(page).fill('Verdana');
  await fontBox(page).press('Enter');
  await expect(text(page, 'A2')).toHaveCSS('font-family', /^Verdana,/);
});

test('a size typed in the font size box applies on Enter or on leaving it; others are refused', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await fill(page, ['one', 'two']);
  await cell(page, 'A1').click();
  const box = sizeBox(page);
  await expect(box).toHaveValue('11');

  await box.click();
  await expect(box).toBeFocused();
  await page.keyboard.type('18');
  await page.keyboard.press('Enter');
  await expect(cellInput(page)).toBeFocused();
  await expect(box).toHaveValue('18');
  await expect(text(page, 'A1')).toHaveCSS('font-size', '24px');

  // Not sizes: the box shows the size again, and nothing changes.
  for (const wrong of ['abc', '0', '401', '-5', '1e2', '']) {
    await box.click();
    await page.keyboard.press('ControlOrMeta+A');
    if (wrong === '') await page.keyboard.press('Backspace');
    else await page.keyboard.type(wrong);
    await page.keyboard.press('Enter');
    await expect(box).toHaveValue('18');
    await expect(cellInput(page)).toBeFocused();
  }
  await expect(text(page, 'A1')).toHaveCSS('font-size', '24px');

  // Escape leaves the size as it was.
  await box.click();
  await page.keyboard.type('36');
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue('18');
  await expect(cellInput(page)).toBeFocused();
  await expect(text(page, 'A1')).toHaveCSS('font-size', '24px');

  // Leaving the box for a cell applies the size to the cells selected before.
  await box.click();
  await page.keyboard.type('12');
  await cell(page, 'A2').click();
  await expect(text(page, 'A1')).toHaveCSS('font-size', '16px');
  await expect(box).toHaveValue('11');
  await expect(cellInput(page)).toBeFocused();
  await page.keyboard.type('x\n');
  await expect(cell(page, 'A2')).toHaveText('x');

  // Sizes from 1 to 400, with decimals, are taken.
  await cell(page, 'A1').click();
  await box.click();
  await page.keyboard.type('400');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('400');
  await box.click();
  await page.keyboard.type('10.5');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('10.5');
  await expect(text(page, 'A1')).toHaveCSS('font-size', '14px');
});

test('Grow Font and Shrink Font step through Excel’s font sizes from the current size', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await fill(page, ['one']);
  await cell(page, 'A1').click();
  const box = sizeBox(page);

  for (const size of ['12', '14', '16', '18', '20', '24', '26', '28', '36', '48', '72']) {
    await moreFont(page, 'Grow Font');
    await expect(box).toHaveValue(size);
  }
  await expect(text(page, 'A1')).toHaveCSS('font-size', '96px');
  await expect(cellInput(page)).toBeFocused();
  for (const size of ['48', '36', '28', '26', '24', '20', '18', '16', '14', '12', '11']) {
    await moreFont(page, 'Shrink Font');
    await expect(box).toHaveValue(size);
  }

  // From a size not in the list, to the next one in it.
  await box.click();
  await page.keyboard.type('13');
  await page.keyboard.press('Enter');
  await moreFont(page, 'Grow Font');
  await expect(box).toHaveValue('14');
  await box.click();
  await page.keyboard.type('13');
  await page.keyboard.press('Enter');
  await moreFont(page, 'Shrink Font');
  await expect(box).toHaveValue('12');
});

test('Bold, Italic and Strikethrough toggle every selected cell, as the active cell has them', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await fill(page, ['one', 'two']);
  const checks: [string, string, string][] = [
    ['Bold', 'font-weight', '600'],
    ['Italic', 'font-style', 'italic'],
    ['Strikethrough', 'text-decoration-line', 'line-through'],
  ];
  const press = (name: string) =>
    name === 'Bold' ? tool(page, 'Bold').click() : moreFont(page, name);
  for (const [name, property, on] of checks) {
    // A2 has it; A1, the active cell, does not: all get it.
    await cell(page, 'A2').click();
    await press(name);
    if (name === 'Bold') await expect(tool(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');
    await expect(text(page, 'A2')).toHaveCSS(property, on);
    await expect(cellInput(page)).toBeFocused();

    await cell(page, 'A1').click();
    if (name === 'Bold') await expect(tool(page, 'Bold')).toHaveAttribute('aria-pressed', 'false');
    await cell(page, 'A2').click({ modifiers: ['Shift'] });
    await press(name);
    await expect(text(page, 'A1')).toHaveCSS(property, on);
    await expect(text(page, 'A2')).toHaveCSS(property, on);

    // The active cell has it: all lose it.
    await press(name);
    await expect(text(page, 'A1')).not.toHaveCSS(property, on);
    await expect(text(page, 'A2')).not.toHaveCSS(property, on);
  }
});

test('font color and fill color pick from Excel’s colours, show the last under the icon, and reset', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await fill(page, ['one', 'two']);
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });

  // The main parts apply Excel's first colours: red text, yellow fill.
  const fontColor = tool(page, 'Font Color');
  expect(await bar(fontColor)).toBe('#ff0000');
  await pick(page, 'Font Color', 'Blue');
  await expect(cellInput(page)).toBeFocused();
  await expect(text(page, 'A1')).toHaveCSS('color', 'rgb(0, 112, 192)');
  await expect(text(page, 'A2')).toHaveCSS('color', 'rgb(0, 112, 192)');
  await expect.poll(() => bar(fontColor)).toBe('#0070c0');
  await toolbar(page).getByRole('button', { name: 'Font Color options' }).click();
  const picker = page.getByRole('dialog', { name: 'Font Color' });
  await expect(picker.getByRole('menuitemradio', { name: 'Blue', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await picker.getByRole('menuitem', { name: 'Automatic' }).click();
  await expect(text(page, 'A1')).toHaveCSS('color', 'rgb(0, 0, 0)');
  // The main part applies the last colour chosen.
  await fontColor.click();
  await expect(text(page, 'A1')).toHaveCSS('color', 'rgb(0, 112, 192)');

  const fillColor = tool(page, 'Fill Color');
  expect(await bar(fillColor)).toBe('#ffff00');
  await pick(page, 'Fill Color', 'Gold, Accent 4, Lighter 80%');
  await expect(cellInput(page)).toBeFocused();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(255, 242, 204)');
  await expect(cell(page, 'A2')).toHaveCSS('background-color', 'rgb(255, 242, 204)');
  await expect.poll(() => bar(fillColor)).toBe('#fff2cc');
  await cell(page, 'A1').click();
  await toolbar(page).getByRole('button', { name: 'Fill Color options' }).click();
  await page
    .getByRole('dialog', { name: 'Fill Color' })
    .getByRole('menuitem', { name: 'No Fill' })
    .click();
  await expect(cell(page, 'A1')).not.toHaveCSS('background-color', 'rgb(255, 242, 204)');
  await expect(cell(page, 'A2')).toHaveCSS('background-color', 'rgb(255, 242, 204)');
});

test('the shortcuts format the selection', async ({ page }) => {
  await newSpreadsheet(page);
  await fill(page, ['one', 'two']);
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });

  const checks: [string, string, string][] = [
    ['ControlOrMeta+B', 'font-weight', '600'],
    ['ControlOrMeta+I', 'font-style', 'italic'],
    ['ControlOrMeta+U', 'text-decoration-line', 'underline'],
  ];
  for (const [keys, property, on] of checks) {
    await page.keyboard.press(keys);
    await expect(text(page, 'A1')).toHaveCSS(property, on);
    await expect(text(page, 'A2')).toHaveCSS(property, on);
    await page.keyboard.press(keys);
    await expect(text(page, 'A1')).not.toHaveCSS(property, on);
    await expect(text(page, 'A2')).not.toHaveCSS(property, on);
  }
  await page.keyboard.press(strikeKeys);
  await expect(text(page, 'A2')).toHaveCSS('text-decoration-line', 'line-through');
  await page.keyboard.press(strikeKeys);
  await expect(text(page, 'A2')).toHaveCSS('text-decoration-line', 'none');

  await page.keyboard.press('ControlOrMeta+Shift+Period');
  await expect(sizeBox(page)).toHaveValue('12');
  await page.keyboard.press('ControlOrMeta+Shift+Period');
  await expect(sizeBox(page)).toHaveValue('14');
  await expect(text(page, 'A2')).toHaveCSS('font-size', '18.6667px');
  await page.keyboard.press('ControlOrMeta+Shift+Comma');
  await expect(sizeBox(page)).toHaveValue('12');
  // The selection is still there: the keys did not move it or type.
  await expect(cell(page, 'A2')).toHaveText('two');
  await expect(cell(page, 'A2')).toHaveAttribute('aria-selected', 'true');
});

test('the shortcuts work while a cell is edited, on that cell, and the edit goes on', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'A2').click();
  await page.keyboard.type('below\n');
  await cell(page, 'A1').click();
  await cell(page, 'A2').click({ modifiers: ['Shift'] });
  await page.keyboard.press('F2');
  await page.keyboard.type('Ti');
  await page.keyboard.press('ControlOrMeta+B');
  await page.keyboard.press(strikeKeys);
  await page.keyboard.press('ControlOrMeta+Shift+Period');
  await page.keyboard.type('tle');
  await expect(cellInput(page)).toHaveValue('Title');
  await page.keyboard.press('Enter');

  await expect(cell(page, 'A1')).toHaveText('Title');
  await expect(text(page, 'A1')).toHaveCSS('font-weight', '600');
  await expect(text(page, 'A1')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(text(page, 'A1')).toHaveCSS('font-size', '16px');
  // Only the edited cell.
  await expect(text(page, 'A2')).toHaveCSS('font-weight', '400');
});

test('a format is undone and redone as one change, on every range', async ({ page }) => {
  await newSpreadsheet(page);
  await fill(page, ['one', 'two', 'three']);
  await cell(page, 'A1').click();
  await cell(page, 'A3').click({ modifiers: ['ControlOrMeta'] });
  await tool(page, 'Bold').click();
  await expect(text(page, 'A1')).toHaveCSS('font-weight', '600');
  await expect(text(page, 'A3')).toHaveCSS('font-weight', '600');

  await page.keyboard.press('ControlOrMeta+Z');
  await expect(text(page, 'A1')).toHaveCSS('font-weight', '400');
  await expect(text(page, 'A3')).toHaveCSS('font-weight', '400');
  await expect(tool(page, 'Bold')).toHaveAttribute('aria-pressed', 'false');

  await page.keyboard.press('ControlOrMeta+Shift+Z');
  await expect(text(page, 'A1')).toHaveCSS('font-weight', '600');
  await expect(text(page, 'A3')).toHaveCSS('font-weight', '600');

  await sizeBox(page).click();
  await page.keyboard.type('24');
  await page.keyboard.press('Enter');
  await expect(text(page, 'A1')).toHaveCSS('font-size', '32px');
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(text(page, 'A1')).toHaveCSS('font-size', '14.6667px');
  await expect(sizeBox(page)).toHaveValue('11');
  await expect(text(page, 'A1')).toHaveCSS('font-weight', '600');
});

test('text formats are kept after a reload', async ({ page }) => {
  await newSpreadsheet(page);
  await fill(page, ['Total']);
  await cell(page, 'A1').click();
  await (await fonts(page)).getByRole('menuitemradio', { name: 'Courier New' }).click();
  await sizeBox(page).click();
  await page.keyboard.type('14');
  await page.keyboard.press('Enter');
  await tool(page, 'Bold').click();
  await moreFont(page, 'Italic');
  await page.keyboard.press('ControlOrMeta+U');
  await moreFont(page, 'Strikethrough');
  await pick(page, 'Font Color', 'Blue');
  await pick(page, 'Fill Color', 'Green, Accent 6, Lighter 80%');
  await saved(page);

  await page.reload();
  await expect(cell(page, 'A1')).toHaveText('Total');
  const a1 = text(page, 'A1');
  await expect(a1).toHaveCSS('font-family', /^"Courier New",/);
  await expect(a1).toHaveCSS('font-size', '18.6667px');
  await expect(a1).toHaveCSS('font-weight', '600');
  await expect(a1).toHaveCSS('font-style', 'italic');
  await expect(a1).toHaveCSS('text-decoration-line', 'underline line-through');
  await expect(a1).toHaveCSS('color', 'rgb(0, 112, 192)');
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(226, 240, 217)');
  await expect(fontBox(page)).toHaveValue('Courier New');
  await expect(sizeBox(page)).toHaveValue('14');
  await expect(tool(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');
});

import { expect, test } from '@playwright/test';

import { newDocument, paragraphs, text } from './doc-fixtures.ts';

test('[DOCS-FONT-007] Custom Colors opens on the selected color and accepts keyboard input', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Color sample');
  await text(page).press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Font Color', exact: true }).click();

  async function customColors() {
    await page.getByRole('button', { name: 'Font Color options' }).click();
    await page.getByRole('menuitem', { name: 'More Colors', exact: true }).click();
    return page.getByRole('dialog', { name: 'Custom Colors' });
  }

  const dialog = await customColors();
  const hex = dialog.getByRole('textbox', { name: 'Hex' });
  await expect(hex).toHaveValue('#FF0000');
  await hex.selectText();
  await hex.pressSequentially('12AB56');
  await expect(dialog.getByRole('spinbutton', { name: 'Green' })).toHaveValue('171');
  await dialog.getByRole('spinbutton', { name: 'Blue' }).fill('20');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(paragraphs(page).getByText('Color sample')).toHaveCSS('color', 'rgb(18, 171, 20)');
  const reopened = await customColors();
  const current = reopened.getByRole('textbox', { name: 'Hex' });
  await expect(current).toHaveValue('#12AB14');
  const spectrum = reopened.getByRole('button', { name: 'Color spectrum' });
  await expect.poll(() => spectrum.evaluate((el) => el.clientWidth - el.clientHeight)).toBe(0);
  const hue = reopened.getByRole('slider', { name: 'Hue' });
  await expect(hue).toHaveCSS('background-image', /^linear-gradient/);
  await hue.press('ArrowRight');
  await expect(current).not.toHaveValue('#12AB14');
});

test('[DOCS-PARA-003] font changes including the paragraph mark follow through to list labels', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('First');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Second');
  await text(page).press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Bullets', exact: true }).click();
  const size = page.getByRole('combobox', { name: 'Font Size' });
  await size.fill('20');
  await size.press('Enter');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  const marker = (property: 'fontSize' | 'fontWeight') =>
    paragraphs(page)
      .first()
      .evaluate((el, key) => getComputedStyle(el, '::before')[key], property);
  await expect.poll(() => marker('fontSize')).toBe('26.6667px');
  await expect.poll(() => marker('fontWeight')).toBe('700');
  await expect(paragraphs(page).last()).toHaveAttribute('data-label', '•');

  await text(page).press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Numbering', exact: true }).click();
  await expect(paragraphs(page).first()).toHaveAttribute('data-label', '1.');
  await expect.poll(() => marker('fontSize')).toBe('26.6667px');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+End');
  await size.fill('30');
  await size.press('Enter');
  await expect(text(page).getByText('First', { exact: true })).toHaveCSS('font-size', '40px');
  await expect.poll(() => marker('fontSize')).toBe('26.6667px');
});

test('[DOCS-FONT-003] Format Painter paints once, stays active on double click, and cancels', async ({
  page,
}) => {
  await newDocument(page);
  const doc = text(page);
  for (const line of ['Source', 'First', 'Second', 'Third', 'Fourth']) {
    if (line !== 'Source') await page.keyboard.press('Enter');
    await page.keyboard.insertText(line);
  }
  const source = doc.getByText('Source', { exact: true });
  const ribbon = page.getByRole('toolbar', { name: 'Document formatting' });
  await source.dblclick();
  await ribbon.getByRole('button', { name: 'Bold', exact: true }).click();
  const painter = ribbon.getByRole('button', { name: 'Format Painter', exact: true });
  await painter.click();
  await expect(painter).toHaveAttribute('aria-pressed', 'true');
  const first = doc.getByText('First', { exact: true });
  await first.click();
  await expect(first).toHaveCSS('font-weight', '700');
  await expect(painter).toHaveAttribute('aria-pressed', 'false');

  await source.dblclick();
  await painter.dblclick();
  const second = doc.getByText('Second', { exact: true });
  const third = doc.getByText('Third', { exact: true });
  await second.click();
  await expect(second).toHaveCSS('font-weight', '700');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.insertText('!');
  await third.click();
  await expect(third).toHaveCSS('font-weight', '700');
  await expect(painter).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(painter).toHaveAttribute('aria-pressed', 'false');
  const fourth = doc.getByText('Fourth', { exact: true });
  await fourth.click();
  await expect(fourth).toHaveCSS('font-weight', '400');
  await source.dblclick();
  await painter.dblclick();
  await painter.click();
  await expect(painter).toHaveAttribute('aria-pressed', 'false');
});

test('[DOCS-FONT-003] copied formatting includes paragraph settings with the paragraph mark', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Source');
  await page.keyboard.press('ControlOrMeta+e');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+l');
  await page.keyboard.insertText('Destination');

  await text(page).getByText('Source', { exact: true }).click({ clickCount: 3 });
  await page.keyboard.press('ControlOrMeta+Shift+c');
  await text(page).getByText('Destination', { exact: true }).dblclick();
  await page.keyboard.press('ControlOrMeta+Shift+v');
  await expect(paragraphs(page).last()).toHaveCSS('text-align', 'left');
  await text(page).getByText('Destination', { exact: true }).click({ clickCount: 3 });
  await page.keyboard.press('ControlOrMeta+Shift+v');
  await expect(paragraphs(page).last()).toHaveCSS('text-align', 'center');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page).last()).toHaveCSS('text-align', 'left');
});

test('[DOCS-FONT-004] the five case commands, Shift+F3 and Undo preserve run formatting', async ({
  page,
}) => {
  await newDocument(page);
  const doc = text(page);
  await page.keyboard.insertText('hELLo world. gooD DAY');
  await doc.getByText('hELLo world. gooD DAY').click();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+a');

  const original = 'hELLo world. gooD DAY';
  for (const [name, output, firstWord] of [
    ['Sentence case.', 'Hello world. Good day', 'Hello'],
    ['lower case', 'hello world. good day', 'hello'],
    ['UPPER CASE', 'HELLO WORLD. GOOD DAY', 'HELLO'],
    ['Capitalize Each Word', 'Hello World. Good Day', 'Hello'],
    ['tOGGLE cASE', 'HellO WORLD. GOOd day', 'HellO'],
  ] as const) {
    await page.getByRole('button', { name: 'Change Case' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    await expect(paragraphs(page)).toHaveText(output);
    await expect(doc.getByText(firstWord, { exact: true })).toHaveCSS('font-weight', '700');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(paragraphs(page)).toHaveText(original);
  }
  for (const expected of [
    'HELLO WORLD. GOOD DAY',
    'hello world. good day',
    'Hello World. Good Day',
  ]) {
    await page.keyboard.press('Shift+F3');
    await expect(paragraphs(page)).toHaveText(expected);
  }
});

test('[DOCS-FONT-005] ribbon and keyboard size changes and Ctrl+Space reset', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.insertText('Sample');
  await page.keyboard.press('ControlOrMeta+a');
  const size = page.getByRole('combobox', { name: 'Font Size' });
  await page.getByRole('button', { name: 'Grow Font Size', exact: true }).click();
  await expect(size).toHaveValue('12');
  await page.getByRole('button', { name: 'Shrink Font Size', exact: true }).click();
  await expect(size).toHaveValue('11');
  for (const [key, points] of [
    ['Control+Shift+Period', '12'],
    [
      (await page.evaluate(() => navigator.platform.includes('Mac')))
        ? 'Control+Shift+Comma'
        : 'Control+Shift+BracketLeft',
      '11',
    ],
    ['Control+BracketLeft', '10'],
    ['Control+BracketRight', '11'],
  ] as const) {
    await page.keyboard.press(key);
    await expect(size).toHaveValue(points);
  }
  for (const name of ['Bold', 'Font Color', 'Highlight'])
    await page.getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+e');
  const sample = text(page).getByText('Sample', { exact: true });
  await expect(sample).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  await expect(sample).toHaveCSS('color', 'rgb(255, 0, 0)');
  await page.keyboard.press('Control+Space');
  await expect(sample).toHaveCSS('font-weight', '400');
  await expect(sample).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(sample).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(paragraphs(page)).toHaveCSS('text-align', 'center');
});

test('[DOCS-FONT-006] Font Size clamps, accepts half points and rejects invalid entries', async ({
  page,
}) => {
  await newDocument(page);
  const size = page.getByRole('combobox', { name: 'Font Size' });
  for (const [value, result] of [
    ['0', '1'],
    ['2000', '1638'],
    ['7.5', '7.5'],
  ] as const) {
    await size.fill(value);
    await size.press('Enter');
    await expect(size).toHaveValue(result);
  }
  await size.fill('invalid');
  await size.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Font Size' });
  await expect(dialog.getByText('This is not a valid number.')).toBeVisible();
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(size).toHaveValue('7.5');
  await expect(text(page)).toBeFocused();
});

test('[DOCS-FONT-006] Font list shows theme, available and recently used families and filters as typed', async ({
  page,
}) => {
  await newDocument(page);
  await page.getByRole('button', { name: 'Font list', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Font', exact: true });
  await expect(menu.getByText('Theme Fonts', { exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: 'Calibri Light (Headings)' })).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: 'Calibri (Body)' })).toBeVisible();
  await expect(menu.getByText('All Fonts', { exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: 'Inter', exact: true })).toHaveCSS(
    'font-family',
    /^Inter,/,
  );
  await page.keyboard.press('Escape');
  const font = page.getByRole('combobox', { name: 'Font', exact: true });
  await font.fill('carlit');
  await expect(menu.getByRole('menuitemradio')).toHaveCount(1);
  await menu.getByRole('menuitemradio', { name: 'Carlito', exact: true }).click();
  await expect(font).toHaveValue('Carlito');
  await page.getByRole('button', { name: 'Font list', exact: true }).click();
  await expect(menu.getByText('Most Recently Used', { exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { name: 'Carlito', exact: true })).toHaveCount(2);
});

test('[DOCS-DRAG-009] Paste menu and chip switch formatting as one edit', async ({ page }) => {
  await newDocument(page);
  const doc = text(page);
  await page.keyboard.insertText('Before after');
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  const markup = '<p><span style="color:#ff0000;font-size:24pt"><strong>Rich</strong></span></p>';
  await doc.evaluate((el, html) => {
    const data = new DataTransfer();
    data.setData('text/html', html);
    data.setData('text/plain', 'Plain');
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }));
  }, markup);
  const rich = doc.getByText('Rich', { exact: true });
  await expect(rich).toHaveCSS('color', 'rgb(255, 0, 0)');
  const chip = page.getByRole('button', { name: 'Paste Options', exact: true });
  await chip.click();
  await page.getByRole('menuitemradio', { name: 'Merge Formatting' }).click();
  await expect(rich).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(rich).toHaveCSS('font-weight', '700');
  await expect(rich).toHaveCSS('font-size', /^14\.66/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText('Before after');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(paragraphs(page)).toHaveText('Before Richafter');

  await page.evaluate((html) => {
    Object.defineProperty(navigator.clipboard, 'read', {
      value: () =>
        Promise.resolve([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([' Plain'], { type: 'text/plain' }),
          }),
        ]),
    });
  }, markup);
  // Word's Clipboard button: Cut and Copy, then the three ways to paste.
  await page.getByRole('button', { name: 'Clipboard', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Clipboard', exact: true });
  for (const name of ['Paste', 'Paste Text Only', 'Paste With Merge Formatting']) {
    await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
  }
  await menu.getByRole('menuitem', { name: 'Paste Text Only', exact: true }).click();
  await expect(paragraphs(page)).toHaveText('Before Rich Plainafter');
  await page.keyboard.press('ControlOrMeta+Shift+v');
  await expect(paragraphs(page)).toHaveText('Before Rich Plain Plainafter');
});

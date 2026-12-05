import { expect, type Locator, test } from '@playwright/test';
import { newDocument, paragraphs } from '../../../spec/acceptance/doc-fixtures.ts';

async function boundsOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Expected a visible control');
  return box;
}

test('[DOCS-MENU-001] text menu opens beside the pointer and at the keyboard caret', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Project notes');
  const p = paragraphs(page).first();
  const bounds = await boundsOf(p);
  const x = bounds.x + 35,
    y = bounds.y + 8;
  await page.mouse.click(x, y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Text options' });
  await expect(menu).toBeVisible();
  const pos = await boundsOf(menu);
  expect(Math.abs(pos.x - x)).toBeLessThan(8);
  for (const name of ['Keep Source Formatting', 'Merge Formatting', 'Keep Text Only']) {
    await menu.getByRole('menuitem', { name, exact: true }).hover();
    await expect(page.locator('.x-tooltip')).toHaveText(name);
  }
  await expect(menu.getByRole('menuitem', { name: 'Restart at 1' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(
    menu.getByRole('toolbar').getByRole('button', { name: 'Font', exact: true }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('[DOCS-EDIT-008] spelling underlines, keyboard suggestions, undo and personal dictionary', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('A mispelled word');
  const marks = () => page.evaluate(() => CSS.highlights.get('doc-spelling')?.size ?? 0);
  await expect.poll(marks).toBe(1);
  await page.keyboard.press('F7');
  const menu = page.getByRole('menu', { name: 'Text options' });
  await menu.getByRole('menuitem', { name: 'misspelled', exact: true }).click();
  await expect(paragraphs(page)).toHaveText('A misspelled word');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText('A mispelled word');
  await expect.poll(marks).toBe(1);
  await page.keyboard.press('F7');
  await menu.getByRole('menuitem', { name: 'Add to Dictionary' }).click();
  await expect.poll(marks).toBe(0);
  await page.reload();
  await expect(paragraphs(page)).toHaveText('A mispelled word');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('doc-spelling')?.size)).toBe(0);
});

test('[DOCS-MENU-001] mouse selection offers formatting while keyboard selection stays clear', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Project notes');
  await page.keyboard.press('Shift+ArrowLeft');
  const bar = page.getByRole('toolbar', { name: 'Mini toolbar' });
  await expect(bar).toBeHidden();
  await paragraphs(page)
    .first()
    .dblclick({ position: { x: 12, y: 8 } });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(paragraphs(page).locator('span').first()).toHaveCSS('font-weight', '700');
  await expect(bar).toBeHidden();
});

test('[DOCS-MENU-002] preview menus jump by typing and modal dialogs drag and cycle focus', async ({
  page,
}) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Layout', exact: true }).click();
  await page.getByRole('button', { name: 'Margins', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Margins', exact: true });
  const preset = menu.getByRole('menuitemradio', { name: 'Normal', exact: true });
  await menu.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });
  const [top, bottom, left, right] = await Promise.all(
    ['Top: 1″', 'Bottom: 1″', 'Left: 1″', 'Right: 1″'].map((label) =>
      boundsOf(preset.getByText(label, { exact: true })),
    ),
  );
  expect(top?.x).toBe(left?.x);
  expect(bottom?.x).toBe(right?.x);
  expect(top?.y).toBe(bottom?.y);
  expect(left?.y).toBe(right?.y);
  expect((await boundsOf(menu)).width).toBeGreaterThan(260);
  await page.keyboard.type('wid');
  await expect(menu.getByRole('menuitemradio', { name: 'Wide', exact: true })).toBeFocused();
  await menu.getByRole('menuitem', { name: 'Custom Margins…', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveCSS('color', 'rgb(36, 36, 36)');
  const box = await boundsOf(dialog);
  const header = await boundsOf(dialog.getByRole('heading'));
  await page.mouse.move(header.x + 6, header.y + 8);
  await page.mouse.down();
  await page.mouse.move(header.x + 70, header.y + 48, { steps: 4 });
  await page.mouse.up();
  expect((await boundsOf(dialog)).x).toBeGreaterThan(box.x + 40);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('[DOCS-MENU-002] a click outside a modal dialog cancels it', async ({ page }) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: 'Keyboard Shortcuts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  const box = await boundsOf(dialog);
  // A press that starts in the search box and ends outside, as when selecting its text, stays.
  const search = await boundsOf(dialog.getByLabel('Search shortcuts'));
  await page.mouse.move(search.x + 10, search.y + search.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 40, box.y + box.height + 20, { steps: 3 });
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await dialog.click({ position: { x: 20, y: box.height - 20 } });
  await expect(dialog).toBeVisible();
  await page.mouse.click(Math.max(4, box.x - 40), box.y + box.height / 2);
  await expect(dialog).toHaveCount(0);
});

test('[DOCS-MENU-001] a context menu near the bottom edge flips and dismisses on scroll and outside press', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Document text');
  const paper = await boundsOf(page.locator('.doc-content'));
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('Expected a browser viewport');
  const x = paper.x + paper.width - 10,
    y = viewport.height - 44;
  const menu = page.getByRole('menu', { name: 'Text options' });
  await page.mouse.click(x, y, { button: 'right' });
  await expect(menu).toBeVisible();
  const opened = await boundsOf(menu);
  expect(opened.y + opened.height).toBeLessThanOrEqual(y + 2);
  expect(opened.x + opened.width).toBeLessThanOrEqual(viewport.width);
  await page.mouse.move(paper.x + 20, y);
  await page.mouse.wheel(0, 180);
  await expect(menu).toBeHidden();
  await page.mouse.click(x, y, { button: 'right' });
  await expect(menu).toBeVisible();
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await expect(menu).toBeHidden();
});

test('[DOCS-MENU-001] link context actions use the link under the pointer', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type('https://example.com ');
  const link = paragraphs(page).getByRole('link');
  await link.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Text options' });
  await menu.getByRole('menuitem', { name: 'Link', exact: true }).click();
  const sub = menu.getByRole('menu', { name: 'Link', exact: true });
  for (const name of ['Edit Link', 'Open Link', 'Copy Link', 'Remove Link'])
    await expect(sub.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await sub.getByRole('menuitem', { name: 'Remove Link' }).click();
  await expect(link).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(link).toBeVisible();
});

test('[DOCS-MENU-002] a dialog dropdown restores focus and Escape closes one level', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.press('ControlOrMeta+Alt+v');
  const dialog = page.getByRole('dialog', { name: 'Paste Special' });
  const choice = dialog.getByRole('combobox', { name: 'Paste as' });
  await choice.press('ArrowDown');
  const list = dialog.getByRole('listbox', { name: 'Paste as' });
  await expect(list.getByRole('option', { name: 'Keep Source Formatting' })).toBeFocused();
  await page.keyboard.press('m');
  await expect(list.getByRole('option', { name: 'Merge Formatting' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(choice).toBeFocused();
  await choice.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(choice).toHaveText('Keep Text Only');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('[DOCS-EDIT-008] ignoring a spelling lasts for this session and leaves the text intact', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('The wrod appears twice: wrod.');
  const marked = () => page.evaluate(() => CSS.highlights.get('doc-spelling')?.size);
  await expect.poll(marked).toBe(2);
  await page.keyboard.press('F7');
  await page.getByRole('menuitem', { name: 'Ignore', exact: true }).click();
  await expect.poll(marked).toBe(0);
  await expect(paragraphs(page)).toHaveText('The wrod appears twice: wrod.');
  await page.reload();
  await expect.poll(marked).toBe(2);
});

test('[DOCS-EDIT-008] offline table-cell spelling retains the table commands', async ({
  page,
  context,
}) => {
  await newDocument(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await context.setOffline(true);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('gridcell', { name: '2 x 1 Table', exact: true }).click();
  await page.keyboard.insertText('mispelled');
  const cell = page.getByRole('cell').first();
  const word = cell.getByText('mispelled', { exact: true });
  await word.click({ button: 'right', position: { x: 8, y: 8 } });
  const menu = page.getByRole('menu', { name: 'Table actions' });
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).press('ArrowRight');
  await expect(menu.getByRole('menuitem', { name: 'Delete Table', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await menu.getByRole('menuitem', { name: 'misspelled', exact: true }).click();
  await expect(cell).toHaveText('misspelled');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell).toHaveText('mispelled');
});

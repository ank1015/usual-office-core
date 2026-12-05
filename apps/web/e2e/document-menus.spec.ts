import { expect, type Locator, test } from '@playwright/test';
import { newDocument, paragraphs } from '../../../spec/acceptance/doc-fixtures.ts';

async function boundsOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Expected a visible control');
  return box;
}

test('[DOCS-MENU-002] preview menus jump by typing and modal dialogs drag and cycle focus', async ({
  page,
}) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Layout', exact: true }).click();
  await page.getByRole('button', { name: 'Margins', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Margins', exact: true });
  await page.keyboard.type('wid');
  await expect(menu.getByRole('menuitemradio', { name: 'Wide', exact: true })).toBeFocused();
  await menu.getByRole('menuitem', { name: 'Custom Margins…', exact: true }).click();
  const dialog = page.getByRole('dialog');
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

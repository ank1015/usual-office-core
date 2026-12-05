import { expect, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

test('a footnote in a table cell prints on the reference page with its workbook value', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await page.goto('/');
  await newSheet(page);
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  await input.fill('42');
  await input.press('Enter');
  await button('Add').click();
  await page.getByRole('menuitem', { name: 'Document', exact: true }).click();
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  await expect(body).toBeFocused();
  await page.keyboard.type('First page');
  await page.keyboard.press('ControlOrMeta+Enter');
  await tab('Insert').click();
  await button('Table').click();
  await page.getByRole('gridcell', { name: '1 x 1 Table', exact: true }).click();
  await page.keyboard.type('Result');
  await page.keyboard.press('ControlOrMeta+Alt+f');
  const note = page.getByRole('textbox', { name: 'Footnote 1', exact: true });
  await expect(note).toBeFocused();
  await tab('Insert').click();
  await button('Cell Value').click();
  const dialog = page.getByRole('dialog', { name: 'Insert Cell Value' });
  await dialog.getByRole('textbox', { name: 'Cell', exact: true }).fill('Sheet1!A1');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const field = { name: 'Cell value Sheet1!A1', exact: true };
  await expect(note.getByRole('group', field)).toHaveText('42');
  await expect(note.getByRole('group', field)).toHaveCSS('background-color', 'rgb(230, 230, 230)');
  await expect(body.getByRole('cell')).toHaveText('Result1');
  await page.emulateMedia({ media: 'print' });
  const second = page.getByRole('group', { name: 'Page 2', exact: true });
  await expect(second.getByRole('cell')).toHaveText('Result1');
  await expect(second.getByRole('group', field)).toHaveText('42');
});

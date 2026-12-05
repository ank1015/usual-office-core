import { expect, test } from '@playwright/test';

import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('a footnote in a table cell prints on the reference page with its note text', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await newDocument(page);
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
  await page.keyboard.type('42');
  await expect(body.getByRole('cell')).toHaveText('Result1');
  await page.emulateMedia({ media: 'print' });
  const second = page.getByRole('group', { name: 'Page 2', exact: true });
  await expect(second.getByRole('cell')).toHaveText('Result1');
  await expect(second.getByText('42', { exact: true })).toHaveText('42');
});

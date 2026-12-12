import { expect, test } from '@playwright/test';
import { newDocument, paragraphs } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-TAB-001] a local document can be named, reopened, downloaded and deleted from home', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('First draft');
  await expect(page.getByRole('status').first()).toHaveText('Saved to this device');
  await page.getByRole('button', { name: 'Back to the workspace' }).click();
  const menu = (name: string) => page.getByRole('button', { name: 'More actions for ' + name });
  await menu('Untitled workbook').click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const title = page.getByRole('textbox', { name: 'Workbook name' });
  await title.fill('Field notes');
  await title.press('Enter');
  await page.getByRole('link', { name: 'Field notes' }).click();
  await expect(paragraphs(page)).toHaveText('First draft');
  await page.getByRole('button', { name: 'Back to the workspace' }).click();
  await menu('Field notes').click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download' }).click();
  expect((await downloading).suggestedFilename()).toBe('Field notes.uoffice');
  for (const action of ['Cancel', 'Delete']) {
    await menu('Field notes').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete Field notes?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dialog.getByRole('button', { name: action }).click();
  }
  await expect(page.getByRole('link', { name: 'Field notes' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Field notes' })).toHaveCount(0);
});

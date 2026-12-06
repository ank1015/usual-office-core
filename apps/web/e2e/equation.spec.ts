import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-INSERT-009] insert, preview and edit an equation', async ({ page }) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Insert' }).click();
  await page.getByRole('button', { name: 'Equation', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Equation Tools' });
  const input = pane.getByRole('textbox', { name: 'Equation', exact: true });
  await input.fill('x=(-b±√(b^2-4ac))/2a');
  await expect(pane.getByLabel('Equation preview').locator('math mfrac msqrt msup')).toHaveCount(1);
  await pane.getByRole('button', { name: 'Insert on page' }).click();
  const equation = page.locator('[data-doc-object="equation"]');
  await equation.dblclick();
  await input.fill('a^2+b^2=c^2');
  await pane.getByRole('button', { name: 'Update equation' }).click();
  await expect(equation.locator('msup')).toHaveCount(3);
});

test('[DOCS-INSERT-009, DOCS-REF-003/006, DOCS-FILE-027] reopen a bookmarked equation, caption and cross-references through the import worker', async ({
  page,
}, testInfo) => {
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const dialog = page.getByRole('dialog');
  async function choose(label: string, option: string) {
    await dialog.getByRole('combobox', { name: label, exact: true }).click();
    await dialog.getByRole('option', { name: option, exact: true }).click();
  }
  await tab('Insert').click();
  await button('Equation').click();
  const pane = page.getByRole('complementary', { name: 'Equation Tools' });
  await pane.getByRole('textbox', { name: 'Equation', exact: true }).fill('a^2+b^2=c^2');
  await pane.getByRole('button', { name: 'Insert on page' }).click();

  await tab('References').click();
  await button('Insert Caption').click();
  await choose('Label', 'Equation');
  await dialog.getByRole('textbox', { name: 'Caption text' }).fill('Pythagoras');
  await button('OK').click();
  const caption = body
    .getByRole('paragraph')
    .filter({ has: page.locator('[data-doc-object="sequence"]') });
  await expect(caption).toHaveText('Equation 1 Pythagoras');
  await caption.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await tab('Insert').click();
  await button('Bookmarks').click();
  await page.getByRole('menuitem', { name: 'New Bookmark' }).click();
  await dialog.getByLabel('Bookmark name').fill('Theorem');
  await button('Add').click();
  await body.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await tab('References').click();
  for (const display of ['Text', 'Page number']) {
    await button('Cross-reference').click();
    await choose('Reference type', 'Bookmark');
    if (display === 'Page number') await choose('Insert reference to', display);
    await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  }
  const fields = body.locator('[data-doc-object="reference"]');
  await expect(fields).toHaveText(['Equation 1 Pythagoras', '1']);
  await button('File').click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Document', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download as Word Document (.docx)' }).click();
  const path = testInfo.outputPath('Theorem.docx');
  await (await downloading).saveAs(path);
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  const importing = page.waitForEvent('worker');
  await page.getByLabel('Import Word document').setInputFiles(path);
  await importing;
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Theorem');
  await expect(body.locator('math msup')).toHaveCount(3);
  await expect(caption).toHaveText('Equation 1 Pythagoras');
  await expect(fields).toHaveText(['Equation 1 Pythagoras', '1']);
  await tab('Insert').click();
  await button('Bookmarks').click();
  await page.getByRole('menuitem', { name: 'New Bookmark' }).click();
  await choose('Bookmarks', 'Theorem');
  await button('Go to').click();
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toBe('Equation 1 Pythagoras');
});

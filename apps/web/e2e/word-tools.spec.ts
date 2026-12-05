import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-FILE-026] File renames and confirms deletion', async ({ page }) => {
  await newDocument(page);
  const file = page.getByRole('button', { name: 'File', exact: true });
  await file.click();
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  const title = page.getByRole('textbox', { name: 'File name' });
  await title.fill('Draft to remove');
  await title.press('Enter');
  await file.click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete Draft to remove?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(title).toHaveValue('Draft to remove');
  await file.click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No documents yet')).toBeVisible();
});

test('[DOCS-FILE-027] import shows progress and recovers from an invalid Word file', async ({
  page,
}) => {
  await page.goto('/');
  const progressShown = page.getByRole('progressbar', { name: 'Import progress' });
  let release = () => {};
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/import.worker-*.js', async (route) => {
    await paused;
    await route.continue();
  });
  const workerRequest = page.waitForEvent('worker');
  await page.getByLabel('Import Word document').setInputFiles({
    name: 'bad.docx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('invalid'),
  });
  await expect(progressShown).toBeVisible();
  release();
  await workerRequest;
  await expect(page.getByRole('alert')).toContainText('could not be opened');
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
});

test('[DOCS-FILE-028] importing an embedded worksheet shows a named attachment', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('Import Word document')
    .setInputFiles('crates/core/tests/fixtures/embedded-worksheet.docx');
  await expect(
    page.getByText('Microsoft_Office_Excel_97-2003_Worksheet1.xls', { exact: false }).first(),
  ).toBeVisible();
});

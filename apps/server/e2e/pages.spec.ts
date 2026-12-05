// A page an agent writes (decision 0021), through the real Worker (`wrangler dev`): Claude, signed
// in for the file's owner, adds a page reading a sheet by a script (`run`); the owner, with the
// file open, sees the new tab and the page in it at once, and what it shows change when Claude
// changes the cells it reads. Claude then allows a site the page may reach (spec/pages/network.md,
// PAGES-NET-005), which the workbook then lists and the owner's status bar shows.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { CLAUDE_CALLBACK, connectApp } from './oauth.ts';
import { inFile, run, runOk } from './run.ts';

test.use({ viewport: { width: 1512, height: 806 } });

/** Signs in through the dialog, with the code the test hook gives. */
async function signIn(page: Page, email: string) {
  await page.getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/start')),
    dialog.getByRole('button', { name: 'Next' }).click(),
  ]);
  const { code } = (await response.json()) as { code: string };
  const enter = page.getByRole('dialog', { name: 'Enter code' });
  await enter.getByRole('textbox', { name: /^Code sent to/ }).fill(code);
  await enter.getByRole('button', { name: 'Sign in' }).click();
  await expect(enter).toBeHidden();
}

const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });

test('a page Claude writes is shown live, and follows the cells it reads', async ({
  page,
  baseURL,
}) => {
  const email = `pages-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await newSheet(page);
  // Typed once the grid is there, and has the keyboard.
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Revenue');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1200\n');
  await expect(cell(page, 'B1')).toHaveText('1200');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(cell(page, 'B1')).toHaveText('1200');

  const files = await page.request.get('/api/files');
  const { files: list } = (await files.json()) as { files: { id: string }[] };
  const file = list[0]?.id ?? '';
  const claude = await connectApp(page, baseURL, 'Claude', CLAUDE_CALLBACK);
  const html = `<h1>Revenue <span id="revenue"></span></h1>
<script>
  usual.onChange(() => usual.getCell('Sheet1!B1').then((cell) => {
    document.getElementById('revenue').textContent = cell.display;
  }));
</script>`;
  await runOk(claude, inFile(file, `wb.addPage('Summary', { html: ${JSON.stringify(html)} });`));

  const tab = page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name: 'Summary' });
  await expect(tab).toBeVisible();
  await tab.click({ position: { x: 24, y: 8 } });
  const shown = page.frameLocator('iframe[title="Summary"]');
  await expect(shown.getByRole('heading')).toHaveText('Revenue 1200');

  await runOk(claude, inFile(file, "wb.range('Sheet1!B1').setValues([[1500]]);"));
  await expect(shown.getByRole('heading')).toHaveText('Revenue 1500');

  await runOk(claude, inFile(file, "wb.allowSite('cdn.jsdelivr.net');"));
  const status = page.getByRole('group', { name: 'Page status' });
  await expect(status).toContainText('Reaches cdn.jsdelivr.net');
  expect(await runOk(claude, inFile(file, 'return wb.allowedSites;'))).toMatchObject({
    result: ['cdn.jsdelivr.net'],
  });
  const refused = await run(claude, inFile(file, "wb.allowSite('localhost');"));
  expect(refused.isError).toBe(true);
});

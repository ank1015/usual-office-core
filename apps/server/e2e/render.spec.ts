// A preview link (decision 0028, AGENTS-PAGES-002) through the real Worker (`wrangler dev`):
// Claude, signed in for a person, makes a page that reads a cell, then a preview link to it with
// `page.preview()` in a script. Opened in a browser with no account, as an agent's own browser
// would, it shows the page alone, its script running and reading the cell; a reload after a later
// change shows the change.

import { expect, type Page, test } from '@playwright/test';

import { CLAUDE_CALLBACK, connectApp } from './oauth.ts';
import { inFile, runOk } from './run.ts';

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

const HTML = `<!doctype html>
<html><body>
<h1>Revenue <span id="revenue"></span></h1>
<script>
  usual.getCell('Sheet1!B1').then((cell) => {
    document.getElementById('revenue').textContent = cell.display;
  });
</script>
</body></html>`;

test("a script's preview link shows the page alone, its script reading cells, as the workbook is at each load", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto('/');
  await signIn(page, `preview-${crypto.randomUUID().slice(0, 8)}@example.com`);
  const claude = await connectApp(page, baseURL, 'Claude', CLAUDE_CALLBACK);
  const made = await runOk(
    claude,
    `const wb = await workbooks.create({ name: 'Report' });
     wb.range('Sheet1!A1').setValues([['Revenue', 1200]]);
     wb.addPage('Summary', { html: ${JSON.stringify(HTML)} });
     return wb.id;`,
  );
  const file = made.result as string;
  const { result } = await runOk(
    claude,
    inFile(file, `return await wb.page('Summary').preview();`),
  );
  const { url, expires } = result as { url: string; expires: string };
  // On the address the agent reached, for an hour.
  expect(url).toMatch(new RegExp(`^${baseURL}/#/render/[A-Za-z0-9_-]{43}$`));
  expect(Date.parse(expires) - Date.now()).toBeGreaterThan(59 * 60_000);

  // A browser of its own, with no account: the link is the access.
  const context = await browser.newContext();
  const viewer = await context.newPage();
  await viewer.goto(url);
  await expect(viewer.getByRole('main', { name: 'Page Summary' })).toBeVisible();
  const frame = viewer.frameLocator('iframe[title="Summary"]');
  await expect(frame.getByRole('heading')).toHaveText('Revenue 1200');
  // The page alone: nothing of the editor or the workspace.
  await expect(viewer.getByRole('tablist')).toHaveCount(0);
  await expect(viewer.getByRole('toolbar')).toHaveCount(0);
  await expect(viewer.getByRole('button')).toHaveCount(0);

  // Changed by a later script: a reload shows the workbook as it is now.
  await runOk(claude, inFile(file, `wb.range('Sheet1!B1').setValues(1500);`));
  await viewer.reload();
  await expect(frame.getByRole('heading')).toHaveText('Revenue 1500');

  // A key that is none says so, not a blank page.
  await viewer.goto(url.replace(/[A-Za-z0-9_-]{43}$/, 'A'.repeat(43)));
  await expect(viewer.getByRole('alert')).toHaveText(
    "This preview link has expired or isn't valid.",
  );
  await context.close();
});

// Editing a page as it is shown, with others (spec/pages/editing.md, PAGES-EDIT-006 and 007),
// through the real Worker (`wrangler dev`): the owner makes a heading bold in Edit mode, and
// Claude, which read the page before, changes a piece of it (`editHtml`, by a script); both stay.
// A second browser sees which element the owner has selected.

import { type Browser, expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { CLAUDE_CALLBACK, connectApp } from './oauth.ts';
import { inFile, runOk } from './run.ts';

const VIEW = { width: 1512, height: 806 };
test.use({ viewport: VIEW });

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

async function newPage(browser: Browser) {
  const context = await browser.newContext({ viewport: VIEW });
  return { context, page: await context.newPage() };
}

/** A new spreadsheet, backed up on signing in, and open again. */
async function serverFile(page: Page, email: string) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Start\n');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const tabOf = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name });
const frameOf = (page: Page) => page.frameLocator('iframe[title="Report"]');
const button = (page: Page, name: string) =>
  page.getByRole('tabpanel').getByRole('button', { name, exact: true });

test("a person's edit and Claude's change to a page both stay; others see what is selected", async ({
  page,
  browser,
  baseURL,
}) => {
  const email = `page-edit-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await serverFile(page, email);
  const files = await page.request.get('/api/files');
  const { files: list } = (await files.json()) as { files: { id: string }[] };
  const file = list[0]?.id ?? '';
  const claude = await connectApp(page, baseURL, 'Claude', CLAUDE_CALLBACK);
  await runOk(
    claude,
    inFile(file, "wb.addPage('Report', { html: '<h1>Revenue</h1><p>Figures</p>' });"),
  );

  await tabOf(page, 'Report').click({ position: { x: 24, y: 8 } });
  const heading = frameOf(page).getByRole('heading', { name: 'Revenue' });
  await expect(heading).toBeVisible();

  // Claude reads the page; the owner makes its heading bold before Claude changes it.
  expect(await runOk(claude, inFile(file, "return wb.page('Report').html;"))).toMatchObject({
    result: expect.stringContaining('<p'),
  });
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await button(page, 'Edit Page').click();
  await heading.click();
  await expect(button(page, 'Bold')).toBeEnabled();
  const weight = await heading.evaluate((h) => getComputedStyle(h).fontWeight);
  await button(page, 'Bold').click();
  await expect(heading).not.toHaveCSS('font-weight', weight);
  const bolded = await heading.evaluate((h) => getComputedStyle(h).fontWeight);

  // Robin, a guest by a link that edits, sees the heading outlined as the owner's.
  await page.getByRole('button', { name: 'Share' }).click();
  const share = page.getByRole('dialog', { name: 'Share "Untitled workbook"' });
  await share.getByRole('combobox', { name: 'Link permission' }).selectOption('edit');
  const link = share.getByRole('switch', { name: 'Anyone with the link' });
  await link.click();
  await expect(link).toBeChecked();
  await share.getByRole('button', { name: 'Copy link' }).click();
  const url = await share.getByRole('textbox', { name: 'Link' }).inputValue();
  await page.keyboard.press('Escape');
  await expect(share).toBeHidden();
  const other = await newPage(browser);
  await other.page.goto(url);
  const open = other.page.getByRole('dialog', { name: 'Open a shared file' });
  await open.getByRole('textbox', { name: 'Your name' }).fill('Robin');
  await open.getByRole('button', { name: 'Open' }).click();
  await tabOf(other.page, 'Report').click({ position: { x: 24, y: 8 } });
  await expect(frameOf(other.page).getByText(email.slice(0, email.indexOf('@')))).toBeVisible();

  // Claude changes one piece of the page: the rest, the owner's bold among it, stays.
  await runOk(claude, inFile(file, "wb.page('Report').editHtml('Figures', 'New figures');"));
  await expect(frameOf(page).getByText('New figures')).toBeVisible();
  await expect(heading).toHaveCSS('font-weight', bolded);
  await expect(frameOf(other.page).getByText('New figures')).toBeVisible();
  await expect(frameOf(other.page).getByRole('heading', { name: 'Revenue' })).toHaveCSS(
    'font-weight',
    bolded,
  );
  await other.context.close();
});

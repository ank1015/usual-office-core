// Backing up and sharing, in the app served by the real Worker (`wrangler dev`, a local D1
// database and the rooms' Durable Objects): a file made signed out is backed up on signing in,
// is the account's on another browser, and opens from a link in a browser with no account.

import { type Browser, expect, type Page, test } from '@playwright/test';

import { chooseImport, newSheet } from '../../../spec/acceptance/workbooks.ts';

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

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

test('[WORKSPACE-HOME-003] [WORKSPACE-HOME-103] a backed-up workbook opens on another device, receives imported tabs and opens by link', async ({
  page,
  browser,
}) => {
  const email = `owner-${crypto.randomUUID().slice(0, 8)}@example.com`;
  // Signed out: a spreadsheet only in this browser.
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Budget\n');
  await expect(cell(page, 'A1')).toHaveText('Budget');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();

  // Signing in asks once which files to back up: all of them, checked.
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  const choice = backup.getByRole('checkbox', { name: 'Untitled workbook' });
  await expect(choice).toBeChecked();
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Untitled workbook' })).toBeVisible();
  await expect(backup).toBeHidden();

  // The account's on another browser: listed there, and opened from the server.
  const other = await newPage(browser);
  // This device shares the owner's session and starts with an empty file store.
  await other.context.addCookies(await page.context().cookies());
  await other.page.goto('/');
  const onAccount = other.page.getByRole('table', { name: 'Workbooks' });
  await expect(onAccount.getByRole('cell', { name: 'Owned', exact: true })).toBeVisible();
  await onAccount.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(cell(other.page, 'A1')).toHaveText('Budget');
  await (
    await chooseImport(page)
  ).setFiles({ name: 'Data.csv', mimeType: 'text/csv', buffer: Buffer.from('4,=A1*2') });
  const dialog = page.getByRole('dialog', { name: 'Import' });
  await dialog.getByRole('radio', { name: 'An existing workbook' }).check();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Sheet1 (2)', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await other.page.getByRole('tab', { name: 'Sheet1 (2)', exact: true }).click();
  await expect(cell(other.page, 'B1')).toHaveText('8');
  await other.context.close();
  await page.getByRole('link', { name: 'Back to the workspace' }).click();

  // The owner turns the link on and copies it.
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(cell(page, 'A1')).toHaveText('Budget');
  // On the account: Excel's cloud after the name, with its tick once all is there.
  await expect(page.locator('.x-cloud')).toHaveAttribute('data-state', 'saved');
  await expect(page.locator('.x-cloud')).toHaveAttribute('data-tip', 'Saved to your account');
  await page.getByRole('button', { name: 'Share' }).click();
  const share = page.getByRole('dialog', { name: 'Share "Untitled workbook"' });
  await expect(share.getByRole('list', { name: 'People with access' })).toContainText(email);
  const link = share.getByRole('switch', { name: 'Anyone with the link' });
  await expect(link).not.toBeChecked();
  await expect(share.getByRole('button', { name: 'Copy link' })).toBeDisabled();
  // Clicked, not checked: it is checked once the server has turned the link on.
  await link.click();
  await expect(link).toBeChecked();
  await share.getByRole('button', { name: 'Copy link' }).click();
  const url = await share.getByRole('textbox', { name: 'Link' }).inputValue();
  expect(new URL(url).origin).toBe(new URL(page.url()).origin);
  expect(url).toMatch(/\/#\/link\/[\w-]+$/);

  // A browser with no account opens it under a name, and sees the file.
  const guest = await newPage(browser);
  await guest.page.goto(url);
  const open = guest.page.getByRole('dialog', { name: 'Open a shared file' });
  await open.getByRole('textbox', { name: 'Your name' }).fill('Robin');
  await open.getByRole('button', { name: 'Open' }).click();
  await expect(cell(guest.page, 'A1')).toHaveText('Budget');
  await expect(guest.page.getByRole('button', { name: 'Sign in' })).toBeVisible();

  // Turned off, the link no longer opens.
  await link.click();
  await expect(link).not.toBeChecked();
  await guest.page.goto(url);
  await open.getByRole('button', { name: 'Open' }).click();
  await expect(open.getByRole('alert')).toHaveText(
    "This link doesn't work. Ask the file's owner for a new one.",
  );
  await guest.context.close();
});

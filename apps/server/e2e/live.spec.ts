// Live editing through the real Worker (`wrangler dev`): two browsers with one file of the
// server's open edit it at once through its room, each a device of its order
// (apps/web/src/sync/stored.ts); one the owner, the other a guest by a link.

import { type Browser, expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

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

async function goTo(page: Page, address: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
}

async function saved(page: Page) {
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
}

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

test('the owner and a guest edit a file of the server live, and a viewer only sees', async ({
  page,
  browser,
}) => {
  const email = `live-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Start\n');
  await saved(page);
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(cell(page, 'A1')).toHaveText('Start');

  // A link that edits.
  await page.getByRole('button', { name: 'Share' }).click();
  const share = page.getByRole('dialog', { name: 'Share "Untitled workbook"' });
  const permission = share.getByRole('combobox', { name: 'Link permission' });
  await permission.selectOption('edit');
  const link = share.getByRole('switch', { name: 'Anyone with the link' });
  await link.click();
  await expect(link).toBeChecked();
  await share.getByRole('button', { name: 'Copy link' }).click();
  const url = await share.getByRole('textbox', { name: 'Link' }).inputValue();
  await page.keyboard.press('Escape');
  await expect(share).toBeHidden();

  const guest = await newPage(browser);
  await guest.page.goto(url);
  const open = guest.page.getByRole('dialog', { name: 'Open a shared file' });
  await open.getByRole('textbox', { name: 'Your name' }).fill('Robin');
  await open.getByRole('button', { name: 'Open' }).click();
  await expect(cell(guest.page, 'A1')).toHaveText('Start');

  // What each types appears in the other's.
  await goTo(page, 'B1');
  await page.keyboard.type('from the owner\n');
  await expect(cell(guest.page, 'B1')).toHaveText('from the owner');
  await goTo(guest.page, 'A2');
  await guest.page.keyboard.type('from Robin\n');
  await expect(cell(page, 'A2')).toHaveText('from Robin');

  // A row inserted by one while the other types, not entered yet: the typing goes into the
  // cell it was typed in, a row down.
  await goTo(page, 'C2');
  await page.keyboard.type('typed');
  await cell(guest.page, 'A1').click({ button: 'right' });
  await guest.page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: 'Insert 1 row above', exact: true })
    .click();
  await expect(cell(page, 'A3')).toHaveText('from Robin');
  await page.keyboard.press('Enter');
  for (const tab of [page, guest.page]) {
    await expect(cell(tab, 'A2')).toHaveText('Start');
    await expect(cell(tab, 'A3')).toHaveText('from Robin');
    await expect(cell(tab, 'B2')).toHaveText('from the owner');
    await expect(cell(tab, 'C3')).toHaveText('typed');
  }
  await saved(page);
  await saved(guest.page);

  // Kept on the device and the server: it opens again as it is.
  await page.reload();
  await expect(cell(page, 'A3')).toHaveText('from Robin');
  await expect(cell(page, 'C3')).toHaveText('typed');

  // Made to only view, the guest's sheet can no longer be changed, and still follows.
  await page.getByRole('button', { name: 'Share' }).click();
  await share.getByRole('combobox', { name: 'Link permission' }).selectOption('view');
  await page.keyboard.press('Escape');
  await goTo(guest.page, 'D1');
  await guest.page.keyboard.type('not kept\n');
  await goTo(page, 'E1');
  await page.keyboard.type('still live\n');
  await expect(cell(guest.page, 'E1')).toHaveText('still live');
  await expect(cell(guest.page, 'D1')).toHaveText('');
  await expect(cell(page, 'D1')).toHaveText('');
  await guest.context.close();
});

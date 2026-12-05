// Deleting a file of the account's from the workspace, in the app served by the real Worker
// (WORKSPACE-HOME-011): it goes from the server too, and is not listed again under "On your
// account"; offline, it is kept.

import { expect, type Page, test } from '@playwright/test';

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

/** A spreadsheet made signed out, then backed up to a new account on signing in. */
async function backedUp(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Budget\n');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, `owner-${crypto.randomUUID().slice(0, 8)}@example.com`);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
}

async function askToDelete(page: Page) {
  await page.getByRole('button', { name: 'More actions for Untitled workbook' }).click();
  await page
    .getByRole('menu', { name: 'Actions for Untitled workbook' })
    .getByRole('menuitem', { name: 'Delete' })
    .click();
  return page.getByRole('dialog', { name: 'Delete Untitled workbook?' });
}

test('[WORKSPACE-HOME-011] a file of the account is deleted from the server too', async ({
  page,
}) => {
  await backedUp(page);
  const dialog = await askToDelete(page);
  await expect(dialog).toContainText('deleted from your account, and for everyone it is shared');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Untitled workbook' })).toHaveCount(0);

  // Not on the account either: after a reload, nothing comes back.
  const listed = page.waitForResponse((r) => r.url().endsWith('/api/files'));
  await page.reload();
  expect(((await (await listed).json()) as { files: unknown[] }).files).toEqual([]);
  await expect(page.getByText('No workbooks yet')).toBeVisible();
});

test('[WORKSPACE-HOME-011] offline, a file of the account is kept, and the dialog says why', async ({
  page,
  context,
}) => {
  await backedUp(page);
  const dialog = await askToDelete(page);
  await context.setOffline(true);
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    "You're offline. Connect to the internet to delete this file from your account.",
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('link', { name: 'Untitled workbook' })).toBeVisible();

  // Back online, it deletes.
  await context.setOffline(false);
  const again = await askToDelete(page);
  await again.getByRole('button', { name: 'Delete' }).click();
  await expect(again).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('No workbooks yet')).toBeVisible();
});

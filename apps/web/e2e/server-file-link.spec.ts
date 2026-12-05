// `#/sheet/<id>` with a server file's ID, as an agent's `run` links a file: it opens the file
// kept here as it, or, signed in, the account's file brought from the server; signed out, it says
// there is no such file and offers to sign in. Served by the real Worker (as apps/server/e2e is),
// for its API and rooms.

import { type Browser, expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

test.use({ baseURL: `http://localhost:${Number(process.env['PREVIEW_PORT'] ?? 4173) + 1}` });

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

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

test("a server file's ID opens its file here, or from the server once signed in", async ({
  page,
  browser,
}) => {
  const email = `agent-link-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  const local = new URL(page.url()).hash;
  await page.keyboard.type('Budget\n');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  const listed = (await (await page.request.get('/api/files')).json()) as {
    files: { id: string }[];
  };
  const serverId = listed.files[0]?.id ?? '';
  expect(serverId).not.toBe('');
  const link = `/#/sheet/${serverId}`;
  expect(local).not.toBe(`#/sheet/${serverId}`);

  // Here: the file kept as it opens, under its own ID; Back goes to the workspace, not the link.
  await page.goto(link);
  await expect(cell(page, 'A1')).toHaveText('Budget');
  await expect.poll(() => new URL(page.url()).hash).toBe(local);
  await page.goBack();
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();

  // Another browser, signed out: no such file, and signing in opens it from the server.
  const other = await newPage(browser);
  await other.page.goto(link);
  await expect(other.page.getByRole('alert')).toHaveText('There is no such file.');
  await expect(
    other.page.getByText('If this file was shared with you, sign in to open it.'),
  ).toBeVisible();
  await signIn(other.page, email);
  await expect(cell(other.page, 'A1')).toHaveText('Budget');
  await expect.poll(() => new URL(other.page.url()).hash).not.toBe(`#/sheet/${serverId}`);

  // An account it is not shared with: no such file, and no offer to sign in.
  const stranger = await newPage(browser);
  await stranger.page.goto('/');
  await signIn(stranger.page, `stranger-${crypto.randomUUID().slice(0, 8)}@example.com`);
  await stranger.page.goto(link);
  await expect(stranger.page.getByRole('alert')).toHaveText('There is no such file.');
  await expect(stranger.page.getByText('sign in to open it')).toHaveCount(0);

  await other.context.close();
  await stranger.context.close();
});

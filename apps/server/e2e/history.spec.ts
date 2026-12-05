// A file's history through the real Worker (`wrangler dev`): what the app does in a file of the
// server's is listed by GET /api/files/:id/history, an undo marked as one.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';
import type { HistoryPage } from '@usual-office/core/history';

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

test("a server file's history lists what was typed, and an undo of it as one", async ({ page }) => {
  const email = `history-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();

  await goTo(page, 'B2');
  await page.keyboard.type('This is Cell B2\n');
  await expect(cell(page, 'B2')).toHaveText('This is Cell B2');
  await saved(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B2')).toHaveText('');
  await saved(page);

  const files = (await (await page.request.get('/api/files')).json()) as {
    files: { id: string }[];
  };
  const id = files.files[0]?.id ?? '';
  const history = async () =>
    (await (await page.request.get(`/api/files/${id}/history`)).json()) as HistoryPage;
  await expect.poll(async () => (await history()).entries.length).toBe(2);
  const { entries } = await history();
  expect(entries[0]).toMatchObject({
    undo: true,
    author: { name: email },
    items: [
      {
        kind: 'cells',
        sheetName: 'Sheet1',
        range: 'B2',
        cells: [{ address: 'B2', before: { input: 'This is Cell B2' }, after: { input: '' } }],
      },
    ],
  });
  expect(entries[1]).toMatchObject({
    items: [{ kind: 'cells', cells: [{ after: { display: 'This is Cell B2' } }] }],
  });
  expect(entries[1]?.undo).toBeUndefined();
});

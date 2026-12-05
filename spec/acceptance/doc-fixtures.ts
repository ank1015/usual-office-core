import { type Browser, expect, type Page } from '@playwright/test';

import { newSheet } from './workbooks.ts';

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Sheets' });
const tab = (page: Page, name: string) => tabs(page).getByRole('tab', { name, exact: true });
const text = (page: Page) => page.getByRole('textbox', { name: 'Document' });
const paragraphs = (page: Page) => text(page).getByRole('paragraph');
async function addDocument(page: Page) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menu', { name: 'Add' }).getByRole('menuitem', { name: 'Document' }).click();
}

/** A new workbook with a document added and open, the keyboard in its text. */
async function newDocument(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await addDocument(page);
  await expect(text(page)).toBeFocused();
}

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

/** A workbook with a document, on the server, open by its owner and by Robin, a guest. */
async function shared(page: Page, browser: Browser, first: string) {
  await newDocument(page);
  await page.keyboard.type(first);
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, `docs-${crypto.randomUUID().slice(0, 8)}@example.com`);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await page.getByRole('button', { name: 'Share' }).click();
  const share = page.getByRole('dialog', { name: 'Share "Untitled workbook"' });
  await share.getByRole('combobox', { name: 'Link permission' }).selectOption('edit');
  const anyone = share.getByRole('switch', { name: 'Anyone with the link' });
  await anyone.click();
  await expect(anyone).toBeChecked();
  // Copied, the link is shown too.
  await share.getByRole('button', { name: 'Copy link' }).click();
  const url = await share.getByRole('textbox', { name: 'Link' }).inputValue();
  await page.keyboard.press('Escape');
  await expect(share).toBeHidden();
  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(url);
  const open = guest.getByRole('dialog', { name: 'Open a shared file' });
  await open.getByRole('textbox', { name: 'Your name' }).fill('Robin');
  await open.getByRole('button', { name: 'Open' }).click();
  await expect(tab(guest, 'Document1')).toBeVisible();
  for (const each of [page, guest]) {
    await tab(each, 'Document1').click({ position: { x: 8, y: 8 } });
    await expect(paragraphs(each)).toHaveText([first]);
  }
  return { guest, context };
}

export { addDocument, newDocument, paragraphs, shared, tab, tabs, text };

// File, as Word's on the web: where the file is saved, New, Open with the other documents,
// Create a Copy, Export to Word, PDF, Markdown and plain text, Print, Rename, Delete and Info.

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

import { addDocument, newDocument, paragraphs, text } from './doc-fixtures.ts';

async function file(page: Page, ...path: string[]) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  for (const name of path) await page.getByRole('menuitem', { name, exact: true }).click();
}

test('[DOCS-FILE-026] File lists its commands with icons under where the file is saved', async ({
  page,
}) => {
  await newDocument(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'File' });
  await expect(menu).toContainText('Saved to this device');
  await expect(menu.getByRole('menuitem')).toHaveText([
    'New',
    'Open',
    'Create a Copy',
    'Export',
    'Print',
    'Rename',
    'Delete',
    'Info',
    'Options',
  ]);
  for (const item of await menu.getByRole('menuitem').all())
    await expect(item.locator('svg').first()).toBeVisible();
});

test('[DOCS-FILE-026] Open lists the other documents, and Create a Copy opens a copy', async ({
  page,
}) => {
  await newDocument(page);
  await text(page).pressSequentially('First text');
  await page.getByRole('textbox', { name: 'File name' }).fill('First');
  await page.getByRole('textbox', { name: 'File name' }).press('Enter');
  await addDocument(page);
  await file(page, 'Open', 'First');
  await expect(paragraphs(page)).toHaveText('First text');
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('First');

  await file(page, 'Create a Copy', 'Create a copy on this device');
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Copy of First');
  await expect(paragraphs(page)).toHaveText('First text');
});

test('[DOCS-FILE-026] Export downloads Markdown and plain text', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type('# ');
  await text(page).pressSequentially('Plan');
  await page.keyboard.press('Enter');
  await text(page).pressSequentially('Do it');
  for (const [item, ending, body] of [
    ['Download as Markdown (.md)', '.md', /Do it\n$/],
    ['Download as Plain Text (.txt)', '.txt', /Do it\r\n$/],
  ] as const) {
    const download = page.waitForEvent('download');
    await file(page, 'Export', 'This Document', item);
    const saved = await download;
    expect(saved.suggestedFilename()).toBe('Document 1' + ending);
    expect(readFileSync(await saved.path(), 'utf8')).toMatch(body);
  }
});

test('[DOCS-FILE-026] Info says where the file is and when it was made', async ({ page }) => {
  await newDocument(page);
  await file(page, 'Info');
  const info = page.getByRole('menu', { name: 'Info' });
  await expect(info).toContainText('This device');
  await expect(info).toContainText('Created');
  await expect(info.getByRole('menuitem', { name: 'Edit Links to Files' })).toBeVisible();
});

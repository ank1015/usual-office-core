import { expect, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

const body = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await button(page, 'Add').click();
  await item(page, 'Document').click();
  await expect(body(page)).toBeFocused();
});

test('[DOCS-INSERT-006] edit the repeated header on page two and return to the body', async ({
  page,
}) => {
  await page.keyboard.insertText('Body');
  for (let i = 0; i < 40; i++) await page.keyboard.press('Enter');
  await tab(page, 'Insert');
  await button(page, 'Header & Footer').click();
  const header = page.getByRole('textbox', { name: 'Header, page 2' });
  await expect(header).toBeFocused();
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('Memo');
  await expect(header.getByText('Memo')).toHaveCSS('font-weight', '700');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Draft');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(header.getByRole('paragraph')).toHaveText(['Memo', '']);
  await page.keyboard.press('Escape');
  await expect(body(page)).toBeFocused();
  await expect(page.getByRole('group', { name: 'Header, page 1', exact: true })).toContainText(
    'Memo',
  );
  await page.getByRole('group', { name: 'Footer, page 1', exact: true }).dblclick();
  await page.keyboard.type('Private');
  await button(page, 'Close Header and Footer').click();
  await expect(page.getByRole('group', { name: 'Footer, page 2' })).toHaveText('Private');
});

test('[DOCS-INSERT-007] page fields follow pagination and can be removed and restored', async ({
  page,
}) => {
  for (let i = 0; i < 40; i++) await page.keyboard.press('Enter');
  await tab(page, 'Insert');
  await button(page, 'Page Numbers').click();
  await item(page, 'Page X of Y').click();
  const first = page.getByRole('group', { name: 'Footer, page 1', exact: true });
  const second = page.getByRole('group', { name: 'Footer, page 2', exact: true });
  await expect(first).toHaveText('Page 1 of 2');
  await expect(second).toHaveText('Page 2 of 2');
  await expect(second.getByRole('paragraph')).toHaveCSS('text-align', 'center');
  await button(page, 'Page Numbers').click();
  await item(page, 'Remove Page Numbers').click();
  await expect(first).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(second).toHaveText('Page 2 of 2');
});

test('[DOCS-TAB-004] References exposes the contents and note commands', async ({ page }) => {
  await tab(page, 'References');
  for (const name of ['Table of Contents', 'Footnotes'])
    await expect(page.getByRole('group', { name, exact: true })).toBeVisible();
  for (const name of [
    'Insert Table of Contents',
    'Remove Table of Contents',
    'Insert Footnote',
    'Insert Endnote',
    'Show Footnotes',
    'Show Endnotes',
  ])
    await expect(button(page, name)).toBeVisible();
});

test('[DOCS-REF-001] contents entries lead to the heading and follow its edits', async ({
  page,
}) => {
  await page.keyboard.type('Chapter');
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+Home');
  await tab(page, 'References');
  await button(page, 'Insert Table of Contents').click();
  await expect(page.getByRole('heading', { name: 'Contents' })).toBeVisible();
  await page.getByRole('link', { name: 'Chapter 1' }).click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.type('First ');
  await expect(page.getByRole('link', { name: 'First Chapter 1' })).toBeVisible();
  await button(page, 'Remove Table of Contents').click();
  await expect(page.getByRole('heading', { name: 'Contents' })).toHaveCount(0);
});

test('[DOCS-REF-002] note shortcuts, numbering, and navigation in both directions', async ({
  page,
}) => {
  await page.keyboard.type('Text');
  await page.keyboard.press('ControlOrMeta+Alt+f');
  const foot = page.getByRole('textbox', { name: 'Footnote 1', exact: true });
  await expect(foot).toBeFocused();
  await page.keyboard.type('Source');
  await button(page, 'Footnote 1 reference').dblclick();
  await expect(body(page)).toBeFocused();
  await body(page).getByLabel('Footnote 1').dblclick();
  await expect(foot).toBeFocused();
  await button(page, 'Footnote 1 reference').dblclick();
  await page.keyboard.press('End');
  await page.keyboard.press('ControlOrMeta+Alt+d');
  await page.keyboard.type('Appendix');
  const end = page.getByRole('textbox', { name: 'Endnote i', exact: true });
  await expect(end).toContainText('Appendix');
  await tab(page, 'References');
  await button(page, 'Show Footnotes').click();
  await expect(foot).toBeFocused();
  await button(page, 'Show Endnotes').click();
  await expect(end).toBeFocused();
});

test('[DOCS-REF-002] a long footnote continues on a new page and repaginates when shortened', async ({
  page,
}) => {
  await page.keyboard.type('Reference');
  await page.keyboard.press('ControlOrMeta+Alt+f');
  const foot = page.getByRole('textbox', { name: 'Footnote 1', exact: true });
  await expect(foot).toBeFocused();
  await page.keyboard.insertText('A long footnote with several lines of text. '.repeat(160));
  const status = page.getByRole('group', { name: 'Document status' });
  await expect(status).toContainText('Page 2 of 2');
  await expect(foot.getByRole('paragraph')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('Short note');
  await expect(status).toContainText('Page 1 of 1');
  await expect(body(page)).toContainText('Reference');
  const reference = await body(page).boundingBox();
  const note = await foot.boundingBox();
  if (!note || !reference) throw new Error('Expected a visible note and reference');
  expect(note.y).toBeGreaterThan(reference.y + reference.height);
});

test('[DOCS-REF-001] contents and printed page numbers follow a heading across pages', async ({
  page,
}) => {
  await page.keyboard.type('Introduction');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Methods');
  await page.keyboard.press('ControlOrMeta+Alt+2');
  await page.keyboard.press('Control+Home');
  await tab(page, 'References');
  await button(page, 'Insert Table of Contents').click();
  await expect(page.getByRole('link', { name: 'Methods 1' })).toBeVisible();
  for (let i = 0; i < 36; i++) await page.keyboard.press('Enter');
  const entry = page.getByRole('link', { name: 'Methods 2' });
  await expect(entry).toBeVisible();
  await entry.click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByRole('group', { name: 'Document status' })).toContainText('Page 2 of 2');
  await tab(page, 'Insert');
  await button(page, 'Page Numbers').click();
  await item(page, 'Top of Page').click();
  await item(page, 'Right').click();
  const header = page.getByRole('group', { name: 'Header, page 2', exact: true });
  await expect(header.getByRole('paragraph')).toHaveCSS('text-align', 'right');
  await page.emulateMedia({ media: 'print' });
  const printed = page.getByRole('region', { name: 'Printable document' });
  await expect(printed.getByRole('link', { name: 'Methods 2' })).toBeVisible();
  await expect(printed.getByRole('group', { name: 'Header, page 2' })).toHaveText('2');
});

test('[DOCS-REF-002] deleting and undoing a reference renumbers the notes and restores their text', async ({
  page,
}) => {
  await page.keyboard.type('One and two');
  await tab(page, 'References');
  await button(page, 'Insert Footnote').click();
  await page.keyboard.type('Second source');
  await button(page, 'Footnote 1 reference').dblclick();
  await page.keyboard.press('Control+Home');
  await button(page, 'Insert Footnote').click();
  await page.keyboard.type('First source');
  const first = page.getByRole('textbox', { name: 'Footnote 1', exact: true });
  const second = page.getByRole('textbox', { name: 'Footnote 2', exact: true });
  await expect(second).toHaveText('Second source');
  await button(page, 'Footnote 1 reference').dblclick();
  await page.keyboard.press('Delete');
  await expect(first).toHaveText('Second source');
  await expect(second).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(first).toHaveText('First source');
  await expect(second).toHaveText('Second source');
});

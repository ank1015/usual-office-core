import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-INSERT-011] Table of Contents, New Bookmark and All Bookmarks', async ({ page }) => {
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.keyboard.type('Introduction');
  await page.keyboard.press('Shift+Home');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button('Bookmarks').click();
  await page.getByRole('menuitem', { name: 'New Bookmark' }).click();
  await page.getByLabel('Bookmark name').fill('Start');
  await button('Add').click();
  await body.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await button('Bookmarks').click();
  await page.getByRole('menuitem', { name: 'All Bookmarks' }).click();
  const navigation = page.getByRole('complementary', { name: 'Navigation' });
  await expect(navigation.getByRole('tab', { name: 'Headings' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await navigation.getByRole('button', { name: 'Start', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toBe('Introduction');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await button('Table of Contents').click();
  await expect(body.getByLabel('Table of Contents', { exact: true })).toHaveCount(1);
});

test('[DOCS-TAB-002] Editing, Comments, then the chevron that collapses and expands the ribbon', async ({
  page,
}) => {
  await newDocument(page);
  const row = page.getByRole('tablist', { name: 'Document commands' }).locator('..');
  const names = await row
    .locator('button:not([role="tab"])')
    .evaluateAll((buttons) =>
      buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim()),
    );
  expect(names.slice(-3)).toEqual([
    expect.stringContaining('Editing'),
    expect.stringContaining('Comments'),
    'Collapse the ribbon',
  ]);
  const toolbar = page.getByRole('tabpanel', { name: 'Home' }).getByRole('toolbar');
  await page.getByRole('button', { name: 'Collapse the ribbon' }).click();
  await expect(toolbar).toBeHidden();
  await page.getByRole('button', { name: 'Expand the ribbon' }).click();
  await expect(toolbar).toBeVisible();
  await page.getByRole('button', { name: 'Collapse the ribbon' }).click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Insert' }).getByRole('toolbar')).toBeVisible();
});

test('[DOCS-TAB-008] Focus shows the document alone, still editable, until Exit Focus', async ({
  page,
}) => {
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  await page.keyboard.type('Draft');
  await page
    .getByRole('group', { name: 'Document status' })
    .getByRole('button', { name: 'Focus' })
    .click();
  await expect(page.getByRole('banner')).toBeHidden();
  await expect(page.getByRole('tablist', { name: 'Document commands' })).toBeHidden();
  await expect(page.getByRole('group', { name: 'Document status' })).toBeHidden();
  await body.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' text');
  await expect(body.getByRole('paragraph').first()).toHaveText('Draft text');
  await page.getByRole('button', { name: 'Exit Focus' }).click();
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Document status' })).toBeVisible();
  await expect(body).toBeFocused();
});

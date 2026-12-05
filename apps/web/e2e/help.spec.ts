import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-HELP-001] Keyboard Shortcuts: groups, key caps and search across them', async ({
  page,
}) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: 'Keyboard Shortcuts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  const groups = dialog.getByRole('tablist', { name: 'Shortcut groups' });
  await expect(groups.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  await groups.getByRole('tab', { name: 'Characters' }).click();
  const list = dialog.getByRole('tabpanel');
  const bold = list.locator('div').filter({ has: page.getByText('Bold', { exact: true }) });
  await expect(bold.locator('kbd')).toHaveText([/^(⌘|Ctrl)$/, 'B']);
  await dialog.getByLabel('Search shortcuts').fill('page break');
  await expect(list).toHaveAccessibleName('Search results');
  await expect(list.getByText('Page Break', { exact: true })).toBeVisible();
  await expect(groups.getByRole('tab', { selected: true })).toHaveCount(0);
  await dialog.getByLabel('Search shortcuts').fill('zzz');
  await expect(list).toHaveText('No matching shortcuts');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
});

test("[DOCS-HELP-002] What's New opens as a pane, newest first", async ({ page }) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: "What's New", exact: true }).click();
  const pane = page.getByRole('complementary', { name: "What's New" });
  await expect(pane.getByRole('article').first()).toContainText('Help, Focus');
  await pane.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toHaveCount(0);
});

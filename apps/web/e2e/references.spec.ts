import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-REF-003] bookmark selection, internal link, copy and reopen', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(body).toBeFocused();
  await page.keyboard.type('Named text');
  await page.keyboard.press('Shift+Home');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button('Bookmark').click();
  await page.getByLabel('Bookmark name').fill('Source');
  await button('Add').click();
  await body.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await button('Link').click();
  await page.getByLabel('Link to', { exact: true }).selectOption('internal');
  await page.getByLabel('Headings and bookmarks').selectOption({ label: 'Source' });
  await page.getByRole('dialog').getByRole('button', { name: 'Insert', exact: true }).click();
  const link = body.getByRole('link', { name: 'Source' });
  await link.hover();
  await button('Copy link').click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain('?at=');
  await expect(page.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
  await page.goto(url);
  await page.reload();
  await expect(body).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.getSelection()?.focusNode?.parentElement?.closest('p')?.textContent,
      ),
    )
    .toBe('Named text');
});

import { expect, test } from '@playwright/test';

import { paragraphs } from '../../../spec/acceptance/doc-fixtures.ts';

test('the app works with no network once it has been opened', async ({ page, context }) => {
  await page.goto('/');
  // The service worker has taken charge of the page once it controls it.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 10_000,
  });

  await context.setOffline(true);
  await page.reload();
  expect(
    await page.evaluate(async () => {
      const fonts = await document.fonts.load('14px Inter', 'Usual Office');
      return fonts.some((font) => font.status === 'loaded');
    }),
  ).toBe(true);
  await page.getByRole('button', { name: 'New document' }).click();
  await expect(page.getByRole('textbox', { name: 'Document' })).toBeFocused();
  await page.keyboard.type('offline');
  await expect(page.getByRole('status').first()).toHaveText('Saved to this device');

  await page.reload();
  await expect(paragraphs(page)).toHaveText('offline');
});

test('the parts loaded on first use open with no network', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 10_000,
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'New document' }).click();
  await expect(page.getByRole('textbox', { name: 'Document' })).toBeFocused();

  await page.keyboard.insertText('A mispelled word');
  const marks = () => page.evaluate(() => CSS.highlights.get('doc-spelling')?.size ?? 0);
  await expect.poll(marks).toBe(1);
  await page.keyboard.press('F7');
  await page
    .getByRole('menu', { name: 'Text options' })
    .getByRole('menuitem', { name: 'misspelled', exact: true })
    .click();
  await expect(paragraphs(page)).toHaveText('A misspelled word');

  await page.getByRole('button', { name: 'Styles list', exact: true }).click();
  await page.getByRole('menuitem', { name: 'See More Styles', exact: true }).click();
  const styles = page.getByRole('complementary', { name: 'Styles', exact: true });
  await expect(styles.getByRole('button', { name: 'Title', exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Review' }).click();
  await page.getByRole('button', { name: 'Check Accessibility' }).click();
  const accessibility = page.getByRole('complementary', { name: 'Accessibility' });
  await expect(accessibility.getByRole('heading', { name: 'Inspection results' })).toBeVisible();

  await page.getByRole('tab', { name: 'Insert' }).click();
  const insert = page.getByRole('tabpanel', { name: 'Insert' });
  await insert.getByRole('button', { name: 'Equation', exact: true }).click();
  const equation = page.getByRole('complementary', { name: 'Equation Tools' });
  await expect(equation.getByRole('textbox', { name: 'Equation', exact: true })).toBeVisible();
  await equation.getByRole('button', { name: 'Close' }).click();
  await expect(equation).toHaveCount(0);

  await insert.getByRole('button', { name: 'Symbol', exact: true }).click();
  await page.getByRole('menuitem', { name: 'More Symbols' }).click();
  const symbol = page.getByRole('dialog', { name: 'Symbol', exact: true });
  await expect(symbol.getByRole('combobox', { name: 'Font', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(symbol).toHaveCount(0);

  await insert.getByRole('button', { name: 'Emoji', exact: true }).click();
  await page.getByRole('menuitem', { name: 'More Emojis' }).click();
  const emoji = page.getByRole('dialog', { name: 'More Emojis' });
  await expect(emoji.getByRole('searchbox', { name: 'Search emoji' })).toBeVisible();
});

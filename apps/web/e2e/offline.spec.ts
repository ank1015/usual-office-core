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

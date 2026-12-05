import { expect, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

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
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('offline\n');
  await expect(page.getByRole('status')).toHaveText('All changes saved');

  await page.reload();
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('offline');
});

test("the server's own pages are asked of the server, not answered with the app", async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 10_000,
  });

  // The app's page is the service worker's to answer…
  expect((await page.goto('/'))?.fromServiceWorker()).toBe(true);
  // …the pages agents sign in with, and the API, never.
  for (const path of ['/authorize?response_type=code', '/oauth/consent', '/mcp', '/api/me']) {
    expect((await page.goto(path))?.fromServiceWorker(), path).toBe(false);
  }
});

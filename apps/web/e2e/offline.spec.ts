import { expect, test } from '@playwright/test';

import { paragraphs } from '../../../spec/acceptance/doc-fixtures.ts';

test('the app works with no network once it has been opened', async ({ page, context }) => {
  await page.goto('/');
  // The service worker has taken charge of the page once it controls it.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 10_000,
  });

  // Content engines (docs WASM) are cached on-demand (`CacheFirst` in `usual-office-on-demand`)
  // on first open so Home stays light. Open one workbook while online, then work offline.
  await page.getByRole('button', { name: 'New workbook' }).click();
  await expect(page.getByRole('textbox', { name: 'Document' })).toBeFocused({ timeout: 15_000 });
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const cache = await caches.open('usual-office-on-demand');
        return (await cache.keys()).some((r) => r.url.includes('usual_wasm_docs_bg'));
      }),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Back to the workspace' }).click();
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  expect(
    await page.evaluate(async () => {
      const fonts = await document.fonts.load('14px Inter', 'Usual Office');
      return fonts.some((font) => font.status === 'loaded');
    }),
  ).toBe(true);
  await page.getByRole('button', { name: 'New workbook' }).click();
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
  // Warm on-demand `docs` WASM and spelling dictionary into the `usual-office-on-demand` cache;
  // Styles, Accessibility, Equation, Symbol and Emoji stay unopened until offline.
  await page.getByRole('button', { name: 'New workbook' }).click();
  await expect(page.getByRole('textbox', { name: 'Document' })).toBeFocused({ timeout: 15_000 });
  await page.keyboard.insertText('warmup');
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const cache = await caches.open('usual-office-on-demand');
        const urls = (await cache.keys()).map((r) => r.url);
        return (
          urls.some((u) => u.includes('usual_wasm_docs_bg')) &&
          urls.some((u) => u.includes('spelling-'))
        );
      }),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Back to the workspace' }).click();
  await expect(page.getByRole('button', { name: 'New workbook' })).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'New workbook' }).click();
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

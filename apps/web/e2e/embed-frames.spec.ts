// `UsualOffice.frame` with the page's own backend (`storage: { remote }`, contracts/embed.md):
// the page keeps a `memoryBackend()`, and two editors in frames of another origin open one
// workbook in it, each through a port to the page. What one types the other follows, and the
// page's backend has both people's changes (packages/embed/src/harness/frames.ts, whose
// `framed` the test reads).
import { expect, test } from '@playwright/test';

test("two framed editors edit one workbook in the page's backend", async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The embed's files, from the embed's example site (playwright.config.ts): another origin.
  const site = new URL(baseURL ?? '');
  site.port = String(Number(site.port) + 100);
  await page.goto(`/harness/embed-frames.html?assets=${site.origin}/vendor/usual-office/`);
  await expect(page.locator('#status')).toHaveText('Ready');

  const first = page.frameLocator('#first iframe').getByRole('textbox', { name: 'Document' });
  const second = page.frameLocator('#second iframe').getByRole('textbox', { name: 'Document' });
  await first.click();
  await page.keyboard.insertText('From Ana');
  await expect(second.getByRole('paragraph')).toHaveText(['From Ana']);

  await second.getByRole('paragraph').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText(' and Ben');
  await expect(first.getByRole('paragraph')).toHaveText(['From Ana and Ben']);

  // The page's backend has both people's changes, which came to it over the ports.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await using log = globalThis.framed.remote.open(globalThis.framed.book);
        const accepted = (await log.changesAfter(0)) ?? [];
        return [...new Set(accepted.map(({ change }) => change.author.id))].toSorted();
      }),
    )
    .toEqual(['ana', 'ben']);
  expect(errors).toEqual([]);
});

// The editor's API for hosts (docs/vision.md, layer 4): `NewFileMenu` makes each kind of blank
// workbook, `SlideShow` plays a slides tab and says when it ends, a `theme` sets the editor's
// tokens, `useEditor()` gives a component the editor it is shown in, and `fontFiles` offers fonts
// the host serves itself.
import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

/** The workbook and tab the app shows. */
async function shown(page: Page): Promise<{ book: string; tab: string }> {
  let found: { book: string; tab: string } | undefined;
  await expect
    .poll(() => {
      const match = /#\/book\/([^/?]+)\/([^/?]+)/.exec(page.url());
      found = match?.[1] && match[2] ? { book: match[1], tab: match[2] } : undefined;
      return found !== undefined;
    })
    .toBe(true);
  if (!found) throw new Error(`No tab in ${page.url()}`);
  return { book: decodeURIComponent(found.book), tab: decodeURIComponent(found.tab) };
}

/** Makes a blank workbook of `kind` from Home's New workbook menu. */
async function newWorkbook(page: Page, kind: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Other kinds of workbook', exact: true }).click();
  await page.getByRole('menuitem', { name: kind, exact: true }).click();
  return shown(page);
}

test('New workbook makes a blank spreadsheet, presentation or canvas', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await newWorkbook(page, 'Spreadsheet');
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Sheet1' })).toBeVisible();

  await newWorkbook(page, 'Presentation');
  await expect(page.getByRole('img', { name: 'Slide', exact: true })).toBeVisible();

  await newWorkbook(page, 'Canvas');
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();

  // Each is listed at Home, with the document the button makes.
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Untitled workbook|Presentation 1/ })).toHaveCount(4);
});

test('a SlideShow plays a slides tab and tells its host when it ends', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { book, tab } = await newWorkbook(page, 'Presentation');
  await expect(page.getByRole('img', { name: 'Slide', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Saved to this device');

  await page.goto(`/harness/viewers.html?book=${book}&show=${tab}`);
  const show = page.getByRole('application', { name: 'Slide Show' });
  await expect(show).toBeVisible();
  await expect(show.getByRole('toolbar', { name: 'Slide Show' })).toContainText('1 of 1');
  // No ribbon, tab bar or status bar: only the show.
  await expect(page.getByRole('tablist')).toHaveCount(0);

  // Past the last slide, its end page; past that, the show ends.
  await show.focus();
  await page.keyboard.press('ArrowRight');
  await expect(show).toContainText('End of slide show');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('status')).toHaveText('Show ended');
});

test("a theme sets the editor's tokens, and useEditor() gives a panel its editor", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  const { book, tab } = await shown(page);
  await expect(page.getByRole('status')).toHaveText('Saved to this device');

  await page.goto(`/harness/viewers.html?book=${book}&tab=${tab}&editor&accent=%23aa00aa`);
  const editor = page.getByRole('region', { name: 'Editor' });
  await expect(editor.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  // A document's own accent is Word blue; the theme's is used in its place.
  const accent = await editor
    .locator('.uo-editor')
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--uo-accent').trim());
  expect(accent).toBe('#aa00aa');
  const tabAccent = await editor
    .getByRole('tab', { name: 'Home', exact: true })
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--uo-accent').trim());
  expect(tabAccent).toBe('#aa00aa');

  await editor.getByRole('tab', { name: 'Probe', exact: true }).click();
  await editor.getByRole('button', { name: 'Probe', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Probe' })).toBeVisible();
  await expect(page.getByLabel('Probe tab')).toHaveText(tab);
});

test("fontFiles offers the host's own families, loaded from its files when used", async ({
  page,
}) => {
  const bytes = readFileSync(
    new URL('../../../packages/editor/assets/fonts/inter.woff2', import.meta.url),
  );
  const asked: string[] = [];
  await page.route('**/test-fonts/acme.woff2', (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'font/woff2', body: bytes });
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  const { book, tab } = await shown(page);
  await page.goto(`/harness/viewers.html?book=${book}&tab=${tab}&editor&fonts`);
  const editor = page.getByRole('region', { name: 'Editor' });
  const text = editor.getByRole('textbox', { name: 'Document', exact: true });
  await text.click();
  await page.keyboard.insertText('House style');
  await page.keyboard.press('ControlOrMeta+a');
  expect(asked).toEqual([]);

  await editor.getByRole('combobox', { name: 'Font', exact: true }).fill('acme');
  const house = page.getByRole('group', { name: 'House Fonts', exact: true });
  await expect(house).toBeVisible();
  await house.getByRole('menuitemradio', { name: 'Acme Sans', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some((f) => f.family === 'Acme Sans' && f.status === 'loaded'),
      ),
    )
    .toBe(true);
  expect(asked.length).toBeGreaterThan(0);

  // Nothing comes from another site, so there is no download to turn off.
  await editor.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Your name', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitemcheckbox', { name: /^Download / })).toHaveCount(0);
});

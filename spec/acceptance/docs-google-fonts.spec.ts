import { readFile } from 'node:fs/promises';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  docFromDocx,
  Document as LocalDocument,
  loadCoreNode,
} from '../../packages/core/src/node.ts';
import { newDocument, openFixture, paragraphs, text } from './doc-fixtures.ts';

const family = 'Space Mono';
const file = 'https://fonts.gstatic.com/test/fixture.woff2';
const fontBytes = await readFile(
  new URL('../../apps/web/public/fonts/selawkb.woff2', import.meta.url),
);

async function stubFonts(context: BrowserContext) {
  const requests: string[] = [];
  const download = Promise.withResolvers<void>();
  await context.route('https://fonts.googleapis.com/**', async (route) => {
    expect(route.request().url()).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?/);
    const url = new URL(route.request().url());
    requests.push(url.searchParams.get('family') ?? '');
    await route.fulfill({
      contentType: 'text/css',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: `@font-face {
        font-family: '${family}';
        font-style: normal;
        font-weight: 400;
        src: url(${file}) format('woff2');
        unicode-range: U+0000-00FF;
      }`,
    });
  });
  await context.route('https://fonts.gstatic.com/**', async (route) => {
    requests.push(route.request().url());
    await download.promise;
    await route.fulfill({
      contentType: 'font/woff2',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: fontBytes,
    });
  });
  return { requests, finish: download.resolve };
}

const fontMenu = (page: Page) => page.getByRole('menu', { name: 'Font', exact: true });
const fontBox = (page: Page) => page.getByRole('combobox', { name: 'Font', exact: true });
const option = (page: Page, name = family) =>
  fontMenu(page).getByRole('menuitemradio', { name, exact: true });
const registered = (page: Page) =>
  page.evaluate(
    (name) => [...document.fonts].some((face) => face.family === name && face.status === 'loaded'),
    family,
  );

test('[DOCS-FONT-008] catalogue browsing stays local, downloads on use, and reopens offline', async ({
  page,
  context,
}) => {
  const { requests, finish } = await stubFonts(context);
  await newDocument(page);
  await expect(fontBox(page)).toHaveValue(/Calibri/);
  await page.keyboard.insertText('Font sample');
  await text(page).press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Font list', exact: true }).click();
  await expect(fontMenu(page).getByText('Google Fonts', { exact: true })).toBeAttached();
  const monospace = fontMenu(page).getByRole('button', { name: 'Monospace', exact: true });
  await expect(monospace).toBeAttached();
  expect(await fontMenu(page).getByRole('menuitemradio').count()).toBeLessThan(100);
  await monospace.click();
  await expect(option(page, 'Roboto Mono')).toBeVisible();
  await expect(option(page, 'Poppins')).toHaveCount(0);
  await option(page, 'Roboto Mono').press('End');
  await expect(option(page, 'Libertinus Mono')).toBeFocused();
  await expect(option(page, 'Libertinus Mono')).toBeInViewport();
  await page.keyboard.type('space');
  await expect(option(page)).toBeFocused();
  await expect(option(page)).toBeInViewport();
  await page.keyboard.press('Escape');
  await fontBox(page).fill('space mono');
  await expect(option(page)).not.toHaveCSS('font-family', /Space Mono/);
  expect(requests).toEqual([]);
  await option(page).click();
  await expect(fontBox(page)).toHaveValue(family);
  await expect(paragraphs(page).getByText('Font sample')).toHaveCSS('font-family', /Space Mono/);
  await expect.poll(() => requests).toEqual(['Space Mono:ital,wght@0,400;0,700;1,400;1,700', file]);

  await page.getByRole('button', { name: 'Font list', exact: true }).click();
  await expect(fontMenu(page).getByText('Downloading…', { exact: true }).first()).toBeVisible();
  finish();
  await expect.poll(() => registered(page)).toBe(true);
  await expect(option(page).first()).toHaveCSS('font-family', /Space Mono/);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Saved to this device', { exact: true })).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.reload();
  await expect.poll(() => registered(page)).toBe(true);
  expect(requests).toHaveLength(2);
  await context.setOffline(true);
  await page.reload();
  await expect(paragraphs(page)).toHaveText('Font sample');
  await expect.poll(() => registered(page)).toBe(true);
  expect(requests).toHaveLength(2);
});

test('[DOCS-FONT-008] an unopened native document loads its font and repaginates', async ({
  page,
  context,
}) => {
  const { requests, finish } = await stubFonts(context);
  await newDocument(page);
  const { width, fallbackFits } = await page.evaluate(async (bytes) => {
    const fixture = await new FontFace('Fixture Metrics', new Uint8Array(bytes)).load();
    document.fonts.add(fixture);
    const measure = document.createElement('canvas').getContext('2d');
    if (!measure) throw new Error('Canvas text measurement is unavailable');
    measure.font = '11pt sans-serif';
    const fallback = measure.measureText('mmmmmm mmmmmm').width;
    measure.font = '11pt "Fixture Metrics"';
    const loaded = measure.measureText('mmmmmm mmmmmm').width;
    // A text area between the two widths fits two words per line in only one face.
    return { width: 72 + ((fallback + loaded) / 2) * 0.75, fallbackFits: fallback < loaded };
  }, Array.from(fontBytes));
  await openFixture(
    page,
    'Font pagination',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width, height: 144, margins: { top: 36, bottom: 36, left: 36, right: 36 } },
        blocks: [
          {
            kind: 'paragraph',
            id: 'sample',
            style: 'No Spacing',
            runs: [{ text: 'mmmmmm '.repeat(6).trimEnd(), font: family }],
          },
        ],
      },
    }),
  );
  await expect.poll(() => requests).toHaveLength(2);
  const status = page.getByRole('group', { name: 'Document status' });
  await expect(
    status.getByText(`Page 1 of ${fallbackFits ? 1 : 2}`, { exact: true }),
  ).toBeVisible();
  finish();
  await expect.poll(() => registered(page)).toBe(true);
  await expect(
    status.getByText(`Page 1 of ${fallbackFits ? 2 : 1}`, { exact: true }),
  ).toBeVisible();
});

test('[DOCS-FONT-008] loading a face used by the document remeasures its lines', async ({
  page,
}) => {
  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route('**/delayed-metrics.woff2', async (route) => {
    requested.resolve();
    await release.promise;
    await route.fulfill({ contentType: 'font/woff2', body: fontBytes });
  });
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`@font-face {
      font-family: 'Delayed Metrics';
      src: url('/delayed-metrics.woff2');
      font-display: swap;
      size-adjust: 200%;
    }`);
    document.adoptedStyleSheets.push(sheet);
  });
  await openFixture(
    page,
    'Delayed face',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 192, height: 144, margins: { top: 36, bottom: 36, left: 36, right: 36 } },
        blocks: [
          {
            kind: 'paragraph',
            id: 'sample',
            style: 'No Spacing',
            runs: [{ text: 'mmmmmm '.repeat(8).trimEnd(), font: 'Delayed Metrics' }],
          },
        ],
      },
    }),
  );
  await requested.promise;
  const pages = page.locator('.doc-page');
  await expect(pages).toHaveCount(1);
  release.resolve();
  await expect.poll(() => pages.count()).toBeGreaterThan(1);
});

test('[DOCS-FONT-008] failed downloads keep the font name and File Options controls retry', async ({
  page,
  context,
}) => {
  const { requests, finish } = await stubFonts(context);
  finish();
  await newDocument(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.keyboard.insertText('Kept offline');
  await text(page).press('ControlOrMeta+a');
  await fontBox(page).fill('space mono');
  await option(page).click();
  await expect(fontBox(page)).toHaveValue(family);
  await expect(paragraphs(page).getByText('Kept offline')).toHaveCSS('font-family', /Space Mono/);
  expect(await registered(page)).toBe(false);
  await page.getByRole('button', { name: 'Font list', exact: true }).click();
  await expect(fontMenu(page).getByText('Download failed', { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');

  const downloads = async () => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
    return page.getByRole('menuitemcheckbox', { name: 'Download Google Fonts when used' });
  };
  const setting = await downloads();
  await expect(setting).toBeChecked();
  await setting.click();
  await context.setOffline(false);
  await page.reload();
  await expect(paragraphs(page)).toHaveText('Kept offline');
  await expect(await downloads()).not.toBeChecked();
  expect(requests).toEqual([]);
  await setting.click();
  await expect.poll(() => registered(page)).toBe(true);
  expect(requests).toHaveLength(2);
});

test('[DOCS-FONT-008] Word import loads a catalogue family and export retains its name', async ({
  page,
  context,
}) => {
  const { requests, finish } = await stubFonts(context);
  finish();
  loadCoreNode();
  using model = LocalDocument.fromDoc({
    page: { width: 612, height: 792, margins: { top: 72, bottom: 72, left: 72, right: 72 } },
    blocks: [
      {
        kind: 'paragraph',
        id: 'p1',
        style: 'Normal',
        runs: [{ text: 'Google font', font: family }],
      },
    ],
  });
  await page.goto('/');
  await page.getByLabel('Import Word document').setInputFiles({
    name: 'Google font.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from(model.docx('Google font')),
  });
  await expect(paragraphs(page).getByText('Google font')).toHaveCSS('font-family', /Space Mono/);
  await expect.poll(() => registered(page)).toBe(true);
  expect(requests).toHaveLength(2);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Document', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download as Word Document (.docx)' }).click();
  const path = await (await downloading).path();
  const exported = docFromDocx(await readFile(path));
  expect(exported.doc.blocks[0]).toMatchObject({
    runs: [{ text: 'Google font', font: family }],
  });
});

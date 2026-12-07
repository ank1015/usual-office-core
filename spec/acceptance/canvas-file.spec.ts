// A canvas tab in a workbook file (spec/canvas/import-export.md CANVAS-IO-011), in the app: the
// workbook downloaded as a .uoffice file and opened again.
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 806 } });

/** A 2 × 2 red PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8AARAwM/xkYAAA6AgX/8Yb+hQAAAABJRU5ErkJggg==',
  'base64',
);
const HTML = '<!DOCTYPE html><html><body style="margin:0"><h1>Pricing</h1></body></html>';

const frameRows = (page: Page) => page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem');

test('CANVAS-IO-011: a downloaded workbook opens with its canvas pages, frames, versions and pictures', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Import/ }).click();
  await (
    await chooser
  ).setFiles([
    { name: 'logo.png', mimeType: 'image/png', buffer: PNG },
    { name: 'Pricing.html', mimeType: 'text/html', buffer: Buffer.from(HTML) },
  ]);
  await expect(frameRows(page)).toHaveCount(2);

  // A version of the Pricing frame.
  await frameRows(page).filter({ hasText: 'Pricing' }).click();
  const search = page.getByRole('combobox', { name: /Search/ });
  await search.fill('Version History');
  await search.press('Enter');
  const versions = page.getByRole('dialog', { name: 'Version History' });
  await versions.getByRole('button', { name: 'Save Version…' }).click();
  await versions.getByRole('textbox').fill('First');
  await versions.getByRole('textbox').press('Enter');
  await expect(versions.getByRole('option', { name: /First/ })).toBeVisible();
  await versions.getByRole('button', { name: 'Close' }).first().click();

  await page.getByRole('button', { name: 'Add Page' }).click();
  await expect(page.getByRole('listbox', { name: 'Pages' }).getByRole('option')).toHaveCount(2);

  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Create a Copy' }).click();
  await page.getByRole('menuitem', { name: 'Download a copy' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.uoffice$/);
  const saved = readFileSync(await download.path());
  const file = JSON.parse(saved.toString('utf8')) as { tabs: { kind: string; name: string }[] };
  expect(file.tabs.map((t) => [t.kind, t.name])).toEqual([
    ['document', 'Document 1'],
    ['canvas', 'Canvas 1'],
  ]);

  await page.goto('/');
  await page
    .getByLabel('Import Word document or Excel workbook')
    .setInputFiles({ name: 'Copy.uoffice', mimeType: 'application/json', buffer: saved });
  await page.getByRole('tab', { name: /Canvas 1/ }).click();
  await expect(page.getByRole('listbox', { name: 'Pages' }).getByRole('option')).toHaveCount(2);
  await page.getByRole('listbox', { name: 'Pages' }).getByRole('option').first().click();
  await expect(frameRows(page)).toHaveCount(2);
  await expect(frameRows(page).filter({ hasText: 'logo' })).toHaveCount(1);
  // The picture is there: the frame shows it at its size.
  const picture = page.frameLocator('iframe[title="logo"]').locator('img');
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBe(2);
  await frameRows(page).filter({ hasText: 'Pricing' }).click();
  await search.fill('Version History');
  await search.press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Version History' }).getByRole('option', { name: /First/ }),
  ).toBeVisible();
});

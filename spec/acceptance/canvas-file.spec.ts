// A canvas tab in a workbook file (spec/canvas/import-export.md CANVAS-IO-011), in the app: the
// workbook downloaded as a .uoffice file and opened again.
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { newDocument, paragraphs } from './doc-fixtures.ts';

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

/** The pages of a PDF, as [width, height] in pt. */
function pdfPages(pdf: Buffer): number[][] {
  const text = pdf.toString('latin1');
  return Array.from(text.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g), (m) => [
    Math.round(Number(m[1])),
    Math.round(Number(m[2])),
  ]);
}

/** A workbook of "Document 1", two pages, and "Canvas 1" with frames of these sizes. */
async function documentAndCanvas(page: Page, sizes: readonly { w: number; h: number }[]) {
  await newDocument(page);
  await page.keyboard.insertText('One');
  await page.keyboard.press('Control+Enter');
  await page.keyboard.insertText('Two');
  await expect(paragraphs(page)).toHaveText(['One', 'Two']);
  await expect(page.getByRole('group', { name: 'Footer, page 2' })).toBeAttached();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  let x = box.x + 120;
  for (const { w, h } of sizes) {
    await page.getByRole('button', { name: 'Frame', exact: true }).click();
    await page.mouse.move(x, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(x + w, box.y + 120 + h, { steps: 4 });
    await page.mouse.up();
    x += w + 40;
  }
  await expect(frameRows(page)).toHaveCount(sizes.length);
  await page.getByRole('tab', { name: 'Document 1' }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page
    .getByRole('menu', { name: 'File', exact: true })
    .getByRole('menuitem', { name: 'Export', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Choose Tabs…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('checkbox', { name: 'Canvas 1' }).check();
  return dialog;
}

test('CANVAS-IO-010: ticking a document and a canvas offers PDF and Usual Office Workbook only', async ({
  page,
}) => {
  const dialog = await documentAndCanvas(page, [{ w: 200, h: 120 }]);
  await dialog.getByRole('combobox', { name: 'Save as' }).click();
  await expect(page.getByRole('option')).toHaveText([
    'PDF (.pdf)',
    'Usual Office Workbook (.uoffice)',
  ]);
});

test('CANVAS-IO-010: the PDF of a 2-page document and a canvas of 3 frames has 5 pages, in tab order', async ({
  page,
}) => {
  const sizes = [
    { w: 240, h: 160 },
    { w: 160, h: 120 },
    { w: 120, h: 80 },
  ];
  const dialog = await documentAndCanvas(page, sizes);
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await page.emulateMedia({ media: 'print' });
  const printed = page.getByRole('document', { name: 'Printed pages' });
  await expect(printed.locator('.canvas-print-page')).toHaveCount(3);
  const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }));
  expect(pages).toHaveLength(5);
  expect(pages.slice(2)).toEqual(
    sizes.map(({ w, h }) => [Math.round(w * 0.75), Math.round(h * 0.75)]),
  );
});

test("CANVAS-IO-006: a canvas tab's print preview prints in the canvas accent, its pages centred", async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 360, box.y + 280, { steps: 4 });
  await page.mouse.up();
  await expect(frameRows(page)).toHaveCount(1);
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Print', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview.getByRole('button', { name: 'Print' })).toHaveCSS(
    'background-color',
    'rgb(119, 25, 170)',
  );
  const pages = await preview.getByRole('region', { name: 'Preview pages' }).boundingBox();
  const sheet = await preview.getByRole('figure').boundingBox();
  if (!pages || !sheet) throw new Error('no preview');
  expect(Math.abs(sheet.x + sheet.width / 2 - (pages.x + pages.width / 2))).toBeLessThan(10);
});

test('CANVAS-IO-003: two frames exported from the tab "Canvas 1" come as "Canvas 1 - Page 1.zip"', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  for (const x of [80, 400]) {
    await page.getByRole('button', { name: 'Frame', exact: true }).click();
    await page.mouse.move(box.x + x, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(box.x + x + 200, box.y + 260, { steps: 4 });
    await page.mouse.up();
  }
  await expect(frameRows(page)).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+Shift+e');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('radio', { name: 'PNG' }).check();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('Canvas 1 - Page 1.zip');
});

test('CANVAS-IO-010: in the preview of chosen tabs, a canvas page is centred on a hairline as a document page is', async ({
  page,
}) => {
  const dialog = await documentAndCanvas(page, [{ w: 240, h: 160 }]);
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  const pages = await preview.getByRole('region', { name: 'Preview pages' }).boundingBox();
  const sheet = preview.locator('.canvas-print-page');
  await expect(sheet).toHaveCSS('box-shadow', 'rgb(210, 210, 210) 0px 0px 0px 1px');
  const box = await sheet.boundingBox();
  if (!pages || !box) throw new Error('no preview');
  expect(Math.abs(box.x + box.width / 2 - (pages.x + pages.width / 2))).toBeLessThan(10);
});

/** A workbook of a one-paragraph document and "Canvas 1" with these files imported, its Choose Tabs dialog open with both ticked. */
async function documentAndImports(
  page: Page,
  files: readonly { name: string; mimeType: string; buffer: Buffer }[],
) {
  await newDocument(page);
  await page.keyboard.insertText('One');
  await expect(paragraphs(page)).toHaveText(['One']);
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Import/ }).click();
  await (await chooser).setFiles([...files]);
  await expect(frameRows(page)).toHaveCount(files.length, { timeout: 30_000 });
  await page.getByRole('tab', { name: 'Document 1' }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page
    .getByRole('menu', { name: 'File', exact: true })
    .getByRole('menuitem', { name: 'Export', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Choose Tabs…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('checkbox', { name: 'Canvas 1' }).check();
  return dialog;
}

test('CANVAS-IO-010: a canvas with a picture is printed with it, read with its stored pictures', async ({
  page,
}) => {
  const dialog = await documentAndImports(page, [
    { name: 'logo.png', mimeType: 'image/png', buffer: PNG },
    { name: 'Pricing.html', mimeType: 'text/html', buffer: Buffer.from(HTML) },
  ]);
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await page.emulateMedia({ media: 'print' });
  const printed = page.getByRole('document', { name: 'Printed pages' });
  await expect(printed.locator('.canvas-print-page')).toHaveCount(2);
  await expect(
    printed.locator('.canvas-print-page iframe[srcdoc*="data:image/png;base64,"]'),
  ).toHaveCount(1);
  expect(pdfPages(await page.pdf({ preferCSSPageSize: true }))).toHaveLength(3);
});

test('CANVAS-IO-010: a canvas of 41 frames, pictures among them, is refused a PDF', async ({
  page,
}) => {
  const dialog = await documentAndImports(
    page,
    Array.from({ length: 41 }, (_, i) => ({
      name: `logo${i}.png`,
      mimeType: 'image/png',
      buffer: PNG,
    })),
  );
  await expect(dialog.getByText('A PDF holds at most 40 canvas frames.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
});

test('CANVAS-IO-010: a canvas page of a workbook PDF draws a Google font the app holds, read from no network', async ({
  page,
  context,
}) => {
  const family = 'Space Mono';
  const file = 'https://fonts.gstatic.com/test/fixture.woff2';
  const fontBytes = readFileSync(
    new URL('../../packages/editor/assets/fonts/selawkb.woff2', import.meta.url),
  );
  const requests: string[] = [];
  await context.route('https://fonts.googleapis.com/**', (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      contentType: 'text/css',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: `@font-face { font-family: '${family}'; font-style: normal; font-weight: 400;
        src: url(${file}) format('woff2'); unicode-range: U+0000-00FF; }`,
    });
  });
  await context.route('https://fonts.gstatic.com/**', (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      contentType: 'font/woff2',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: fontBytes,
    });
  });
  // The document downloads the family; then its text goes, so only the canvas draws it.
  await newDocument(page);
  await page.keyboard.insertText('Font sample');
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('combobox', { name: 'Font', exact: true }).fill('space mono');
  await page
    .getByRole('menu', { name: 'Font', exact: true })
    .getByRole('menuitemradio', { name: family, exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        (name) => [...document.fonts].some((f) => f.family === name && f.status === 'loaded'),
        family,
      ),
    )
    .toBe(true);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  const held = requests.length;

  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Import/ }).click();
  await (
    await chooser
  ).setFiles({
    name: 'Mono.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      `<!DOCTYPE html><html><body style="margin:0"><p style="font-family: '${family}', monospace">Mono sample</p></body></html>`,
    ),
  });
  await expect(frameRows(page)).toHaveCount(1);
  await page.getByRole('tab', { name: 'Document 1' }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page
    .getByRole('menu', { name: 'File', exact: true })
    .getByRole('menuitem', { name: 'Export', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Choose Tabs…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('checkbox', { name: 'Canvas 1' }).check();
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Print Preview' })).toBeVisible({
    timeout: 30_000,
  });
  const frame = page
    .getByRole('document', { name: 'Printed pages' })
    .locator('.canvas-print-page iframe');
  await expect(frame).toHaveAttribute(
    'srcdoc',
    /@font-face\{font-family:"Space Mono";src:url\(data:font\/woff2;base64,/,
  );
  await page.emulateMedia({ media: 'print' });
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf).toMatch(/\/FontName\s*\/[A-Z]{6}\+Selawik/);
  expect(requests).toHaveLength(held);
});

test('CANVAS-IO-012: files dropped on the stage that fail are named in a message', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  const data = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['plain'], 'notes.txt', { type: 'text/plain' }));
    return transfer;
  });
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  await stage.dispatchEvent('dragover', { dataTransfer: data, ...at });
  await stage.dispatchEvent('drop', { dataTransfer: data, ...at });
  await expect(
    page.getByText(
      "1 file couldn't be imported: notes.txt (it isn't a picture, video, SVG, HTML or font file).",
    ),
  ).toBeVisible();
});

// The acceptance tests of spec/canvas/import-export.md from CANVAS-IO-003: exports and imports,
// on the canvas panels' harness page.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { readStoredZip } from '../../apps/web/src/canvas/io/zip.ts';
import { doc, openHarness, RED_PNG } from './canvas-panels-fixtures.ts';
import { pdfPageTexts } from './pdf-text.ts';

test('CANVAS-IO-004: a 640 × 480 frame at 2x gives a 1280 × 960 PNG of what it shows', async ({
  page,
}) => {
  await openHarness(page);
  const result = await page.evaluate(async (source) => {
    window.harness.apply([
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        name: 'Hero',
        width: 640,
        height: 480,
        html: source,
      },
    ]);
    const out = await window.harness.exportFrames({
      frames: ['f1'],
      format: 'png',
      scale: 2,
      page: { name: 'Page 1' },
    });
    return {
      out,
      left: await window.harness.pixel(0, 10, 10),
      right: await window.harness.pixel(0, 1270, 950),
    };
  }, doc('<div style="position:absolute;inset:0 50% 0 0;background:rgb(0,0,255)"></div>'));
  expect(result.out.files).toHaveLength(1);
  expect(result.out.files[0]).toMatchObject({ name: 'Hero@2x.png', width: 1280, height: 960 });
  expect(result.left).toEqual([0, 0, 255, 255]);
  // PNG keeps transparency where nothing is drawn.
  expect(result.right[3]).toBe(0);
  expect(result.out.notes).toEqual([]);
});

test('CANVAS-IO-004: what a script writes at load is exported', async ({ page }) => {
  await openHarness(page);
  const svg = await page.evaluate(async (source) => {
    window.harness.apply([
      { type: 'addFrame', id: 'f1', page: 'p1', name: 'A', width: 200, height: 100, html: source },
    ]);
    const out = await window.harness.exportFrames({
      frames: ['f1'],
      format: 'svg',
      scale: 2,
      page: { name: 'Page 1' },
    });
    return out.files[0];
  }, doc('<p id="out"></p><script>document.getElementById("out").textContent = "Loaded"</script>'));
  expect(svg?.name).toBe('A.svg');
  expect(svg?.text).toContain('Loaded');
  expect(svg?.text).not.toContain('<script');
  expect(svg?.text).not.toContain('data-uo-id');
});

test('CANVAS-IO-004: a 10,000 × 10,000 frame at 2x exports at 0.8x and says so', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async (source) => {
    window.harness.apply([
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        name: 'Big',
        width: 10_000,
        height: 10_000,
        html: source,
      },
    ]);
    return window.harness.exportFrames({
      frames: ['f1'],
      format: 'jpg',
      scale: 2,
      page: { name: 'Page 1' },
    });
  }, doc('<p>Big</p>'));
  expect(out.files[0]).toMatchObject({ width: 8000, height: 8000, name: 'Big@0.8x.jpg' });
  expect(out.notes).toEqual(['Exported at 0.8x to fit.']);
});

test('CANVAS-IO-004: One Image of frames at (0, 0) and (1000, 500) is 1100 × 600', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(
    async (source) => {
      window.harness.apply([
        {
          type: 'addFrame',
          id: 'f1',
          page: 'p1',
          name: 'A',
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          html: source,
        },
        {
          type: 'addFrame',
          id: 'f2',
          page: 'p1',
          name: 'B',
          x: 1000,
          y: 500,
          width: 100,
          height: 100,
          html: source,
        },
      ]);
      const result = await window.harness.exportFrames({
        frames: ['f1', 'f2'],
        format: 'png',
        scale: 1,
        oneImage: true,
        page: { name: 'Page 1' },
      });
      return {
        result,
        a: await window.harness.pixel(0, 50, 50),
        gap: await window.harness.pixel(0, 500, 300),
        b: await window.harness.pixel(0, 1050, 550),
      };
    },
    doc('', '<style>body{background:rgb(255,0,0)}</style>'),
  );
  expect(out.result.files[0]).toMatchObject({ name: 'Page 1.png', width: 1100, height: 600 });
  expect(out.a).toEqual([255, 0, 0, 255]);
  expect(out.gap[3]).toBe(0);
  expect(out.b).toEqual([255, 0, 0, 255]);
});

test('CANVAS-IO-005: an exported SVG keeps no animation that sets a link, and no script URL split by white space', async ({
  page,
}) => {
  await openHarness(page);
  const svg = await page.evaluate(
    async ([source]) => {
      window.harness.apply([
        {
          type: 'addFrame',
          id: 'f1',
          page: 'p1',
          name: 'A',
          width: 300,
          height: 200,
          html: source,
        },
      ]);
      const out = await window.harness.exportFrames({
        frames: ['f1'],
        format: 'svg',
        scale: 1,
        page: { name: 'Page 1' },
      });
      return out.files[0]?.text ?? '';
    },
    [
      doc(
        '<p>Kept</p><svg width="20" height="20"><a><set attributeName="href" to="https://example.test/"/>' +
          '<animate attributeName="fill" values="red;java&#9;script:alert(1)"/><rect width="20" height="20"/></a></svg>' +
          '<a href="java&#9;script:alert(2)">link</a>',
      ),
    ] as const,
  );
  expect(svg).toContain('Kept');
  expect(svg).not.toMatch(/<set\b/);
  expect(svg).not.toMatch(/<animate\b/);
  expect(svg.replaceAll(/\s|&#9;|&#x9;/gi, '').toLowerCase()).not.toContain('script:');
});

test('CANVAS-IO-005: an exported SVG shows the frame and its picture from a file, with no request', async ({
  page,
}) => {
  await openHarness(page);
  const svg = await page.evaluate(
    async ([source, png]) => {
      window.harness.addPng('a1', png);
      window.harness.apply([
        {
          type: 'addFrame',
          id: 'f1',
          page: 'p1',
          name: 'A',
          width: 300,
          height: 200,
          html: source,
        },
      ]);
      const out = await window.harness.exportFrames({
        frames: ['f1'],
        format: 'svg',
        scale: 1,
        page: { name: 'Page 1' },
      });
      return out.files[0]?.text ?? '';
    },
    [doc('<p>Hello file</p><img src="asset:a1" width="40" height="40">'), RED_PNG] as const,
  );
  const dir = mkdtempSync(join(tmpdir(), 'uo-svg-'));
  try {
    writeFileSync(join(dir, 'a.svg'), svg);
    const requests: string[] = [];
    page.on('request', (request) => {
      if (!request.url().startsWith('file:') && !request.url().startsWith('data:'))
        requests.push(request.url());
    });
    await page.goto(`file://${join(dir, 'a.svg')}`);
    await expect(page.getByText('Hello file')).toBeVisible();
    const loaded = await page.evaluate(() => document.querySelector('img')?.naturalWidth ?? 0);
    expect(loaded).toBe(1);
    expect(requests).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CANVAS-IO-007: an exported HTML file holds no asset: and no data-uo-id, and shows its picture from a file', async ({
  page,
}) => {
  await openHarness(page);
  const html = await page.evaluate(
    async ([source, png]) => {
      window.harness.addPng('a1', png);
      window.harness.apply([
        {
          type: 'addFrame',
          id: 'f1',
          page: 'p1',
          name: 'Page A',
          width: 300,
          height: 200,
          html: source,
        },
      ]);
      const out = await window.harness.exportFrames({
        frames: ['f1'],
        format: 'html',
        scale: 2,
        page: { name: 'Page 1' },
      });
      return out.files[0];
    },
    [doc('<p>Hello</p><img src="asset:a1">'), RED_PNG] as const,
  );
  expect(html?.name).toBe('Page A.html');
  expect(html?.text).not.toContain('asset:');
  expect(html?.text).not.toContain('data-uo-id');
  expect(html?.text).not.toContain('data-uo-runtime');
  const dir = mkdtempSync(join(tmpdir(), 'uo-html-'));
  try {
    writeFileSync(join(dir, 'a.html'), html?.text ?? '');
    await page.goto(`file://${join(dir, 'a.html')}`);
    await expect(page.getByText('Hello')).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('img')?.naturalWidth)).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CANVAS-IO-008: a 200 × 80 button at 2x exports as a 400 × 160 PNG of the button alone', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async (source) => {
    window.harness.apply([
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        name: 'Card',
        width: 400,
        height: 300,
        html: source,
      },
    ]);
    const id = window.harness.canvas.select('f1', 'button').elements[0] ?? '';
    const result = await window.harness.exportElement({
      frame: 'f1',
      element: id,
      name: 'Button',
      format: 'png',
      scale: 2,
    });
    return { result, corner: await window.harness.pixel(0, 2, 2) };
  }, doc('<button style="position:absolute;left:50px;top:60px;width:200px;height:80px;border:0;background:rgb(0,128,0)">Go</button>'));
  expect(out.result.files[0]).toMatchObject({
    name: 'Card - Button@2x.png',
    width: 400,
    height: 160,
  });
  expect(out.corner).toEqual([0, 128, 0, 255]);
});

test('CANVAS-IO-008: an element outside its frame is refused', async ({ page }) => {
  await openHarness(page);
  const message = await page.evaluate(async (source) => {
    window.harness.apply([
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        name: 'Card',
        width: 100,
        height: 100,
        html: source,
      },
    ]);
    const id = window.harness.canvas.select('f1', 'div').elements[0] ?? '';
    try {
      await window.harness.exportElement({
        frame: 'f1',
        element: id,
        name: 'X',
        format: 'png',
        scale: 1,
      });
      return 'exported';
    } catch (error) {
      return (error as Error).message;
    }
  }, doc('<div style="position:absolute;left:300px;top:0;width:20px;height:20px"></div>'));
  expect(message).toBe('This layer is outside its frame.');
});

test('CANVAS-IO-009: a picture from a host without CORS is left out and counted', async ({
  page,
}) => {
  // Another site, which sends no CORS header (a routed response would skip the browser's check).
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(Buffer.from(RED_PNG, 'base64'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/a.png`;
  try {
    await openHarness(page);
    const out = await page.evaluate(
      async (source) => {
        window.harness.apply([
          {
            type: 'addFrame',
            id: 'f1',
            page: 'p1',
            name: 'A',
            width: 100,
            height: 100,
            html: source,
          },
        ]);
        return window.harness.exportFrames({
          frames: ['f1'],
          format: 'png',
          scale: 1,
          page: { name: 'Page 1' },
        });
      },
      doc(`<img src="${url}" style="width:50px;height:50px">`),
    );
    expect(out.files[0]).toMatchObject({ width: 100, height: 100 });
    expect(out.notes).toEqual(["Exported. 1 picture from other sites couldn't be included."]);
    expect(out.unread.pictures).toEqual([url]);
  } finally {
    server.close();
  }
});

test('CANVAS-IO-009: a frame using only canvas assets exports with no message', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(
    async ([source, png]) => {
      window.harness.addPng('a1', png);
      window.harness.apply([
        {
          type: 'addFrame',
          id: 'f1',
          page: 'p1',
          name: 'A',
          width: 100,
          height: 100,
          html: source,
        },
      ]);
      return window.harness.exportFrames({
        frames: ['f1'],
        format: 'png',
        scale: 1,
        page: { name: 'Page 1' },
      });
    },
    [doc('<img src="asset:a1" style="width:50px;height:50px">'), RED_PNG] as const,
  );
  expect(out.notes).toEqual([]);
});

const twoFrames = (page: import('@playwright/test').Page) =>
  page.evaluate((source) => {
    window.harness.apply([
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        name: 'A',
        x: 0,
        y: 0,
        width: 120,
        height: 80,
        html: source,
      },
      {
        type: 'addFrame',
        id: 'f2',
        page: 'p1',
        name: 'B',
        x: 200,
        y: 0,
        width: 160,
        height: 90,
        html: source,
      },
      {
        type: 'addFrame',
        id: 'f3',
        page: 'p1',
        name: 'C',
        x: 400,
        y: 0,
        width: 100,
        height: 100,
        html: source,
      },
    ]);
  }, doc('<p>Text</p>'));

test('CANVAS-IO-003: Export… ticks the selected frames, and PNG 2x as separate files downloads a zip', async ({
  page,
}) => {
  await openHarness(page);
  await twoFrames(page);
  await page.evaluate(() => {
    window.harness.session.select(['f1', 'f2']);
    window.harness.run('file.export');
  });
  const dialog = page.getByRole('dialog', { name: 'Export' });
  const frames = dialog.getByRole('group', { name: 'Frames' });
  await expect(frames.getByRole('checkbox', { name: 'A 120 × 80' })).toBeChecked();
  await expect(frames.getByRole('checkbox', { name: 'B 160 × 90' })).toBeChecked();
  await expect(frames.getByRole('checkbox', { name: 'C 100 × 100' })).not.toBeChecked();
  await dialog.getByRole('radio', { name: 'PNG' }).check();
  await expect(dialog.getByRole('combobox', { name: 'Scale' })).toHaveText(/2x/);
  await expect(dialog.getByRole('radio', { name: 'Separate Files' })).toBeChecked();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Design - Page 1.zip');
  const bytes = new Uint8Array(readFileSync(await file.path()));
  expect(readStoredZip(bytes).map((entry) => entry.name)).toEqual(['A@2x.png', 'B@2x.png']);
  await expect(dialog).toBeHidden();
});

test("CANVAS-IO-003: the Export dialog is at the panels' scale, in the canvas accent", async ({
  page,
}) => {
  await openHarness(page);
  await twoFrames(page);
  await page.evaluate(() => {
    window.harness.session.select(['f1']);
    window.harness.run('file.export');
  });
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await expect(dialog).toHaveCSS('font-size', '12px');
  await expect(dialog.getByRole('heading', { name: 'Export' })).toHaveCSS('font-size', '13px');
  const button = dialog.getByRole('button', { name: 'Export', exact: true });
  await expect(button).toHaveCSS('height', '28px');
  await expect(button).toHaveCSS('background-color', 'rgb(119, 25, 170)');
});

test('CANVAS-IO-003: a custom scale of "0,5" exports at 0.5x', async ({ page }) => {
  await openHarness(page);
  await twoFrames(page);
  await page.evaluate(() => {
    window.harness.session.select(['f1']);
    window.harness.run('file.export');
  });
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('radio', { name: 'PNG' }).check();
  await dialog.getByRole('combobox', { name: 'Scale' }).click();
  await page.getByRole('option', { name: 'Custom' }).click();
  await dialog.getByRole('textbox', { name: 'Custom scale' }).fill('0,5');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('A@0.5x.png');
});

test('CANVAS-IO-003: ticking 41 frames with PDF turns Export off and says why', async ({
  page,
}) => {
  await openHarness(page);
  await page.evaluate((source) => {
    window.harness.apply(
      Array.from({ length: 41 }, (_, i) => ({
        type: 'addFrame' as const,
        id: `f${i + 1}`,
        page: 'p1',
        name: `F${i + 1}`,
        x: (i % 10) * 120,
        y: Math.floor(i / 10) * 120,
        width: 100,
        height: 100,
        html: source,
      })),
    );
    window.harness.run('file.export');
  }, doc('<p>x</p>'));
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('radio', { name: 'PDF' }).check();
  await expect(dialog.getByText('A PDF holds at most 40 frames.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
  await dialog
    .getByRole('group', { name: 'Frames' })
    .getByRole('checkbox', { name: 'F41 ' })
    .uncheck();
  await expect(dialog.getByRole('button', { name: 'Export', exact: true })).toBeEnabled();
});

/** The pages of a PDF, as [width, height] in pt. */
function pdfPages(pdf: Buffer): number[][] {
  const text = pdf.toString('latin1');
  return Array.from(text.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g), (m) => [
    Math.round(Number(m[1])),
    Math.round(Number(m[2])),
  ]);
}

test('CANVAS-IO-006: a PDF of three frames has three pages of their sizes, in reading order, with text', async ({
  page,
}) => {
  await openHarness(page);
  await twoFrames(page);
  await page.evaluate(() => {
    window.harness.session.select(['f1', 'f2', 'f3']);
    window.harness.run('file.export');
  });
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('radio', { name: 'PDF' }).check();
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview.getByRole('figure')).toHaveCount(3);
  await page.emulateMedia({ media: 'print' });
  const printed = page.getByRole('document', { name: 'Printed pages' });
  await expect(printed.locator('iframe')).toHaveCount(3);
  for (const name of ['A', 'B', 'C']) {
    await expect(printed.frameLocator(`iframe[title="${name}"]`).getByText('Text')).toBeVisible();
  }
  const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }));
  expect(pages).toEqual([
    [90, 60],
    [120, 68],
    [75, 75],
  ]);
});

test('CANVAS-IO-006: a 30,000 px wide frame prints on a page 19,200 px wide', async ({ page }) => {
  await openHarness(page);
  await page.evaluate((source) => {
    window.harness.apply([
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        name: 'Wide',
        width: 30_000,
        height: 600,
        html: source,
      },
    ]);
    window.harness.run('file.print');
  }, doc('<p>Wide</p>'));
  await expect(page.getByRole('dialog', { name: 'Print Preview' }).getByRole('figure')).toHaveCount(
    1,
  );
  await page.emulateMedia({ media: 'print' });
  const printed = page.getByRole('document', { name: 'Printed pages' });
  await expect(printed.locator('.canvas-print-page')).toHaveCount(1);
  const size = await printed
    .locator('.canvas-print-page')
    .evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);
  expect(size).toEqual([19_200, 384]);
  expect(pdfPages(await page.pdf({ preferCSSPageSize: true }))).toEqual([[14_400, 288]]);
});

test('CANVAS-IO-006: Print waits for each frame to load, fonts included, and the PDF has every frame’s text', async ({
  page,
}) => {
  // The frames' font is held until the test lets it go.
  const held: import('@playwright/test').Route[] = [];
  await page.route('https://fonts.example.test/**', (route) => {
    held.push(route);
  });
  await openHarness(page);
  const face =
    '<style>@font-face{font-family:Held;src:url(https://fonts.example.test/held.woff2);font-display:block}p{font-family:Held,sans-serif;font-size:20px}</style>';
  await page.evaluate(
    (frames) => {
      window.harness.apply(
        frames.map((f, i) => ({
          type: 'addFrame' as const,
          id: f.id,
          page: 'p1',
          name: f.name,
          x: i * 300,
          y: 0,
          width: 240,
          height: 120,
          html: f.html,
        })),
      );
      window.harness.session.select(frames.map((f) => f.id));
      window.harness.run('file.export');
    },
    ['Alpha', 'Bravo', 'Charlie'].map((text, i) => ({
      id: `f${i + 1}`,
      name: text,
      html: doc(`${face}<p>${text}</p>`),
    })),
  );
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('radio', { name: 'PDF' }).check();
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview.getByRole('figure')).toHaveCount(3);
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(3);
  await expect(preview.getByRole('button', { name: 'Print' })).toBeDisabled();
  for (const route of held.splice(0)) await route.fulfill({ status: 404 });
  await page.unroute('https://fonts.example.test/**');
  await expect(preview.getByRole('button', { name: 'Print' })).toBeEnabled();
  await page.emulateMedia({ media: 'print' });
  const texts = pdfPageTexts(await page.pdf({ preferCSSPageSize: true }));
  expect(texts).toHaveLength(3);
  expect(texts[0]).toContain('Alpha');
  expect(texts[1]).toContain('Bravo');
  expect(texts[2]).toContain('Charlie');
});

// The acceptance tests of spec/canvas/import-export.md from CANVAS-IO-003: exports and imports,
// on the canvas panels' harness page.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import { doc, openHarness, RED_PNG } from './canvas-panels-fixtures.ts';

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

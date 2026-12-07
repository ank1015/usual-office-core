// The acceptance tests of spec/canvas/import-export.md's imports (CANVAS-IO-012 … -016), on the
// canvas panels' harness page.

import { expect, test } from '@playwright/test';

import { openHarness } from './canvas-panels-fixtures.ts';

const pageHtml = '<!doctype html><html><head></head><body><h1>Hi</h1></body></html>';
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="#00f"/></svg>';

test('CANVAS-IO-012: a.png, b.svg and c.html land left to right as vector, HTML frame, picture, in one undo step', async ({
  page,
}) => {
  await openHarness(page);
  const result = await page.evaluate(
    async ([html, markup]) => {
      const png = await window.harness.makePng(200, 100);
      const out = await window.harness.importFiles([
        { name: 'a.png', type: 'image/png', base64: png },
        { name: 'b.svg', type: 'image/svg+xml', text: markup },
        { name: 'c.html', type: 'text/html', text: html },
      ]);
      const selection = window.harness.session.view.selection;
      await window.harness.session.undo();
      return { out, selection, after: window.harness.canvas.frames().length };
    },
    [pageHtml, svg] as const,
  );
  expect(result.out.entries.map((f) => f.name)).toEqual(['b', 'c', 'a']);
  const [vector, html, picture] = result.out.entries;
  expect(vector?.standalone).toBe(true);
  expect(html?.standalone).toBe(false);
  expect(picture?.standalone).toBe(true);
  expect((vector?.x ?? 0) < (html?.x ?? 0) && (html?.x ?? 0) < (picture?.x ?? 0)).toBe(true);
  expect((html?.x ?? 0) - ((vector?.x ?? 0) + (vector?.width ?? 0))).toBe(40);
  expect(new Set(result.out.entries.map((f) => f.y)).size).toBe(1);
  expect(result.selection).toEqual(result.out.frames);
  expect(result.out.message).toBeUndefined();
  expect(result.after).toBe(0);
});

test('CANVAS-IO-012: a .txt file adds nothing and is named', async ({ page }) => {
  await openHarness(page);
  const out = await page.evaluate(() =>
    window.harness.importFiles([{ name: 'notes.txt', type: 'text/plain', text: 'hello' }]),
  );
  expect(out.frames).toEqual([]);
  expect(out.message).toBe(
    "1 file couldn't be imported: notes.txt (it isn't a picture, video, SVG, HTML or font file).",
  );
});

test('CANVAS-IO-012: failures are named with why, and the rest land', async ({ page }) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(10, 10);
    return window.harness.importFiles([
      { name: 'plan.pdf', type: 'application/pdf', text: '%PDF-1.7' },
      { name: 'ok.png', type: 'image/png', base64: png },
    ]);
  });
  expect(out.entries.map((f) => f.name)).toEqual(['ok']);
  expect(out.message).toBe("1 file couldn't be imported: plan.pdf (PDF isn't supported yet).");
});

test('CANVAS-IO-013: a 3000 × 1500 chart.png is "chart", 900 × 450, holding the full picture', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(3000, 1500);
    const result = await window.harness.importFiles([
      { name: 'chart.png', type: 'image/png', base64: png },
    ]);
    const id = result.frames[0] ?? '';
    return {
      frame: result.entries[0],
      html: window.harness.canvas.frameHtml(id),
      assets: window.harness.canvas.assets(),
    };
  });
  expect(out.frame).toMatchObject({ name: 'chart', width: 900, height: 450, standalone: true });
  expect(out.assets).toHaveLength(1);
  expect(out.assets[0]).toMatchObject({ width: 3000, height: 1500, mime: 'image/png' });
  expect(out.html).toBe(
    `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent}</style></head><body><img data-uo-drawing="image" src="asset:${out.assets[0]?.id}" alt="" style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain;"></body></html>`,
  );
});

test('CANVAS-IO-013: a 10 × 2000 picture is 40 × 900, and the same picture twice makes one asset', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(10, 2000);
    const first = await window.harness.importFiles([
      { name: 'tall.png', type: 'image/png', base64: png },
    ]);
    const second = await window.harness.importFiles([{ name: '', type: 'image/png', base64: png }]);
    return {
      first: first.entries[0],
      second: second.entries[0],
      assets: window.harness.canvas.assets().length,
    };
  });
  expect(out.first).toMatchObject({ width: 40, height: 900 });
  expect(out.second).toMatchObject({ name: 'Dropped image', width: 40, height: 900 });
  expect(out.assets).toBe(1);
});

test('CANVAS-IO-014: a rotated rect and a circle in a g import as a group of two paths that look the same', async ({
  page,
}) => {
  await openHarness(page);
  // A white ground outside the g makes the drawing's content box the whole file, plus the two px
  // every shape's box keeps for the pen.
  const markup =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">' +
    '<rect width="200" height="120" fill="#fff"/>' +
    '<g id="shapes"><rect x="20" y="20" width="60" height="40" fill="#e33" transform="rotate(20 50 40)"/>' +
    '<circle cx="140" cy="60" r="40" fill="#36c" stroke="#000" stroke-width="4"/></g></svg>';
  const out = await page.evaluate(async (svgText) => {
    const result = await window.harness.importFiles([{ name: 'shapes.svg', text: svgText }]);
    const id = result.frames[0] ?? '';
    const doc = new DOMParser().parseFromString(window.harness.canvas.frameHtml(id), 'text/html');
    const groups = Array.from(doc.querySelectorAll('[data-uo-drawing="group"]'), (group) =>
      Array.from(group.children, (child) => child.getAttribute('data-uo-drawing')),
    );
    await window.harness.exportFrames({
      frames: [id],
      format: 'png',
      scale: 1,
      page: { name: 'Page 1' },
    });
    const exported = await window.harness.pixels(0);
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
    await image.decode();
    const c = new OffscreenCanvas(204, 124);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(image, 2, 2, 200, 120);
    const original = ctx.getImageData(0, 0, 204, 124).data;
    let different = 0;
    for (let i = 0; i < original.length; i += 4) {
      let delta = 0;
      for (let k = 0; k < 4; k++)
        delta += Math.abs((original[i + k] ?? 0) - (exported[i + k] ?? 0));
      if (delta > 64) different++;
    }
    return {
      size: [result.entries[0]?.width, result.entries[0]?.height],
      groups,
      ratio: different / (204 * 124),
      length: exported.length,
    };
  }, markup);
  expect(out.size).toEqual([204, 124]);
  expect(out.length).toBe(204 * 124 * 4);
  expect(out.groups).toContainEqual(['path', 'path']);
  expect(out.ratio).toBeLessThan(0.01);
});

test('CANVAS-IO-014: an SVG imports without its onload and scripts', async ({ page }) => {
  await openHarness(page);
  const html = await page.evaluate(async () => {
    const result = await window.harness.importFiles([
      {
        name: 'x.svg',
        text: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10" onclick="alert(3)"/></svg>',
      },
    ]);
    return window.harness.canvas.frameHtml(result.frames[0] ?? '');
  });
  expect(html).not.toContain('alert');
  expect(html).not.toContain('<script');
  expect(html).toContain('data-uo-drawing="path"');
});

test('CANVAS-IO-014: an SVG keeps SVG elements and attributes only: no XHTML, and no script URL however it is spelt', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const bad =
      '<iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;top.ran = true&lt;/script&gt;"></iframe>' +
      '<a href="java&#9;script:top.ran=true"><rect width="10" height="10"/></a>' +
      '<a xlink:href=" JAVASCRIPT:top.ran=true"><set attributeName="href" to="javascript:top.ran=true"/><circle r="2"/></a>' +
      '<rect width="1" height="1" formaction="x" data-x="y"/>';
    const file = (body: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="70">${bad}${body}</svg>`;
    // Read as layers, and (over the element limit) kept as one cleaned picture.
    const paths = Array.from({ length: 7000 }, (_, i) => `<path d="M${i % 100} 0h1v1h-1z"/>`);
    const result = await window.harness.importFiles([
      { name: 'small.svg', text: file('') },
      { name: 'many.svg', text: file(paths.join('')) },
    ]);
    const [asset] = window.harness.canvas.assets();
    return {
      vector: window.harness.canvas.frameHtml(result.frames[0] ?? ''),
      picture: new TextDecoder().decode(window.harness.canvas.assetBytes(asset?.id ?? '')),
    };
  });
  for (const text of [out.vector, out.picture]) {
    expect(text.replaceAll(/\s/g, '').toLowerCase()).not.toContain('script:');
    expect(text).not.toContain('iframe');
    expect(text).not.toContain('<set');
    expect(text).not.toContain('formaction');
  }
  expect(out.picture).toContain('<path');
});

test('CANVAS-IO-014: an embedded base64 PNG becomes one picture asset, with no data: left', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(4, 4);
    const result = await window.harness.importFiles([
      {
        name: 'pic.svg',
        text: `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><image href="data:image/png;base64,${png}" width="40" height="40"/><rect width="10" height="10" fill="url(data:,x)"/></svg>`,
      },
    ]);
    return {
      html: window.harness.canvas.frameHtml(result.frames[0] ?? ''),
      assets: window.harness.canvas.assets(),
    };
  });
  expect(out.assets).toHaveLength(1);
  expect(out.html).not.toContain('data:');
  expect(out.html).toContain(`src="asset:${out.assets[0]?.id}"`);
  expect(out.html).toContain('data-uo-drawing="image"');
});

test('CANVAS-IO-014: an SVG of 7,000 paths imports as one picture frame', async ({ page }) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const paths = Array.from(
      { length: 7000 },
      (_, i) => `<path d="M${i % 100} ${Math.floor(i / 100)}h1v1h-1z"/>`,
    ).join('');
    const result = await window.harness.importFiles([
      {
        name: 'many.svg',
        text: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="70">${paths}</svg>`,
      },
    ]);
    return {
      frames: result.entries,
      html: window.harness.canvas.frameHtml(result.frames[0] ?? ''),
      assets: window.harness.canvas.assets(),
    };
  });
  expect(out.frames).toHaveLength(1);
  expect(out.frames[0]).toMatchObject({ name: 'many', width: 100, height: 70 });
  expect(out.assets).toHaveLength(1);
  expect(out.assets[0]?.mime).toBe('image/svg+xml');
  expect(out.html).toContain('object-fit: contain');
});

test('CANVAS-IO-014: an SVG that does not parse is refused', async ({ page }) => {
  await openHarness(page);
  const out = await page.evaluate(() =>
    window.harness.importFiles([{ name: 'bad.svg', text: 'not svg at all' }]),
  );
  expect(out.frames).toEqual([]);
  expect(out.message).toBe("1 file couldn't be imported: bad.svg (this SVG can't be read).");
});

test('CANVAS-IO-016: a folder of index.html, style.css and logo.png makes one frame with the style inlined and the logo an asset', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(20, 20);
    const result = await window.harness.importFiles([
      {
        name: 'index.html',
        path: 'site/index.html',
        text: '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><img src="logo.png" alt="Logo"></body></html>',
      },
      { name: 'style.css', path: 'site/style.css', text: 'body { color: rgb(1, 2, 3); }' },
      { name: 'logo.png', path: 'site/logo.png', base64: png },
    ]);
    return {
      result,
      html: window.harness.canvas.frameHtml(result.frames[0] ?? ''),
      assets: window.harness.canvas.assets(),
    };
  });
  expect(out.result.entries).toHaveLength(1);
  expect(out.result.message).toBeUndefined();
  expect(out.result.entries[0]).toMatchObject({ name: 'index', width: 1280, standalone: false });
  expect(out.html).toContain('<style>body { color: rgb(1, 2, 3); }</style>');
  expect(out.html).toContain(`src="asset:${out.assets[0]?.id}"`);
  expect(out.html).not.toContain('<link');
});

test('CANVAS-IO-016: an img with base64 data imports with one asset and no data:', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(5, 5);
    const result = await window.harness.importFiles([
      {
        name: 'p.html',
        text: `<!doctype html><html><body><img src="data:image/png;base64,${png}"></body></html>`,
      },
    ]);
    return {
      html: window.harness.canvas.frameHtml(result.frames[0] ?? ''),
      assets: window.harness.canvas.assets(),
    };
  });
  expect(out.assets).toHaveLength(1);
  expect(out.html).not.toContain('data:');
});

test('CANVAS-IO-016: other base64 data is refused', async ({ page }) => {
  await openHarness(page);
  const out = await page.evaluate(() =>
    window.harness.importFiles([
      {
        name: 'z.html',
        text: '<!doctype html><html><body><a href="data:application/zip;base64,UEsDBA==">x</a></body></html>',
      },
    ]),
  );
  expect(out.frames).toEqual([]);
  expect(out.message).toBe("1 file couldn't be imported: z.html (it has embedded data).");
});

test('CANVAS-IO-016: data: URLs in any case and with parameters become assets; a file that cannot be read fails alone', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(6, 6);
    const result = await window.harness.importFiles([
      {
        name: 'upper.html',
        text: `<!doctype html><html><body><img src="DATA:image/png;name=x.png;BASE64,${png}"></body></html>`,
      },
      {
        name: 'bad.html',
        text: '<!doctype html><html><body><img src="data:image/png;base64,QQ=Q"></body></html>',
      },
      { name: 'ok.png', type: 'image/png', base64: png },
    ]);
    return {
      result,
      html: window.harness.canvas.frameHtml(result.frames[0] ?? ''),
      assets: window.harness.canvas.assets().length,
    };
  });
  expect(out.result.entries.map((f) => f.name)).toEqual(['upper', 'ok']);
  expect(out.html).not.toMatch(/data:/i);
  expect(out.assets).toBe(1);
  expect(out.result.message).toBe("1 file couldn't be imported: bad.html (it can't be read).");
});

test('CANVAS-IO-012: a picture, SVG or HTML file over its limit is refused before it is read', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(async () => {
    const png = await window.harness.makePng(4, 4);
    return window.harness.importFiles([
      { name: 'huge.png', type: 'image/png', base64: png, size: 21 * 1024 * 1024 },
      { name: 'huge.svg', type: 'image/svg+xml', text: '<svg/>', size: 21 * 1024 * 1024 },
      { name: 'huge.html', type: 'text/html', text: '<html></html>', size: 70 * 1024 * 1024 },
      { name: 'ok.png', type: 'image/png', base64: png },
    ]);
  });
  expect(out.read).toEqual(['ok.png']);
  expect(out.entries.map((f) => f.name)).toEqual(['ok']);
  expect(out.message).toBe(
    "3 files couldn't be imported: huge.html (it is over 3 MB), huge.png (over 20 MB), huge.svg (over 20 MB).",
  );
});

test('CANVAS-IO-016: an HTML file beside one it shows in an iframe leaves that file to import as its own frame', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(() =>
    window.harness.importFiles([
      {
        name: 'a.html',
        path: 'site/a.html',
        text: '<!doctype html><html><body><iframe src="b.html"></iframe></body></html>',
      },
      {
        name: 'b.html',
        path: 'site/b.html',
        text: '<!doctype html><html><body><h1>B</h1></body></html>',
      },
    ]),
  );
  expect(out.message).toBeUndefined();
  expect(out.entries.map((f) => f.name)).toEqual(['a', 'b']);
});

test('CANVAS-IO-014: an SVG picture whose base64 does not decode is dropped from the vector, not thrown', async ({
  page,
}) => {
  await openHarness(page);
  const out = await page.evaluate(() =>
    window.harness.importFiles([
      {
        name: 'bad.svg',
        type: 'image/svg+xml',
        text: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/><image href="data:image/png;base64,QQ=Q" width="5" height="5"/></svg>',
      },
    ]),
  );
  expect(out.message).toBeUndefined();
  expect(out.entries.map((f) => f.name)).toEqual(['bad']);
});

test('CANVAS-IO-016: pasting <!DOCTYPE html> text makes "Pasted HTML", 1280 wide, as tall as its content', async ({
  page,
}) => {
  await openHarness(page);
  await page.evaluate(() =>
    window.harness.paste(
      '<!DOCTYPE html><html><body style="margin:0"><div style="height:1500px">Tall</div></body></html>',
    ),
  );
  await expect.poll(() => page.evaluate(() => window.harness.canvas.frames().length)).toBe(1);
  const frame = await page.evaluate(() => window.harness.canvas.frames()[0]);
  expect(frame).toMatchObject({
    name: 'Pasted HTML',
    width: 1280,
    height: 1500,
    standalone: false,
  });
});

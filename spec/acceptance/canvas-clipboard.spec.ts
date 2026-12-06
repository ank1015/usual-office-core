// The acceptance tests of the frame clipboard (spec/canvas/import-export.md, CANVAS-IO-017), on
// the canvas panels' harness page.

import { expect, type Page, test } from '@playwright/test';

import { RED_PNG, doc, openHarness } from './canvas-panels-fixtures.ts';

/** Adds frames a (with a picture), b and c on the first page; gives the page id. */
async function threeFrames(page: Page) {
  return page.evaluate(
    ([png, a, b, c]) => {
      window.harness.addPng('pic', png);
      const pageId = window.harness.canvas.pages()[0]?.id ?? '';
      window.harness.apply([
        {
          type: 'addFrame',
          id: 'fa',
          page: pageId,
          name: 'A',
          x: 0,
          y: 0,
          width: 100,
          height: 80,
          html: a,
        },
        {
          type: 'addFrame',
          id: 'fb',
          page: pageId,
          name: 'B',
          x: 200,
          y: 40,
          width: 120,
          height: 60,
          html: b,
        },
        {
          type: 'addFrame',
          id: 'fc',
          page: pageId,
          name: 'C',
          x: 400,
          y: 0,
          width: 50,
          height: 50,
          html: c,
        },
      ]);
      window.harness.session.showPage(pageId);
      return pageId;
    },
    [
      RED_PNG,
      doc('<img src="asset:pic" alt="">'),
      doc('<button data-uo-on="click" data-uo-action="navigate:fa">Back</button>'),
      doc('<p>C</p>'),
    ] as const,
  );
}

test('CANVAS-IO-017: two frames pasted into another canvas tab keep their sources and pictures, one undo step', async ({
  page,
}) => {
  await openHarness(page);
  await threeFrames(page);
  const out = await page.evaluate(async () => {
    const { harness } = window;
    harness.session.select(['fa', 'fb']);
    const copied = await harness.copy();
    const sources = ['fa', 'fb'].map((id) => harness.canvas.frameHtml(id));
    harness.newTab();
    await harness.pasteFrames(copied?.html ?? '', { kind: 'center', at: { x: 0, y: 0 } });
    const frames = harness.canvas.frames();
    const pasted = {
      names: frames.map((f) => f.name),
      places: frames.map((f) => [f.x, f.y, f.width, f.height]),
      selection: harness.session.view.selection,
      ids: frames.map((f) => f.id),
      assets: harness.canvas.assets().map((a) => a.id),
      sources: frames.map((f) => harness.canvas.frameHtml(f.id)),
    };
    await harness.session.undo();
    return {
      copied,
      sources,
      pasted,
      afterUndo: [harness.canvas.frames().length, harness.canvas.assets().length],
    };
  });
  expect(out.copied?.html.startsWith('<meta name="uo-clipboard" content="frames ')).toBe(true);
  expect(out.copied?.html).toContain(out.sources[0]);
  expect(out.copied?.text).toBe(out.sources.join('\n'));
  expect(out.pasted.names).toEqual(['A', 'B']);
  // The group (320 × 100) is centred on the point, its places kept.
  expect(out.pasted.places).toEqual([
    [-160, -50, 100, 80],
    [40, -10, 120, 60],
  ]);
  expect(out.pasted.selection).toEqual(out.pasted.ids);
  expect(out.pasted.assets).toEqual(['pic']);
  expect(out.pasted.sources[0]).toBe(out.sources[0]);
  // The link from B to A follows A's copy.
  expect(out.pasted.sources[1]).toContain(`navigate:${out.pasted.ids[0]}`);
  expect(out.afterUndo).toEqual([0, 0]);
});

test('CANVAS-IO-017: copy in one browser tab pastes in another; another browser makes an HTML frame of the first source', async ({
  page,
  context,
  browser,
}) => {
  await openHarness(page);
  await threeFrames(page);
  const copied = await page.evaluate(async () => {
    window.harness.session.select(['fc', 'fb']);
    return window.harness.copy();
  });
  const tabB = await context.newPage();
  await openHarness(tabB);
  const inB = await tabB.evaluate(async (html) => {
    await window.harness.pasteFrames(html);
    return window.harness.canvas.frames().map((f) => f.name);
  }, copied?.html ?? '');
  expect(inB).toEqual(['B', 'C']);

  const other = await browser.newContext();
  const elsewhere = await other.newPage();
  await openHarness(elsewhere);
  const inOther = await elsewhere.evaluate(async (html) => {
    await window.harness.pasteFrames(html);
    const frame = window.harness.canvas.frames()[0];
    return {
      count: window.harness.canvas.frames().length,
      frame,
      html: window.harness.canvas.frameHtml(frame?.id ?? ''),
    };
  }, copied?.html ?? '');
  expect(inOther.count).toBe(1);
  expect(inOther.frame).toMatchObject({ name: 'Pasted HTML', width: 1280, standalone: false });
  expect(inOther.html).toContain('navigate:fa');
  await other.close();
});

test('CANVAS-IO-017: Paste to Replace with three frames selected, one locked, replaces two in their places', async ({
  page,
}) => {
  await openHarness(page);
  const pageId = await threeFrames(page);
  const out = await page.evaluate(async (pageOf) => {
    const { harness } = window;
    harness.apply([
      {
        type: 'addFrame',
        id: 'fd',
        page: pageOf,
        name: 'D',
        x: 600,
        y: 300,
        width: 30,
        height: 30,
        html: '<p>D</p>',
      },
    ]);
    harness.session.select(['fd']);
    const copied = await harness.copy();
    harness.apply([{ type: 'updateFrame', frame: 'fb', locked: true }]);
    harness.session.select(['fa', 'fb', 'fc']);
    await harness.pasteFrames(copied?.html ?? '', { kind: 'replace' });
    const frames = harness.canvas.frames({ page: pageOf });
    return {
      stack: frames.map((f) => [f.name, f.x, f.y]),
      selection: harness.session.view.selection.map((id) => harness.canvas.frame(id).name),
    };
  }, pageId);
  expect(out.stack).toEqual([
    ['D', 0, 0],
    ['B', 200, 40],
    ['D', 400, 0],
    ['D', 600, 300],
  ]);
  expect(out.selection).toEqual(['D', 'D']);
});

test('CANVAS-IO-017: Cut with a locked frame selected leaves it', async ({ page }) => {
  await openHarness(page);
  await threeFrames(page);
  const out = await page.evaluate(() => {
    const { harness } = window;
    harness.apply([{ type: 'updateFrame', frame: 'fb', locked: true }]);
    harness.session.select(['fa', 'fb']);
    const event = harness.clipboardEvent('cut');
    return {
      event,
      left: harness.canvas.frames().map((f) => f.name),
      selection: harness.session.view.selection,
    };
  });
  expect(out.event.took).toBe(true);
  expect(out.event.html).toContain('uo-clipboard');
  expect(out.left).toEqual(['B', 'C']);
  expect(out.selection).toEqual(['fb']);
});

test('CANVAS-IO-017: the stage paste event pastes copied frames; Paste Over centres them over the selection', async ({
  page,
}) => {
  await openHarness(page);
  await threeFrames(page);
  const copied = await page.evaluate(() => {
    window.harness.session.select(['fc']);
    return window.harness.clipboardEvent('copy');
  });
  expect(copied.took).toBe(true);
  // Chromium puts a charset meta before copied HTML on the system clipboard.
  const took = await page.evaluate(
    (html) =>
      window.harness.clipboardEvent('paste', { 'text/html': `<meta charset="utf-8">${html}` }).took,
    copied.html,
  );
  expect(took).toBe(true);
  await expect.poll(() => page.evaluate(() => window.harness.canvas.frames().length)).toBe(4);
  const last = await page.evaluate(async (html) => {
    const { harness } = window;
    harness.session.select(['fb']);
    await harness.pasteFrames(html, { kind: 'center', at: { x: 260, y: 70 } });
    const frame = harness.canvas.frames().at(-1);
    return [frame?.name, frame?.x, frame?.y];
  }, copied.html);
  expect(last).toEqual(['C', 235, 45]);
});

test('CANVAS-IO-017: Edit › Copy and Paste go through the system clipboard', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openHarness(page);
  await threeFrames(page);
  await page.evaluate(() => window.harness.session.select(['fa']));
  await page.evaluate(() => window.harness.run('edit.copy'));
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.clipboard.readText()).includes('asset:pic')),
    )
    .toBe(true);
  await page.evaluate(() => window.harness.run('edit.paste'));
  await expect
    .poll(() => page.evaluate(() => window.harness.canvas.frames().map((f) => f.name)))
    .toEqual(['A', 'B', 'C', 'A']);
});

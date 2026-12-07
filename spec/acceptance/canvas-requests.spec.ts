// The frame runtime's other requests: drops, crops, paths, inspection and snapshots
// (spec/canvas/editing.md CANVAS-EDIT-024, -034, -036; agents.md CANVAS-AGENT-028; CANVAS-IO-004).
import { expect, test, type Page } from '@playwright/test';
import { add, idOf, open, request } from './canvas-harness.ts';

type Rect = { x: number; y: number; width: number; height: number };
type Drop = {
  to: { element: string; place: string };
  line: Rect | null;
  absolute: boolean;
  placements: { element: string; styles: Record<string, string | null>; important?: string[] }[];
};
type Problem = { type: string; element: string | null; detail: string; other?: unknown };
type Inspection = { elements: unknown[]; problems: Problem[]; problemCount: number };

const stored = (page: Page) => page.evaluate(() => window.uoHarness.frameHtml('f1'));
const apply = (page: Page, ops: unknown[]) =>
  page.evaluate((o) => window.uoHarness.apply(o as never[]), ops);
const undo = (page: Page) =>
  page.evaluate(() => (window.uoHarness as unknown as { undo(): void }).undo());

test.describe('CANVAS-EDIT-024 moving layers by dragging', () => {
  test('CANVAS-EDIT-024 the first of three flex items dragged past the third moves after it, in one step', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<div style="display:flex;gap:10px;padding:10px"><p style="margin:0;width:50px">1</p>' +
        '<p style="margin:0;width:50px">2</p><p style="margin:0;width:50px">3</p></div>',
    );
    const first = await idOf(frame, 'p:nth-child(1)');
    const third = await idOf(frame, 'p:nth-child(3)');
    const box = await frame.locator('p:nth-child(3)').boundingBox();
    const reply = await request<{ drop: Drop }>(page, 'f1', 'uo:move-target', {
      elements: [first],
      x: (box?.x ?? 0) + (box?.width ?? 0) + 4,
      y: (box?.y ?? 0) + 5,
    });
    expect(reply.drop.to).toEqual({ element: third, place: 'after' });
    expect(reply.drop.placements).toEqual([
      { element: first, styles: { translate: null, order: null } },
    ]);
    const before = await stored(page);
    const ops = [
      { type: 'moveElements', frame: 'f1', elements: [first], to: reply.drop.to },
      ...reply.drop.placements.map((p) => ({
        type: 'setStyle',
        frame: 'f1',
        element: p.element,
        styles: p.styles,
      })),
    ];
    expect(await apply(page, ops)).toBe(true);
    expect(await stored(page)).toMatch(/>2<\/p>.*>3<\/p>.*>1<\/p>/);
    await undo(page);
    expect(await stored(page)).toBe(before);
  });

  test('CANVAS-EDIT-024 a div dragged over a p shows no drop inside the p', async ({ page }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<body style="margin:0"><div style="width:40px;height:20px;background:#ccc"></div>' +
        '<p style="margin:0;height:60px">Some text</p></body>',
    );
    const div = await idOf(frame, 'div');
    const p = await idOf(frame, 'p');
    const reply = await request<{ drop?: Drop }>(page, 'f1', 'uo:move-target', {
      elements: [div],
      x: 20,
      y: 50,
    });
    const to = reply.drop?.to;
    expect(to && to.element === p && (to.place === 'first' || to.place === 'last')).toBeFalsy();
  });
});

const PICTURE =
  '<img id="i" style="width:100px;height:100px;object-fit:cover"><script>' +
  'const c = document.createElement("canvas"); c.width = 200; c.height = 100;' +
  'c.getContext("2d").fillRect(0, 0, 200, 100); document.getElementById("i").src = c.toDataURL();</script>';

test.describe('CANVAS-EDIT-034 cropping', () => {
  test('CANVAS-EDIT-034 panning a cover image to its left edge writes object-position 0% 50%', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', PICTURE);
    await expect
      .poll(() => frame.locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBe(200);
    const id = await idOf(frame, 'img');
    const begun = await request<{ start: { picture: Rect } }>(page, 'f1', 'uo:crop', {
      element: id,
      phase: 'begin',
    });
    expect(begun.start.picture).toEqual({ x: -50, y: 0, width: 200, height: 100 });
    expect(await frame.locator('img').getAttribute('data-uo-rt-crop-hidden')).toBe('');
    const done = await request<{ ops: { styles: Record<string, string> }[] }>(
      page,
      'f1',
      'uo:crop',
      {
        element: id,
        phase: 'commit',
        crop: { picture: { x: 0, y: 0, width: 200, height: 100 } },
      },
    );
    expect(done.ops[0]?.styles).toEqual({ 'object-position': '0% 50%', 'object-view-box': 'none' });
    expect(await frame.locator('img').getAttribute('data-uo-rt-crop-hidden')).toBeNull();
  });

  test('CANVAS-EDIT-034 Escape leaves the element unchanged', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', PICTURE);
    await expect
      .poll(() => frame.locator('img').evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBe(200);
    const id = await idOf(frame, 'img');
    const before = await frame.locator('img').evaluate((el) => el.outerHTML);
    await request(page, 'f1', 'uo:crop', { element: id, phase: 'begin' });
    const reply = await request(page, 'f1', 'uo:crop', { element: id, phase: 'cancel' });
    expect(reply).toEqual({});
    expect(await frame.locator('img').evaluate((el) => el.outerHTML)).toBe(before);
  });
});

test.describe('CANVAS-EDIT-036 the path editor', () => {
  test('CANVAS-EDIT-036 a drawn path gives its matrices and is hidden while edited', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<svg data-uo-drawing="path" viewBox="0 0 100 50" preserveAspectRatio="none" ' +
        'style="position:absolute;left:10px;top:20px;width:200px;height:100px">' +
        '<path d="M0 0 L100 50" stroke="#000" stroke-width="2" fill="none"/></svg>',
    );
    const id = await idOf(frame, 'svg');
    const info = await request<{
      d: string;
      screenMatrix: number[];
      layoutMatrix: number[];
      paint: unknown;
    }>(page, 'f1', 'uo:path', { element: id, editing: true });
    expect(info.d).toBe('M0 0 L100 50');
    expect(info.screenMatrix).toEqual([2, 0, 0, 2, 10, 20]);
    expect(info.layoutMatrix).toEqual([2, 0, 0, 2, 0, 0]);
    expect(info.paint).toEqual({
      stroke: 'rgb(0, 0, 0)',
      strokeWidth: 2,
      fill: 'none',
      scalingStroke: true,
    });
    await expect(frame.locator('svg')).toHaveCSS('visibility', 'hidden');
    await request(page, 'f1', 'uo:path', { element: id, editing: false });
    await expect(frame.locator('svg')).toHaveCSS('visibility', 'visible');
  });
});

/** An absolutely placed 40 × 20 label. */
function label(x: number, y: number, text: string): string {
  return `<div style="position:absolute;left:${x}px;top:${y}px;width:40px;height:20px;line-height:20px;font-size:12px">${text}</div>`;
}

test.describe('CANVAS-AGENT-028 the browser inspection protocol', () => {
  test('CANVAS-AGENT-028 a heading 40 px past the right edge is one off-frame problem', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<body style="margin:0"><h1 style="position:absolute;left:340px;top:0;width:100px;margin:0">Title</h1></body>',
    );
    const h1 = await idOf(frame, 'h1');
    const result = await request<Inspection>(page, 'f1', 'uo:inspect-frame');
    const off = result.problems.filter((p) => p.type === 'off-frame');
    expect(off).toEqual([
      expect.objectContaining({ element: h1, detail: '40px past the right edge' }),
    ]);
  });

  test('CANVAS-AGENT-028 a section ending 300 px below the frame is one problem naming its first leaf', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<body style="margin:0"><section style="position:absolute;top:400px;left:0;width:200px">' +
        '<p style="margin:0;height:100px">One</p><p style="margin:0;height:100px">Two</p></section></body>',
    );
    const first = await idOf(frame, 'p');
    const result = await request<Inspection>(page, 'f1', 'uo:inspect-frame');
    expect(result.problems).toEqual([
      expect.objectContaining({
        type: 'off-frame',
        element: first,
        detail:
          "content runs 300px below the frame's 300px height (2 elements, from this one down)",
      }),
    ]);
  });

  test('CANVAS-AGENT-028 labels overlapping by 20 × 10 px are one overlap; a 3 × 3 touch is none', async ({
    page,
  }) => {
    await open(page);
    await add(
      page,
      'f1',
      `<body style="margin:0">${label(10, 10, 'A')}${label(30, 20, 'B')}</body>`,
    );
    const overlapping = await request<Inspection>(page, 'f1', 'uo:inspect-frame');
    expect(overlapping.problems.map((p) => [p.type, p.detail])).toEqual([
      ['overlap', 'overlaps div "B" by 20×10px'],
    ]);
    await add(
      page,
      'f2',
      `<body style="margin:0">${label(10, 10, 'A')}${label(47, 27, 'B')}</body>`,
    );
    const touching = await request<Inspection>(page, 'f2', 'uo:inspect-frame');
    expect(touching.problems).toEqual([]);
  });

  test('CANVAS-AGENT-028 selectors give at most 20 matches and no outline', async ({ page }) => {
    await open(page);
    const cards = Array.from({ length: 30 }, (_, i) => `<div class="card">Card ${i}</div>`).join(
      '',
    );
    await add(page, 'f1', cards);
    const result = await request<Inspection>(page, 'f1', 'uo:inspect-frame', {
      selectors: ['.card'],
    });
    expect(result.elements).toHaveLength(20);
  });
});

test.describe('CANVAS-IO-004 the export document', () => {
  test('CANVAS-IO-004 a snapshot has no scripts or ids, and a canvas as an image', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<p>Hi</p><canvas width="10" height="10"></canvas><script>' +
        'document.querySelector("canvas").getContext("2d").fillRect(0, 0, 10, 10);</script>',
    );
    const id = await idOf(frame, 'p');
    const shot = await request<{ html: string; width: number; height: number; rect: Rect }>(
      page,
      'f1',
      'uo:snapshot',
      {
        element: id,
      },
    );
    expect(shot.html).not.toContain('<script');
    expect(shot.html).not.toContain('data-uo-');
    expect(shot.html).toMatch(/<img [^>]*src="data:image\/png/);
    expect([shot.width, shot.height]).toEqual([400, 300]);
    expect(shot.rect.width).toBeGreaterThan(0);
  });
});

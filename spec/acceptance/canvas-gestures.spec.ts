// Gestures and commands on the stage (spec/canvas/editing.md CANVAS-EDIT-022 … -025, -031,
// -032, -044): grips and their snapping, drags out of a frame and onto guides, drawing into a
// frame, text actions, find and replace across frames, and the shortcuts, in the app.
import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test';

import { addFrame, canvasWith, clickIn, layerRow } from './canvas-edit-fixture.ts';

/** Replace: ⌥⌘F on a Mac, Ctrl+H elsewhere (CANVAS-STAGE-028). */
const REPLACE_KEY = process.platform === 'darwin' ? 'Meta+Alt+KeyF' : 'Control+h';

const design = (page: Page) => page.getByRole('tabpanel', { name: 'Design' });
const stage = (page: Page) => page.getByRole('region', { name: 'Stage' });

async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error('no box');
  return box;
}

/** Sets the zoom through the status bar's percentage. */
async function zoomTo(page: Page, percent: number) {
  const field = page.getByRole('textbox', { name: 'Zoom percentage' });
  await field.click();
  await field.fill(String(percent));
  await field.press('Enter');
}

/** Drags from a point by an offset, in steps, with keys held from after the drag starts. */
async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  hold: string[] = [],
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 });
  for (const key of hold) await page.keyboard.down(key);
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  for (const key of hold) await page.keyboard.up(key);
}

/** The centre of a grip of the picked element. */
async function grip(page: Page, at: string) {
  const b = await boxOf(page.locator(`.cv-ed-grips [data-at="${at}"]:not(.cv-ed-rotate)`));
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Turns the rulers on and drags a vertical guide out of the left ruler to a client x. */
async function verticalGuide(page: Page, x: number) {
  await stage(page).focus();
  await page.keyboard.press('Shift+r');
  const ruler = await boxOf(page.locator('.cv-ruler-left'));
  await page.mouse.move(ruler.x + ruler.width / 2, ruler.y + 200);
  await page.mouse.down();
  await page.mouse.move(ruler.x + 40, ruler.y + 200, { steps: 3 });
  await page.mouse.move(x, ruler.y + 200, { steps: 6 });
  await page.mouse.up();
}

const cssPx = (frame: FrameLocator, selector: string, property: string) =>
  frame
    .locator(selector)
    .evaluate((el, p) => parseFloat(getComputedStyle(el).getPropertyValue(p)), property);

const BOXES =
  '<div class="a" style="position:absolute;left:20px;top:40px;width:100px;height:60px;background:#ccc"></div>' +
  '<div class="b" style="position:absolute;left:220px;top:200px;width:60px;height:60px;background:#999"></div>';

test.describe('CANVAS-EDIT gestures', () => {
  test('CANVAS-EDIT-022 the east edge of a 100 px img dragged 50 screen px at zoom 2 writes width 125px', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<img class="i" style="position:absolute;left:150px;top:150px;width:100px;height:50px;background:#7719aa" alt="">',
    );
    await clickIn(page, frame, 'img.i');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await zoomTo(page, 200);
    await expect.poll(async () => (await boxOf(frame.locator('img.i'))).width).toBeCloseTo(200, 0);
    const e = await grip(page, 'e');
    await drag(page, e, { x: e.x + 50, y: e.y });
    await expect(frame.locator('img.i')).toHaveCSS('width', '125px');
  });

  test('CANVAS-EDIT-022 a locked element shows no grips', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="a" style="width:100px;height:60px;background:#ccc"></div>' +
        '<div class="l" data-uo-locked="true" style="width:100px;height:60px;background:#999"></div>',
    );
    await clickIn(page, frame, '.a');
    await expect(page.locator('.cv-ed-grips')).toHaveCount(1);
    await layerRow(page, 'div .l').click();
    await expect(layerRow(page, 'div .l')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await expect(page.locator('.cv-ed-grips')).toHaveCount(0);
  });

  test('CANVAS-EDIT-022 a content box with padding and border grows by the drag alone', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="p" style="position:absolute;left:40px;top:40px;width:100px;height:60px;padding:20px;border:5px solid #000;background:#ccc"></div>',
    );
    await clickIn(page, frame, '.p');
    const e = await grip(page, 'e');
    await drag(page, e, { x: e.x + 30, y: e.y });
    await expect(frame.locator('.p')).toHaveCSS('width', '130px');
    await expect(frame.locator('.p')).toHaveCSS('height', '60px');
  });

  test('CANVAS-EDIT-022 a child of a scale(2) box grows by the drag divided by the scale', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div style="position:absolute;left:0;top:0;transform:scale(2);transform-origin:0 0">' +
        '<div class="s" style="width:100px;height:50px;background:#ccc"></div></div>',
    );
    await clickIn(page, frame, '.s');
    const e = await grip(page, 'e');
    await drag(page, e, { x: e.x + 40, y: e.y });
    await expect(frame.locator('.s')).toHaveCSS('width', '120px');
  });

  test('CANVAS-EDIT-022 Shift-dragging a corner of a 200 × 100 box keeps 2:1', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="r" style="position:absolute;left:40px;top:40px;width:200px;height:100px;background:#ccc"></div>',
    );
    await clickIn(page, frame, '.r');
    const se = await grip(page, 'se');
    await drag(page, se, { x: se.x + 60, y: se.y + 10 }, ['Shift']);
    await expect.poll(() => cssPx(frame, '.r', 'width')).not.toBe(200);
    const w = await cssPx(frame, '.r', 'width');
    const h = await cssPx(frame, '.r', 'height');
    expect(Math.abs(w - 2 * h)).toBeLessThanOrEqual(1);
  });

  test('CANVAS-EDIT-022 an edge snaps to a sibling edge, and Option frees it', async ({ page }) => {
    const { frame } = await canvasWith(page, BOXES);
    await clickIn(page, frame, '.a');
    const target = await boxOf(frame.locator('.b'));
    let e = await grip(page, 'e');
    await drag(page, e, { x: target.x - 3, y: e.y });
    // The right edge lands on .b's left edge: 220 − 20.
    await expect(frame.locator('.a')).toHaveCSS('width', '200px');
    await stage(page).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(frame.locator('.a')).toHaveCSS('width', '100px');
    await clickIn(page, frame, '.a');
    e = await grip(page, 'e');
    await drag(page, e, { x: target.x - 3, y: e.y }, ['Alt']);
    await expect.poll(() => cssPx(frame, '.a', 'width')).not.toBe(100);
    expect(await cssPx(frame, '.a', 'width')).not.toBe(200);
  });

  test('CANVAS-EDIT-022 an edge snaps to a ruler guide', async ({ page }) => {
    const { frame } = await canvasWith(page, BOXES);
    const a = await boxOf(frame.locator('.a'));
    const at = Math.round(a.x + a.width + 150);
    await verticalGuide(page, at);
    await clickIn(page, frame, '.a');
    const e = await grip(page, 'e');
    await drag(page, e, { x: at - 4, y: e.y });
    await expect
      .poll(async () => {
        const now = await boxOf(frame.locator('.a'));
        return Math.abs(now.x + now.width - at);
      })
      .toBeLessThanOrEqual(1);
  });

  test('CANVAS-EDIT-003 the pick outline follows its element when the frame scrolls', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="tall" style="height:2000px"><p class="p" style="margin:120px 0 0 40px;width:100px">Text</p></div>',
    );
    await clickIn(page, frame, '.p');
    const outline = page.locator('.cv-ed-picked');
    await expect(outline).toHaveCount(1);
    await frame.locator('body').evaluate(() => window.scrollTo(0, 80));
    const p = await boxOf(frame.locator('.p'));
    await expect.poll(async () => (await boxOf(outline)).y).toBeCloseTo(p.y, 0);
  });

  test('CANVAS-EDIT-024 a press and drag at once on an unpicked box moves it', async ({ page }) => {
    const { frame } = await canvasWith(page, BOXES);
    await expect(page.locator('.cv-ed-picked')).toHaveCount(0);
    const a = await boxOf(frame.locator('.a'));
    const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
    // The moves go out with the press, before its hit is answered.
    await page.mouse.move(from.x, from.y);
    await Promise.all([
      page.mouse.down(),
      page.mouse.move(from.x + 20, from.y + 15),
      page.mouse.move(from.x + 40, from.y + 30),
    ]);
    await page.mouse.up();
    await expect.poll(async () => (await boxOf(frame.locator('.a'))).x).toBeCloseTo(a.x + 40, 0);
    expect((await boxOf(frame.locator('.a'))).y).toBeCloseTo(a.y + 30, 0);
  });

  test('CANVAS-EDIT-024 a box dragged in a turned frame follows the pointer', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="a" style="position:absolute;left:100px;top:100px;width:60px;height:60px;background:#ccc"></div>',
    );
    const turn = page.getByRole('tabpanel', { name: 'Design' }).getByRole('textbox', {
      name: 'Rotation',
      exact: true,
    });
    await turn.fill('90');
    await turn.press('Enter');
    await expect(page.locator('.cv-frame').first()).toHaveAttribute('style', /rotate\(90deg\)/);
    await clickIn(page, frame, '.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    const a = await boxOf(frame.locator('.a'));
    const from = { x: a.x + a.width / 2 + 12, y: a.y + a.height / 2 + 8 };
    await drag(page, from, { x: from.x + 40, y: from.y });
    await expect.poll(async () => (await boxOf(frame.locator('.a'))).x).toBeCloseTo(a.x + 40, 0);
    expect((await boxOf(frame.locator('.a'))).y).toBeCloseTo(a.y, 0);
  });

  test('CANVAS-EDIT-024 a drop of a pick holding a locked layer moves the others and leaves it', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div style="display:flex;flex-direction:column;gap:8px;padding:12px;width:200px">' +
        '<p class="a" style="margin:0;height:30px;background:#ccc">A</p>' +
        '<p class="b" data-uo-locked="true" style="margin:0;height:30px;background:#999">B</p>' +
        '<p class="c" style="margin:0;height:30px;background:#666">C</p></div>',
    );
    // The layers panel picks a locked layer too.
    await clickIn(page, frame, '.a');
    await layerRow(page, 'B .b').click({ modifiers: ['ControlOrMeta'] });
    await expect(page.locator('.cv-ed-picked')).toHaveCount(2);
    const a = await boxOf(frame.locator('.a'));
    const c = await boxOf(frame.locator('.c'));
    const from = { x: a.x + a.width / 2 + 12, y: a.y + a.height / 2 + 8 };
    await drag(page, from, { x: from.x, y: c.y + c.height - 4 });
    const order = () =>
      frame.locator('p').evaluateAll((ps) => ps.map((p) => p.textContent).join(''));
    await expect.poll(order).toBe('BCA');
  });

  test('CANVAS-EDIT-024 a box dragged into another frame lands where it was let go', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="a" style="position:absolute;left:40px;top:40px;width:60px;height:60px;background:#ccc"></div>',
    );
    const other = await addFrame(
      page,
      '<div class="home" style="position:absolute;left:10px;top:10px;width:30px;height:30px;background:#999"></div>',
      { x: 760, y: 120 },
      { x: 1000, y: 320 },
    );
    // A press on the bare first frame selects it; the next picks the box.
    const body = await boxOf(frame.locator('body'));
    await page.mouse.click(body.x + 300, body.y + 300);
    await expect(page.getByRole('treeitem', { name: /Frame 1$/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await clickIn(page, frame, '.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    const a = await boxOf(frame.locator('.a'));
    const home = await boxOf(other.frame.locator('.home'));
    const from = { x: a.x + a.width / 2 + 12, y: a.y + a.height / 2 + 8 };
    // Let go so that the box's corner is 50, 60 px into the other frame's corner.
    const to = { x: home.x - 10 + 50 + (from.x - a.x), y: home.y - 10 + 60 + (from.y - a.y) };
    await drag(page, from, to);
    const moved = other.frame.locator('.a');
    await expect(moved).toHaveCount(1);
    await expect(frame.locator('.a')).toHaveCount(0);
    await expect(moved).toHaveCSS('left', '50px');
    await expect(moved).toHaveCSS('top', '60px');
  });

  test('CANVAS-EDIT-036 a saved path keeps its place and stroke width, its own transform applied once', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<svg data-uo-drawing="path" viewBox="0 0 100 50" preserveAspectRatio="none" ' +
        'style="position:absolute;left:40px;top:40px;width:200px;height:100px;overflow:visible">' +
        '<path transform="translate(10 0)" d="M0 10 L50 40 L90 10" stroke="#000" stroke-width="2" fill="none"/></svg>',
    );
    // The first point on screen, and the stroke as drawn (its width times the user-space scale).
    const shown = () =>
      frame.locator('path').evaluate((path: SVGPathElement) => {
        const m = path.getScreenCTM();
        const p = new DOMPoint(0, 10);
        const first = path.getPointAtLength(0);
        const at = m ? new DOMPoint(first.x, first.y).matrixTransform(m) : p;
        const scale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
        return {
          x: Math.round(at.x),
          y: Math.round(at.y),
          stroke: Math.round(parseFloat(getComputedStyle(path).strokeWidth) * scale * 100) / 100,
        };
      });
    const before = await shown();
    await clickIn(page, frame, 'svg');
    await clickIn(page, frame, 'svg', { clickCount: 2 });
    const anchors = page.locator('.cv-ed-path-anchor');
    await expect(anchors).toHaveCount(3);
    const middle = await boxOf(anchors.nth(1));
    await drag(
      page,
      { x: middle.x + middle.width / 2, y: middle.y + middle.height / 2 },
      { x: middle.x + middle.width / 2, y: middle.y + middle.height / 2 + 20 },
    );
    await page.keyboard.press('Enter');
    await expect(anchors).toHaveCount(0);
    await expect(frame.locator('path')).not.toHaveAttribute('transform', /.*/);
    await expect(frame.locator('svg')).not.toHaveAttribute('viewBox', '0 0 100 50');
    expect(await shown()).toEqual(before);
  });

  test('CANVAS-STAGE-008 a text placed by a click hugs its text; a dragged one keeps its box', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<div style="height:300px"></div>');
    const body = await boxOf(frame.locator('body'));
    const tools = page.getByRole('toolbar', { name: 'Tools' });
    await tools.getByRole('button', { name: 'Text', exact: true }).click();
    await page.mouse.click(body.x + 40, body.y + 40);
    const text = frame.locator('p[data-uo-drawing="text"]');
    await expect(text).toBeFocused();
    await page.keyboard.type('Hi');
    await expect(text).toHaveText('Hi');
    const small = await boxOf(text);
    expect(small.width).toBeLessThan(60);
    await page.keyboard.type(' there, a longer line');
    await expect.poll(async () => (await boxOf(text)).width).toBeGreaterThan(small.width + 100);
    await page.keyboard.press('Escape');
    await tools.getByRole('button', { name: 'Text', exact: true }).click();
    await page.mouse.move(body.x + 40, body.y + 150);
    await page.mouse.down();
    await page.mouse.move(body.x + 140, body.y + 180, { steps: 4 });
    await page.mouse.move(body.x + 240, body.y + 210, { steps: 4 });
    await page.mouse.up();
    await expect(text.nth(1)).toHaveCSS('width', '200px');
  });

  test('CANVAS-EDIT-036 a press on the panels leaves the path editor, keeping the change', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<svg data-uo-drawing="path" viewBox="0 0 100 50" preserveAspectRatio="none" ' +
        'style="position:absolute;left:40px;top:40px;width:200px;height:100px;overflow:visible">' +
        '<path d="M0 10 L50 40 L90 10" stroke="#000" stroke-width="2" fill="none"/></svg>',
    );
    await clickIn(page, frame, 'svg');
    await clickIn(page, frame, 'svg', { clickCount: 2 });
    const anchors = page.locator('.cv-ed-path-anchor');
    await expect(anchors).toHaveCount(3);
    const before = await frame.locator('path').getAttribute('d');
    const middle = await boxOf(anchors.nth(1));
    await drag(
      page,
      { x: middle.x + middle.width / 2, y: middle.y + middle.height / 2 },
      { x: middle.x + middle.width / 2, y: middle.y + middle.height / 2 + 20 },
    );
    await page.getByRole('tab', { name: 'Layers' }).click();
    await expect(anchors).toHaveCount(0);
    await expect(frame.locator('path')).not.toHaveAttribute('d', before ?? '');
  });

  test('CANVAS-EDIT-034 a press on the panels leaves the crop editor', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<img class="pic" style="position:absolute;left:40px;top:40px;width:100px;height:100px;object-fit:cover"><script>' +
        'const c = document.createElement("canvas"); c.width = 200; c.height = 100;' +
        'c.getContext("2d").fillRect(0, 0, 200, 100); document.querySelector(".pic").src = c.toDataURL();</script>',
    );
    await expect
      .poll(() => frame.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBe(200);
    await clickIn(page, frame, 'img');
    await clickIn(page, frame, 'img', { clickCount: 2 });
    const crop = page.getByRole('group', { name: 'Crop' });
    await expect(crop).toBeVisible();
    await page.getByRole('tab', { name: 'Layers' }).click();
    await expect(crop).toHaveCount(0);
  });

  test('CANVAS-EDIT-024 Ctrl snaps a dragged box to a ruler guide', async ({ page }) => {
    const { frame } = await canvasWith(page, BOXES);
    const a = await boxOf(frame.locator('.a'));
    const at = Math.round(a.x + 160);
    await verticalGuide(page, at);
    await clickIn(page, frame, '.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    const from = { x: a.x + a.width / 2 + 12, y: a.y + a.height / 2 + 8 };
    // The left edge is let go 4 px short of the guide.
    await drag(page, from, { x: from.x + (at - a.x) - 4, y: from.y + 20 }, ['Control']);
    await expect
      .poll(async () => Math.abs((await boxOf(frame.locator('.a'))).x - at))
      .toBeLessThanOrEqual(1);
  });

  test('CANVAS-EDIT-024 dragging a box out of its frame onto the page makes a standalone frame', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, BOXES);
    await clickIn(page, frame, '.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    const a = await boxOf(frame.locator('.a'));
    const host = await boxOf(page.locator('.cv-frame').first());
    const from = { x: a.x + a.width / 2 + 12, y: a.y + a.height / 2 + 8 };
    await drag(page, from, { x: host.x + host.width + 120, y: from.y });
    await expect(page.locator('.cv-frame')).toHaveCount(2);
    await expect(page.locator('.cv-frame[data-standalone]')).toHaveCount(1);
    await expect(frame.locator('.a')).toHaveCount(0);
    await expect(page.frameLocator('.cv-frame[data-standalone] iframe').locator('.a')).toHaveCount(
      1,
    );
    await stage(page).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('.cv-frame')).toHaveCount(1);
    await expect(frame.locator('.a')).toHaveCount(1);
  });

  test('CANVAS-EDIT-024 Option-dragging leaves the original and adds a copy, in one step', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, BOXES);
    await clickIn(page, frame, '.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    const a = await boxOf(frame.locator('.a'));
    const from = { x: a.x + a.width / 2 + 12, y: a.y + a.height / 2 + 8 };
    await page.keyboard.down('Alt');
    await drag(page, from, { x: from.x + 40, y: from.y + 120 });
    await page.keyboard.up('Alt');
    await expect(frame.locator('.a')).toHaveCount(2);
    await stage(page).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(frame.locator('.a')).toHaveCount(1);
    await expect(frame.locator('.a')).toHaveCSS('left', '20px');
  });

  test('CANVAS-EDIT-025 a rectangle drawn from (10, 10) to (110, 60) goes into the frame', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p style="margin:0">Body</p>');
    await zoomTo(page, 100);
    const body = await boxOf(frame.locator('body'));
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.move(body.x + 10, body.y + 10);
    await page.mouse.down();
    await page.mouse.move(body.x + 60, body.y + 40, { steps: 4 });
    await page.mouse.move(body.x + 110, body.y + 60, { steps: 4 });
    await page.mouse.up();
    const rect = frame.locator('div[data-uo-drawing="rectangle"]');
    await expect(rect).toHaveCount(1);
    await expect(rect).toHaveAttribute(
      'style',
      /left: 10px; top: 10px; width: 100px; height: 50px;/,
    );
    await expect(page.locator('.cv-frame')).toHaveCount(1);
  });

  test('CANVAS-EDIT-031 Shift+Cmd+. three times on 16 px text gives 19 px in one undo step', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="t" style="font-size:16px">Words</p>');
    await clickIn(page, frame, 'p.t');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('ControlOrMeta+Shift+Period');
      await expect(frame.locator('p.t')).toHaveCSS('font-size', `${17 + i}px`);
    }
    await page.keyboard.press('ControlOrMeta+z');
    await expect(frame.locator('p.t')).toHaveCSS('font-size', '16px');
  });

  test('CANVAS-EDIT-032 Replace all over two frames is one step and leaves a locked button', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<p class="t">Log in</p><button class="locked">Log in</button>',
    );
    const first = (await page.locator('.cv-frame').first().getAttribute('data-frame')) ?? '';
    const other = await addFrame(
      page,
      '<p class="t">Log in</p>',
      { x: 760, y: 120 },
      { x: 1000, y: 320 },
    );
    await page.locator(`[data-row="${first}"]`).click();
    await clickIn(page, frame, 'button.locked');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+l');
    await page.keyboard.press('Escape');
    await stage(page).focus();
    await page.keyboard.press(REPLACE_KEY);
    const dialog = page.getByRole('dialog', { name: 'Find and Replace' });
    await dialog.getByRole('textbox', { name: 'Find what' }).fill('Log in');
    await dialog.getByRole('textbox', { name: 'Replace with' }).fill('Sign in');
    await dialog.getByRole('button', { name: 'Replace All' }).click();
    await expect(frame.locator('p.t')).toHaveText('Sign in');
    await expect(other.frame.locator('p.t')).toHaveText('Sign in');
    await expect(frame.locator('button.locked')).toHaveText('Log in');
    await dialog.getByRole('button', { name: 'Close' }).first().click();
    await stage(page).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(frame.locator('p.t')).toHaveText('Log in');
    await expect(other.frame.locator('p.t')).toHaveText('Log in');
  });

  test('CANVAS-STAGE-028 Find and Replace: Within is a panel select; Cancel is the quiet button', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">Log in</p>');
    await stage(page).focus();
    await page.keyboard.press(REPLACE_KEY);
    const dialog = page.getByRole('dialog', { name: 'Find and Replace' });
    const within = dialog.getByRole('combobox', { name: 'Within' });
    // The panels' select draws its own chevron, not the system's.
    await expect(within).toHaveCSS('appearance', 'none');
    await expect(within).toHaveValue('page');
    await within.selectOption('canvas');
    await expect(within).toHaveValue('canvas');
    await expect(dialog.getByRole('button', { name: 'OK' })).toHaveClass(/primary/);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).not.toHaveClass(/primary/);
    await dialog.getByRole('textbox', { name: 'Find what' }).fill('Log');
    await dialog.getByRole('button', { name: 'Find Next' }).click();
    await expect(dialog.getByRole('status')).toHaveText('1 of 1 results');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(frame.locator('p.a')).toHaveText('Log in');
  });

  test('CANVAS-EDIT-044 a chord works from the stage and from inside the frame', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p><p class="b">Two</p>');
    await clickIn(page, frame, 'p.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await stage(page).focus();
    await page.keyboard.press('ControlOrMeta+d');
    await expect(frame.locator('p.a')).toHaveCount(2);
    // Relayed from the frame (CANVAS-EDIT-007).
    await frame.locator('p.b').press('ControlOrMeta+Shift+h');
    await expect(frame.locator('p.a').last()).toBeHidden();
  });

  test('CANVAS-EDIT-044 in a Design pane field, ] types a bracket and does not restack', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p><p class="b">Two</p>');
    await clickIn(page, frame, 'p.a');
    const field = design(page).getByRole('textbox', { name: 'X', exact: true });
    await field.click();
    await field.press('End');
    await field.press(']');
    await expect(field).toHaveValue(/\]$/);
    await expect(frame.locator('body > p').first()).toHaveClass('a');
  });

  test('CANVAS-EDIT-024 Option-drag onto a flex row drops a copy there and leaves the original', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="row" style="display:flex;gap:8px;padding:8px;width:300px;height:60px;background:#eee">' +
        '<i style="display:block;width:20px;height:20px;background:red"></i></div>' +
        '<b class="x" id="orig" style="display:block;width:40px;height:40px;background:blue;margin-top:40px"></b>',
    );
    await clickIn(page, frame, 'b.x');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    const from = await boxOf(frame.locator('b.x'));
    const row = await boxOf(frame.locator('.row'));
    await drag(
      page,
      { x: from.x + from.width / 2 + 12, y: from.y + from.height / 2 + 8 },
      { x: row.x + 200, y: row.y + row.height / 2 },
      ['Alt'],
    );
    // The copy (its id renamed) is in the row; the original stays where it was.
    await expect(frame.locator('.row > b:not(#orig)')).toHaveCount(1);
    await expect(frame.locator('body > #orig')).toHaveCount(1);
  });
});

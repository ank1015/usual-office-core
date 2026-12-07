// Grouping, frames and auto layout in the app (spec/canvas/editing.md CANVAS-EDIT-038): where
// the wrapper lands, what the layers shed, and that each command is one step.
import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test';

import { canvasWith, clickIn } from './canvas-edit-fixture.ts';

const stage = (page: Page) => page.getByRole('region', { name: 'Stage' });

async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error('no box');
  return box;
}

async function press(page: Page, keys: string) {
  await stage(page).focus();
  await page.keyboard.press(keys);
}

/** Expects each box to be where it was, to the pixel. */
async function stayed(frame: FrameLocator, before: Record<string, { x: number; y: number }>) {
  for (const [selector, at] of Object.entries(before)) {
    await expect.poll(async () => (await boxOf(frame.locator(selector))).x).toBeCloseTo(at.x, 0);
    expect((await boxOf(frame.locator(selector))).y).toBeCloseTo(at.y, 0);
  }
}

async function boxes(frame: FrameLocator, ...selectors: string[]) {
  const out: Record<string, { x: number; y: number }> = {};
  for (const s of selectors) out[s] = await boxOf(frame.locator(s));
  return out;
}

const PADDED =
  '<div class="a" style="position:absolute;left:20px;top:40px;width:60px;height:40px;padding:10px;border:2px solid #000;background:#ccc"></div>' +
  '<div class="b" style="position:absolute;left:150px;top:40px;width:60px;height:40px;padding:10px;border:2px solid #000;background:#999"></div>';

test.describe('CANVAS-EDIT-038 grouping and auto layout', () => {
  test('CANVAS-EDIT-038 Cmd+G puts a pinned group at the border boxes, and nothing moves', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, PADDED);
    const before = await boxes(frame, '.a', '.b');
    await clickIn(page, frame, '.a');
    await clickIn(page, frame, '.b', { shift: true });
    await expect(page.locator('.cv-ed-picked')).toHaveCount(2);
    await press(page, 'ControlOrMeta+g');
    const group = frame.locator('[data-uo-drawing="group"]');
    await expect(group).toHaveCount(1);
    await stayed(frame, before);
    // The border boxes: 60 + 2 × 10 + 2 × 2 = 84 wide each, from 20 to 150 + 84.
    const g = await boxOf(group);
    expect(g.x).toBeCloseTo(before['.a']?.x ?? NaN, 0);
    expect(g.width).toBeCloseTo(150 + 84 - 20, 0);
    expect(g.height).toBeCloseTo(64, 0);
  });

  test('CANVAS-EDIT-038 Shift+A on absolute layers makes a flex canvas group in one step', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, PADDED);
    const before = await boxes(frame, '.a', '.b');
    await clickIn(page, frame, '.b');
    await clickIn(page, frame, '.a', { shift: true });
    await expect(page.locator('.cv-ed-picked')).toHaveCount(2);
    await press(page, 'Shift+A');
    const group = frame.locator('[data-uo-drawing="group"]');
    await expect(group).toHaveCSS('display', 'flex');
    await expect(group).toHaveCSS('flex-direction', 'row');
    await expect(group).toHaveCSS('gap', '46px');
    await expect(group).toHaveCSS('position', 'absolute');
    await expect(frame.locator('.a')).toHaveCSS('position', 'static');
    await expect(frame.locator('.a')).toHaveCSS('flex-shrink', '0');
    await stayed(frame, before);
    await press(page, 'ControlOrMeta+z');
    await expect(group).toHaveCount(0);
    await expect(frame.locator('.a')).toHaveCSS('position', 'absolute');
    await stayed(frame, before);
  });

  test('CANVAS-EDIT-038 ungrouping a flex canvas group leaves each layer where it was', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div data-uo-drawing="group" data-uo-name="Group" style="position:absolute;left:30px;top:50px;display:flex;gap:16px;width:max-content">' +
        '<div class="a" style="width:40px;height:40px;flex-shrink:0;background:#ccc"></div>' +
        '<div class="b" style="width:40px;height:40px;flex-shrink:0;background:#999"></div></div>',
    );
    const before = await boxes(frame, '.a', '.b');
    await clickIn(page, frame, '.b');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await press(page, 'ControlOrMeta+Shift+g');
    await expect(frame.locator('[data-uo-drawing="group"]')).toHaveCount(0);
    await expect(frame.locator('.b')).toHaveCSS('position', 'absolute');
    await expect(frame.locator('.b')).toHaveCSS('flex-shrink', '1');
    await expect(frame.locator('.b')).toHaveCSS('width', '40px');
    await stayed(frame, before);
  });

  test('CANVAS-EDIT-038 Shift+A on blocks wraps them in a Frame that takes their outer margins', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<p class="x" style="margin:12px 0">One</p><p class="y" style="margin:12px 0">Two</p>',
    );
    await clickIn(page, frame, '.x');
    await clickIn(page, frame, '.y', { shift: true });
    await press(page, 'Shift+A');
    const wrapper = frame.locator('[data-uo-name="Frame"]');
    await expect(wrapper).toHaveCSS('display', 'flex');
    await expect(wrapper).toHaveCSS('flex-direction', 'column');
    await expect(wrapper).toHaveCSS('margin-top', '12px');
    await expect(wrapper).toHaveCSS('margin-bottom', '12px');
    await expect(frame.locator('.x')).toHaveCSS('margin-top', '0px');
    await expect(frame.locator('.y')).toHaveCSS('margin-bottom', '0px');
    await press(page, 'ControlOrMeta+z');
    await expect(wrapper).toHaveCount(0);
    await expect(frame.locator('.x')).toHaveCSS('margin-top', '12px');
  });

  test('CANVAS-EDIT-038 Shift+A that cannot wrap changes nothing', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<div style="display:grid;grid-template-columns:1fr 1fr"><p class="x">One</p><p class="y">Two</p></div>',
    );
    await clickIn(page, frame, '.x');
    await clickIn(page, frame, '.y', { shift: true });
    await press(page, 'Shift+A');
    await expect(page.getByText("Can't group inside a grid")).toBeVisible();
    await expect(frame.locator('.x')).toHaveCSS('display', 'block');
    await expect(frame.locator('[data-uo-name]')).toHaveCount(0);
  });
});

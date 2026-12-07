// Shared by the canvas element-editing tests (CANVAS-EDIT): a canvas tab with one frame holding
// some HTML, clicks through the stage into the frame, and the Layers panel's element rows.
import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';

/** A new workbook with a canvas tab holding one frame whose document is `html`. */
export async function canvasWith(page: Page, html: string) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await page.mouse.move(box.x + 200, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, box.y + 300, { steps: 4 });
  await page.mouse.move(box.x + 680, box.y + 520, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(`<!DOCTYPE html><html><head></head><body style="margin:0">${html}</body></html>`);
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const id = await page.locator('.cv-frame').first().getAttribute('data-frame');
  const frame = page.frameLocator(`.cv-frame[data-frame="${id}"] iframe`);
  await expect(frame.locator('body > *').first()).toBeVisible();
  return { stage, frame };
}

/** Clicks the centre of an element inside the frame, through the stage. */
export async function clickIn(
  page: Page,
  frame: FrameLocator,
  selector: string,
  options: { shift?: boolean; clickCount?: number } = {},
) {
  const box = await frame.locator(selector).boundingBox();
  if (!box) throw new Error(`no ${selector}`);
  if (options.shift) await page.keyboard.down('Shift');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    clickCount: options.clickCount ?? 1,
  });
  if (options.shift) await page.keyboard.up('Shift');
}

export const layerRow = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('treeitem', { name });

/** Draws another frame at stage offsets and gives it `html`; returns its id and document. */
export async function addFrame(
  page: Page,
  html: string,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const stage = page.getByRole('region', { name: 'Stage' });
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  const ids = () =>
    page.locator('.cv-frame').evaluateAll((els) => els.map((e) => e.getAttribute('data-frame')));
  const before = await ids();
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + (from.x + to.x) / 2, box.y + (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.cv-frame')).toHaveCount(before.length + 1);
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(`<!DOCTYPE html><html><head></head><body style="margin:0">${html}</body></html>`);
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const id = (await ids()).find((x) => !before.includes(x)) ?? '';
  const frame = page.frameLocator(`.cv-frame[data-frame="${id}"] iframe`);
  await expect(frame.locator('body > *').first()).toBeVisible();
  return { id, frame };
}

/** Drags with the mouse from one element's centre to a point in another, in steps. */
export async function dragTo(page: Page, from: Locator, to: Locator, at = 0.5) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('no box');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 8, { steps: 2 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * at, { steps: 6 });
}

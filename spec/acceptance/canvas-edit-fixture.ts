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
  const frame = page.frameLocator('.cv-frame iframe');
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

// Element editing in the canvas tab (spec/canvas/editing.md CANVAS-EDIT-008 … -045): picking,
// double-click, grips, drags, the text toolbar, the layers panel's element rows, the HTML tab,
// the element commands and the context menu, in the app.
import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test';

/** A new workbook with a canvas tab holding one frame whose document is `html`. */
async function canvasWith(page: Page, html: string) {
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
async function clickIn(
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

const layerRow = (page: Page, name: string | RegExp): Locator =>
  page.getByRole('treeitem', { name });

test.describe('CANVAS-EDIT element editing', () => {
  test('CANVAS-EDIT-008 a click picks the element, Shift+click adds, Tab walks siblings', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<ul style="padding:20px"><li>One</li><li>Two</li><li>Three</li></ul>',
    );
    await clickIn(page, frame, 'li:nth-child(1)');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await expect(layerRow(page, 'One')).toHaveAttribute('aria-selected', 'true');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
    await expect(layerRow(page, 'One')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Tab');
    await expect(layerRow(page, 'Two')).toHaveAttribute('aria-selected', 'true');
    await clickIn(page, frame, 'li:nth-child(3)', { shift: true });
    await expect(page.locator('.cv-ed-picked')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(0);
  });
});

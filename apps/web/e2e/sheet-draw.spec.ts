import { expect, test, type Page } from '@playwright/test';
import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

async function openDraw(page: Page) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
  await page.getByRole('tab', { name: 'Draw', exact: true }).click();
  return page.getByRole('toolbar', { name: 'Draw tools' });
}
async function stroke(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test('[SHEETS-DRAW-001] pen settings, highlighter, selection and native reload', async ({
  page,
}, info) => {
  const tools = await openDraw(page);
  const red = tools.getByRole('button', { name: 'Red pen' });
  await red.click();
  await red.click();
  const options = page.getByRole('dialog', { name: 'Red pen options' });
  const width = options.getByRole('slider', { name: 'Thickness' });
  await width.focus();
  await width.press('End');
  await options
    .getByRole('group', { name: 'Standard Colors' })
    .getByRole('button', { name: '#00b050' })
    .click();
  const cell = await page.getByRole('gridcell', { name: 'D6', exact: true }).boundingBox();
  if (!cell) throw new Error('D6 needs a bounding box');
  const x = cell.x + 10,
    y = cell.y + 8;
  await stroke(page, x, y, 96, 28);
  await expect(red).toHaveAttribute('aria-pressed', 'true');
  const ink = page.getByRole('group', { name: 'Ink 1', exact: true });
  await expect(ink.locator('polyline').first()).toHaveAttribute('stroke', '#00b050');
  await expect(ink.locator('polyline').first()).toHaveAttribute('stroke-width', '10');
  const high = tools.getByRole('button', { name: 'Highlighter' });
  await high.click();
  await stroke(page, x, y + 68, 96, 0);
  await expect(
    page.getByRole('group', { name: 'Ink 2', exact: true }).locator('polyline').first(),
  ).toHaveAttribute('opacity', '0.45');
  await high.click();
  await expect(
    page
      .getByRole('dialog', { name: 'Highlighter options' })
      .getByRole('group', { name: 'Recent Colors' })
      .getByRole('button', { name: '#00b050' }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('draw-tools.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await tools.getByRole('button', { name: 'Select', exact: true }).click();
  await page.mouse.click(x + 48, y + 14);
  await expect(ink.getByRole('button', { name: 'Rotate', exact: true })).toBeVisible();
  await expect(ink.getByRole('button', { name: /^Resize / })).toHaveCount(8);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('status').filter({ hasText: 'Saved to this device' })).toBeVisible();
  await page.reload();
  await expect(ink.locator('polyline').first()).toHaveAttribute('stroke', '#00b050');
  await page.mouse.click(x + 49, y + 14);
  const beforeResize = await ink.boundingBox();
  if (!beforeResize) throw new Error('Ink needs a bounding box');
  const resize = await ink
    .getByRole('button', { name: 'Resize from the bottom right' })
    .boundingBox();
  if (!resize) throw new Error('Ink needs a resize handle');
  await stroke(page, resize.x + resize.width / 2, resize.y + resize.height / 2, 55, 42);
  await expect
    .poll(async () => (await ink.boundingBox())?.width)
    .toBeGreaterThan(beforeResize.width + 40);
  const rotate = await ink.getByRole('button', { name: 'Rotate', exact: true }).boundingBox();
  if (!rotate) throw new Error('Ink needs a rotation handle');
  await stroke(page, rotate.x + rotate.width / 2, rotate.y + rotate.height / 2, 50, 42);
  await expect.poll(() => ink.evaluate((el) => getComputedStyle(el).rotate)).not.toBe('none');
  await page.keyboard.press('Delete');
  await expect(ink).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(ink).toBeVisible();
});

test('[SHEETS-DRAW-001] one eraser drag removes only intersected strokes and undoes once', async ({
  page,
}) => {
  const tools = await openDraw(page);
  await tools.getByRole('button', { name: 'Black pen' }).click();
  const cell = await page.getByRole('gridcell', { name: 'D6', exact: true }).boundingBox();
  if (!cell) throw new Error('D6 needs a bounding box');
  const x = cell.x + 8,
    y = cell.y + 8;
  await stroke(page, x, y, 100, 0);
  await stroke(page, x, y + 40, 100, 0);
  await stroke(page, x + 140, y + 15, 50, 0);
  const strokes = page.getByRole('group', { name: /^Ink \d+$/ });
  await expect(strokes).toHaveCount(3);
  await tools.getByRole('button', { name: 'Eraser' }).click();
  await stroke(page, x + 50, y - 10, 0, 60);
  await expect(strokes).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(tools.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('ControlOrMeta+z');
  await expect(strokes).toHaveCount(3);
  const touch = tools.getByRole('button', { name: 'Draw with Touch' });
  await touch.click();
  await expect(touch).toHaveAttribute('aria-pressed', 'true');
});

test.describe('touch input', () => {
  test.use({ hasTouch: true });
  test('[SHEETS-DRAW-001] finger ink is gated by Draw with Touch and a tap makes a dot', async ({
    page,
  }) => {
    const tools = await openDraw(page);
    await tools.getByRole('button', { name: 'Black pen' }).click();
    const cell = await page.getByRole('gridcell', { name: 'D6', exact: true }).boundingBox();
    if (!cell) throw new Error('D6 needs a bounding box');
    const x = cell.x + 10,
      y = cell.y + 10;
    const ink = page.getByRole('group', { name: 'Ink 1', exact: true });
    await page.touchscreen.tap(x, y);
    await expect(ink).toHaveCount(0);
    await tools.getByRole('button', { name: 'Draw with Touch' }).click();
    await page.touchscreen.tap(x, y);
    await expect(ink).toBeVisible();
    await tools.getByRole('button', { name: 'Select', exact: true }).click();
    await page.mouse.click(x, y);
  });
});

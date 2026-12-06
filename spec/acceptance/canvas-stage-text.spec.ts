// The Text tool inside a frame (spec/canvas/stage.md CANVAS-STAGE-008): the keyboard goes to
// the frame's document, which runs in a process of its own only with site isolation on.
import { expect, test } from '@playwright/test';

test.use({
  viewport: { width: 1512, height: 806 },
  launchOptions: {
    args: [
      '--font-render-hinting=none',
      '--site-per-process',
      '--enable-features=IsolateSandboxedIframes',
    ],
  },
});

test('CANVAS-STAGE-008 a click with Text in a frame types into a new text there', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  const box = await stage.boundingBox();
  if (!box) throw new Error('The stage is not shown');
  const tools = page.getByRole('toolbar', { name: 'Tools' });
  await tools.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 250, { steps: 4 });
  await page.mouse.up();
  await tools.getByRole('button', { name: 'Text', exact: true }).click();
  await page.mouse.click(box.x + 150, box.y + 150);
  const frame = page.frameLocator('.cv-frame iframe');
  const text = frame.locator('p[data-uo-drawing="text"]');
  await expect(text).toBeFocused();
  await page.keyboard.type('Hello canvas');
  await expect(text).toHaveText('Hello canvas');
});

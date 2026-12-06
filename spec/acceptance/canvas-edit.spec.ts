// Element editing in the canvas tab (spec/canvas/editing.md CANVAS-EDIT-008 … -045): picking,
// double-click, grips, drags, the text toolbar, the layers panel's element rows, the HTML tab,
// the element commands and the context menu, in the app.
import { expect, test } from '@playwright/test';

import { canvasWith, clickIn, layerRow } from './canvas-edit-fixture.ts';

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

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

  test('CANVAS-EDIT-009 a double-click on a paragraph starts text editing with the toolbar', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p style="padding:8px">Hello words</p>');
    await clickIn(page, frame, 'p', { clickCount: 2 });
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(1);
    await expect(page.getByRole('toolbar', { name: 'Text formatting' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(0);
  });

  test('CANVAS-EDIT-037 Delete removes the picked element; Mod+D duplicates it', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p><p class="b">Two</p>');
    await clickIn(page, frame, 'p.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+d');
    await expect(frame.locator('p.a')).toHaveCount(2);
    await page.keyboard.press('Backspace');
    await expect(frame.locator('p.a')).toHaveCount(1);
    await expect(frame.locator('p.b')).toHaveCount(1);
  });

  test('CANVAS-EDIT-041 the eye on an element row hides it', async ({ page }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p><p class="b">Two</p>');
    await clickIn(page, frame, 'p.a');
    const row = layerRow(page, 'One');
    await row.hover();
    await row.getByRole('button', { name: 'Hide' }).click();
    await expect(frame.locator('p.a')).toBeHidden();
    await row.getByRole('button', { name: 'Show' }).click();
    await expect(frame.locator('p.a')).toBeVisible();
  });

  test('CANVAS-EDIT-020 a refused HTML edit shows its message and leaves the frame', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p>');
    await clickIn(page, frame, 'p.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.getByRole('tab', { name: 'HTML' }).click();
    const code = page.getByRole('textbox', { name: 'Element HTML' });
    await code.fill('<p class="a"><div>Two</div></p>');
    await code.blur();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(code).toHaveValue('<p class="a"><div>Two</div></p>');
    await expect(frame.locator('p.a')).toHaveText('One');
    await expect(frame.locator('div')).toHaveCount(0);
  });
});

import { expect, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';
import { addDocument, text } from './doc-fixtures.ts';

test("[DOCS-TAB-002] every document tab fits the sheet's single-row ribbon", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await newSheet(page);
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('toolbar')).toBeVisible();
  const card = panel.locator('..');
  const sheet = await card.evaluate((el) => {
    const css = getComputedStyle(el);
    return {
      height: css.height,
      radius: css.borderRadius,
      border: css.border,
      shadow: css.boxShadow,
    };
  });
  await addDocument(page);
  await expect(text(page)).toBeFocused();

  for (const name of [
    'Home',
    'Layout',
    'References',
    'Review',
    'View',
    'Insert',
    'Table Design',
    'Table Layout',
  ]) {
    await page.getByRole('tab', { name, exact: true }).click();
    const toolbar = panel.getByRole('toolbar');
    await expect(toolbar).toBeVisible();
    const more = toolbar.getByRole('button', { name: 'More options' });
    if (name === 'Home') {
      await more.click();
      const menu = page.getByRole('menu', { name: 'More options' });
      await expect(menu.getByRole('menuitem')).toHaveText([
        /Cut/,
        /Copy/,
        'Increase Font Size',
        'Decrease Font Size',
        'Clear All Formatting',
      ]);
      await expect(menu.getByRole('menuitemradio')).toHaveCount(2);
      await expect(
        menu.getByRole('menuitemradio', { name: 'Subscript', exact: true }),
      ).toBeVisible();
      await expect(
        menu.getByRole('menuitemradio', { name: 'Superscript', exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
    } else {
      await expect(more).toBeHidden();
    }
    await expect(card).toHaveCSS('height', sheet.height);
    await expect(card).toHaveCSS('border-radius', sheet.radius);
    await expect(card).toHaveCSS('border', sheet.border);
    await expect(card).toHaveCSS('box-shadow', sheet.shadow);
    // The up/down arrows inside each spinbox share one field on the row.
    await expect
      .poll(
        () =>
          toolbar.evaluate((el) => {
            const row = el.getBoundingClientRect();
            const controls = [...el.querySelectorAll('button, input, select')].filter(
              (control) =>
                control.getClientRects().length > 0 && !control.closest('.doc-layout-stepper'),
            );
            if (controls.length === 0) return ['Empty toolbar'];
            return controls
              .filter((control) => {
                const box = control.getBoundingClientRect();
                const offset = box.top + box.height / 2 - (row.top + row.height / 2);
                return (
                  Math.abs(offset) > 1 ||
                  box.top < row.top ||
                  box.bottom > row.bottom ||
                  box.left < row.left ||
                  box.right > row.right
                );
              })
              .map((control) => control.getAttribute('aria-label') ?? control.tagName);
          }),
        { message: name },
      )
      .toEqual([]);
    if (name === 'Insert') {
      await panel.getByRole('button', { name: 'Table', exact: true }).click();
      await page.getByRole('gridcell', { name: '2 x 2 Table', exact: true }).click();
    }
  }
  const pages = page.getByRole('region', { name: 'Document pages' });
  const slider = page.getByRole('slider', { name: 'Zoom' });
  for (const zoom of ['50', '100', '500']) {
    await slider.fill(zoom);
    await expect(slider).toHaveValue(zoom);
    const bottom = await card.evaluate((el) => el.getBoundingClientRect().bottom);
    // The paper itself is decorative. Its editable text starts inside its margins.
    await expect
      .poll(() =>
        pages
          .locator('.doc-page')
          .first()
          .evaluate((el) => el.getBoundingClientRect().top),
      )
      .toBe(bottom + 20);
  }
});

import { expect, test } from '@playwright/test';

import { newDocument } from './doc-fixtures.ts';
import { text } from './doc-fixtures.ts';

test('[DOCS-TAB-002] every document tab fits the document ribbon row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await newDocument(page);
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('toolbar')).toBeVisible();
  const card = panel.locator('..');
  const documentId = await card.evaluate((el) => {
    const css = getComputedStyle(el);
    return {
      height: css.height,
      radius: css.borderRadius,
      border: css.border,
      shadow: css.boxShadow,
    };
  });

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
    await expect(more).toBeHidden();
    if (name === 'Home') {
      // Word's Font group keeps Subscript, Superscript and Clear Formatting in its "…" menu.
      await toolbar.getByRole('button', { name: 'More Formatting Options', exact: true }).click();
      const menu = page.getByRole('menu', { name: 'More Formatting Options' });
      await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(2);
      for (const item of ['Subscript', 'Superscript'])
        await expect(menu.getByRole('menuitemcheckbox', { name: item, exact: true })).toBeVisible();
      await expect(
        menu.getByRole('menuitem', { name: 'Clear Formatting', exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await expect(card).toHaveCSS('height', documentId.height);
    await expect(card).toHaveCSS('border-radius', documentId.radius);
    await expect(card).toHaveCSS('border', documentId.border);
    await expect(card).toHaveCSS('box-shadow', documentId.shadow);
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
  const zoomBox = page
    .getByRole('group', { name: 'Document status' })
    .getByRole('button', { name: 'Zoom', exact: true });
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  for (const zoom of ['50', '100', '500']) {
    const entry = page.getByRole('combobox', { name: 'Zoom', exact: true });
    await entry.fill(zoom);
    await entry.press('Enter');
    await expect(zoomBox).toHaveText(zoom + '%');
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

// Editing a slide's text in place, the Shape tab and the Design tab (spec/slides/editor.md
// SLIDES-EDIT-007, ribbon.md SLIDES-RIBBON-005 and -009).
import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 862 } });

const slide = (page: Page) => page.getByRole('img', { name: 'Slide', exact: true });
const field = (page: Page) => page.getByRole('textbox', { name: 'Text', exact: true });

async function newPresentation(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Presentation' }).click();
  await expect(slide(page)).toBeVisible();
}

test('SLIDES-EDIT-007, SLIDES-RIBBON-009, SLIDES-RIBBON-005: text typed in place, the Shape tab and themes', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newPresentation(page);
  const box = await slide(page).boundingBox();
  if (!box) throw new Error('The slide is not shown.');

  // A click on the title's prompt puts the caret in it; typing, Enter and the clipboard work.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Plan for 2027');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('draft');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Plan for 2027\ndraft');

  // ⌘B bolds the selection as its own undo step, and the ribbon shows it.
  const bold = page.getByRole('button', { name: 'Bold', exact: true });
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(field(page)).toBeHidden();

  // The selected title brings the Shape tab; a shape style from its gallery applies.
  await page.getByRole('tab', { name: 'Shape', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Change Shape' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Alt Text' })).toBeVisible();
  await expect(page.getByLabel('Shape Width')).toHaveValue(/^\d+\.\d\d"$/);
  await page
    .getByRole('group', { name: 'Shape Styles' })
    .getByRole('button', { name: 'Shape Styles' })
    .click();
  const styles = page.getByRole('menu').getByRole('menuitem');
  await expect(styles).toHaveCount(42);
  await page.getByRole('menuitem', { name: 'Colored Fill - Accent 1', exact: true }).click();
  await expect(styles).toHaveCount(0);

  // Design › Themes: a built-in theme goes on the deck as one undo step.
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  const themes = page.getByRole('group', { name: 'Themes' });
  await themes.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(themes.getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.mouse.click(box.x + 5, box.y + 5);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(themes.getByRole('button', { name: 'Usual', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

// Editing a slide's text in place, the Shape tab, the Design tab's Slide Size, and pasting from
// another app (spec/slides/editor.md SLIDES-EDIT-003, -007 and -012, ribbon.md SLIDES-RIBBON-005
// and -009).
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

test('SLIDES-EDIT-007, SLIDES-RIBBON-009, SLIDES-RIBBON-005: text typed in place, the Shape tab and slide size', async ({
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

  // ⌘J justifies the paragraphs, and Align shows it.
  await page.keyboard.press('ControlOrMeta+j');
  await page.getByRole('button', { name: 'Align', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Justify' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field(page)).toBeHidden();

  // The selected title brings the Shape tab; a shape style from its gallery applies.
  await page.getByRole('tab', { name: 'Shape', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Change Shape' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Alt Text' })).toBeVisible();
  await expect(page.getByLabel('Shape Width')).toHaveValue(/^\d+\.\d\d"$/);
  // Its spin arrow moves the width to the next tenth of an inch, as PowerPoint's does.
  const width = Number.parseFloat(await page.getByLabel('Shape Width').inputValue());
  await page.locator('.sl-size-arrows button').first().click();
  await expect(page.getByLabel('Shape Width')).toHaveValue(
    `${((Math.floor(Math.round(width * 100) / 10 + 1e-6) + 1) / 10).toFixed(2)}"`,
  );
  await page
    .getByRole('group', { name: 'Shape Styles' })
    .getByRole('button', { name: 'Shape Styles' })
    .click();
  const styles = page.getByRole('menu').getByRole('menuitem');
  await expect(styles).toHaveCount(42);
  await page.getByRole('menuitem', { name: 'Colored Fill - Accent 1', exact: true }).click();
  await expect(styles).toHaveCount(0);

  // Design › Slide Size: Standard makes the slide 4:3, as one undo step.
  await page.getByRole('tab', { name: 'Design', exact: true }).click();
  const wide = (await slide(page).boundingBox())?.width ?? 0;
  await page.getByRole('button', { name: 'Slide Size', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Standard (4:3)' }).click();
  await expect.poll(async () => (await slide(page).boundingBox())?.width ?? 0).toBeLessThan(wide);
  await page.mouse.click(box.x + 5, box.y + 5);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await slide(page).boundingBox())?.width ?? 0).toBe(wide);

  // Background › Solid Fill › Red, then Apply to All, each one undo step.
  const corner = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('.sl-thumb canvas');
      const d = c?.getContext('2d')?.getImageData(4, (c?.height ?? 8) - 6, 1, 1).data;
      return d ? `${d[0]},${d[1]},${d[2]}` : '';
    });
  await page.getByRole('button', { name: 'Background', exact: true }).click();
  await page
    .getByRole('menuitem', { name: /Solid Fill/ })
    .first()
    .hover();
  await page.locator('button[aria-label="Red"]').filter({ visible: true }).click();
  await expect.poll(corner).toBe('255,0,0');
  await page.getByRole('button', { name: 'Background', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Apply to All' }).click();
  await page.mouse.click(box.x + 5, box.y + 5);
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(corner).toBe('255,255,255');
  await page.keyboard.press('ControlOrMeta+y');
  await expect.poll(corner).toBe('255,0,0');
  await page.keyboard.press('ControlOrMeta+z');

  // HTML from another app pasted on the slide is a text box; Paste Options › Paste Text Only
  // pastes it again as plain text. Its right-click menu comes with the mini toolbar.
  await page.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob(['<b>Pasted</b> text'], { type: 'text/html' }),
        'text/plain': new Blob(['Pasted text'], { type: 'text/plain' }),
      }),
    ]),
  );
  await page.keyboard.press('ControlOrMeta+v');
  const options = page.getByRole('button', { name: 'Paste Options' });
  await options.click();
  await page.getByRole('menuitemradio', { name: 'Paste Text Only' }).click();
  await expect(options).toBeVisible();
  const pasted = await page.locator('.sl-selection').first().boundingBox();
  if (!pasted) throw new Error('Nothing was pasted.');
  await page.mouse.click(pasted.x + pasted.width / 2, pasted.y + pasted.height / 2, {
    button: 'right',
  });
  await expect(page.getByRole('toolbar', { name: 'Mini toolbar' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'New Comment' })).toBeVisible();

  // Copied, it pastes into another presentation, selected (SLIDES-EDIT-012).
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+c');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Presentation' }).click();
  await expect(page.locator('.sl-selection')).toHaveCount(0);
  await page.getByRole('application', { name: 'Slide editor' }).focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.locator('.sl-selection')).toHaveCount(1);

  // A sheet range's HTML table pastes as a table (SLIDES-TABLE-005).
  await page.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob(
          ['<table><tr><td>Fruit</td><td style="background-color:#ffff00">Price</td></tr></table>'],
          { type: 'text/html' },
        ),
        'text/plain': new Blob(['Fruit\tPrice'], { type: 'text/plain' }),
      }),
    ]),
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByRole('tab', { name: 'Table' })).toBeVisible();
});

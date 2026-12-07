// Text editing in a frame of the app (spec/canvas/editing.md CANVAS-EDIT-027, -045): what is
// typed reaches the engine when the frame goes, and undo while editing holds. The keyboard goes to
// the frame's document, which runs in a process of its own only with site isolation on.
import { expect, test } from '@playwright/test';

import { canvasWith, clickIn } from './canvas-edit-fixture.ts';

test.use({
  launchOptions: {
    args: [
      '--font-render-hinting=none',
      '--site-per-process',
      '--enable-features=IsolateSandboxedIframes',
    ],
  },
});

test.describe('CANVAS-EDIT text editing in the app', () => {
  test('CANVAS-EDIT-027 typing not yet sent is kept when the page changes at once', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p style="padding:8px">Hello</p>');
    await clickIn(page, frame, 'p', { clickCount: 2 });
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(1);
    // The double-click selected the whole text: typing replaces it.
    await frame.locator('p').pressSequentially('Hello world');
    await expect(frame.locator('p')).toHaveText('Hello world');
    // Before the 400 ms pause that sends it: the frame's iframe goes with the page.
    await page.getByRole('button', { name: 'Add Page' }).click();
    const pages = page.getByRole('listbox', { name: 'Pages' }).getByRole('option');
    await expect(pages).toHaveCount(2);
    await pages.first().click();
    await expect(frame.locator('p')).toHaveText('Hello world');
  });

  test('CANVAS-EDIT-045 Edit › Undo while editing text ends the editing and the undo holds', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p style="padding:8px">Hello</p>');
    await clickIn(page, frame, 'p', { clickCount: 2 });
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(1);
    await frame.locator('p').pressSequentially('Typed');
    await expect(frame.locator('p')).toHaveText('Typed');
    const edit = page.getByRole('menubar').getByRole('menuitem', { name: 'Edit' });
    await edit.click();
    await page.getByRole('menuitem', { name: /^Undo/ }).click();
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(0);
    await expect(frame.locator('p')).toHaveText('Hello');
    await edit.click();
    await page.getByRole('menuitem', { name: /^Redo/ }).click();
    await expect(frame.locator('p')).toHaveText('Typed');
  });
});

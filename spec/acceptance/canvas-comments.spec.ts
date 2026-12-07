// Comments in the canvas tab (spec/canvas/comments.md, CANVAS-COMMENT-008 to -013): Comment
// mode's composer, pins, threads and the Comments pane, in the app.
import { expect, test, type FrameLocator, type Page } from '@playwright/test';

/** A new workbook with a canvas tab holding one frame whose body is `html`. */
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

const BUTTON = '<button style="margin:40px;width:120px;height:40px">Buy</button>';

/** In Comment mode, a click on `selector` in the frame and posting `text`. */
async function commentOn(page: Page, frame: FrameLocator, selector: string, text: string) {
  const box = await frame.locator(selector).boundingBox();
  if (!box) throw new Error(`no ${selector}`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const composer = page.getByRole('textbox', { name: 'Comment', exact: true });
  await expect(composer).toBeFocused();
  await composer.fill(text);
  await composer.press('Enter');
}

const pin = (page: Page, text: string) =>
  page.getByRole('button', { name: new RegExp(`^Thread: .*${text}`) });
const rows = (page: Page) => page.getByRole('list', { name: 'Threads' }).getByRole('listitem');

test('CANVAS-COMMENT-008: in Comment mode a click on a button and posting starts a thread on it', async ({
  page,
}) => {
  const { frame } = await canvasWith(page, BUTTON);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  const box = await frame.locator('button').boundingBox();
  if (!box) throw new Error('no button');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const composer = page.getByRole('textbox', { name: 'Comment', exact: true });
  await expect(composer).toHaveAttribute('placeholder', 'Comment on this element…');
  await composer.fill('Too small');
  await composer.press('Enter');
  await expect(pin(page, 'Too small')).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Too small');
  // The pin sits on the button.
  const at = await pin(page, 'Too small').boundingBox();
  if (!at) throw new Error('no pin');
  expect(at.x).toBeGreaterThanOrEqual(box.x - 1);
  expect(at.x).toBeLessThan(box.x + box.width);
  // Escape closes the thread, then returns to Editing.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Thread' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Comment', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // The pin stays while editing.
  await expect(pin(page, 'Too small')).toBeVisible();
});

test('CANVAS-COMMENT-010: a row says when in words, the date in its tooltip, and names the element in its frame', async ({
  page,
}) => {
  const { frame } = await canvasWith(page, BUTTON);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await commentOn(page, frame, 'button', 'Bigger');
  await page.keyboard.press('Escape');
  const row = rows(page).first();
  const time = row.locator('time');
  await expect(time).toHaveText('just now');
  const full = await time.getAttribute('title');
  expect(full).toMatch(/\d/);
  expect(full).not.toBe('just now');
  await expect(row).toContainText('Buy in Frame 1');
});

test('CANVAS-COMMENT-009: resolving removes the pin; Reopen in the pane brings it back', async ({
  page,
}) => {
  const { frame } = await canvasWith(page, BUTTON);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await commentOn(page, frame, 'button', 'Align this');
  const thread = page.getByRole('region', { name: 'Thread' });
  await thread.getByRole('button', { name: 'Resolve' }).click();
  await expect(pin(page, 'Align this')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Filter' }).selectOption('resolved');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Resolved by You');
  await rows(page).first().getByRole('button', { name: 'Reopen' }).click();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Filter' }).selectOption('all');
  await expect(pin(page, 'Align this')).toBeVisible();
});

test('CANVAS-COMMENT-009: dragging a pin from a frame onto the bare page makes it a page thread', async ({
  page,
}) => {
  const { stage, frame } = await canvasWith(page, BUTTON);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await commentOn(page, frame, 'button', 'Move me');
  await page.keyboard.press('Escape');
  await expect(rows(page).first()).toContainText('Frame 1');
  const at = await pin(page, 'Move me').boundingBox();
  const area = await stage.boundingBox();
  if (!at || !area) throw new Error('no pin');
  await page.mouse.move(at.x + 14, at.y + 14);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 14, { steps: 3 });
  await page.mouse.move(area.x + 80, area.y + area.height - 160, { steps: 6 });
  await page.mouse.up();
  await expect(rows(page).first()).toContainText('Page');
  await expect(page.getByRole('region', { name: 'Thread' })).toBeHidden();
});

test('CANVAS-COMMENT-010: the Resolved filter lists only resolved threads; deleting them all is one Undo', async ({
  page,
}) => {
  const { frame } = await canvasWith(
    page,
    `${BUTTON}<p style="margin:40px">Words</p><h2 style="margin:40px">Title</h2>`,
  );
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  for (const [selector, text] of [
    ['button', 'First'],
    ['p', 'Second'],
    ['h2', 'Third'],
  ] as const) {
    await commentOn(page, frame, selector, text);
    await page.keyboard.press('Escape');
  }
  await expect(rows(page)).toHaveCount(3);
  for (const text of ['First', 'Third'])
    await rows(page).filter({ hasText: text }).getByRole('button', { name: 'Resolve' }).click();
  await page.getByRole('combobox', { name: 'Filter' }).selectOption('resolved');
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: 'Second' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Filter' }).selectOption('all');
  await page.getByRole('button', { name: 'Comment Options' }).click();
  await page.getByRole('menuitem', { name: 'Delete all resolved threads' }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(rows(page)).toHaveCount(3);
});

test('CANVAS-COMMENT-009: a reply keeps the focus; Shift+C hides the pins', async ({ page }) => {
  const { frame } = await canvasWith(page, BUTTON);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await commentOn(page, frame, 'button', 'Hello');
  const thread = page.getByRole('region', { name: 'Thread' });
  const replyBox = thread.getByRole('textbox', { name: 'Reply' });
  await replyBox.fill('A reply');
  await replyBox.press('Enter');
  await expect(thread.getByRole('listitem')).toHaveCount(2);
  await expect(replyBox).toBeFocused();
  await expect(replyBox).toHaveValue('');
  await expect(rows(page).first()).toContainText('1 reply');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+C');
  await expect(pin(page, 'Hello')).toHaveCount(0);
  await page.keyboard.press('Shift+C');
  await expect(pin(page, 'Hello')).toBeVisible();
});

test('CANVAS-COMMENT-012: a copied link to a thread opens the canvas with the thread open', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { frame } = await canvasWith(page, BUTTON);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await commentOn(page, frame, 'button', 'Linked');
  const thread = page.getByRole('region', { name: 'Thread' });
  await thread.getByRole('button', { name: 'Thread Options' }).click();
  await page.getByRole('menuitem', { name: 'Copy Link to Comment' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/[?&]comment=/);
  await page.goto('about:blank');
  await page.goto(link);
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Thread' })).toContainText('Linked');
  expect(page.url()).not.toMatch(/comment=/);
});

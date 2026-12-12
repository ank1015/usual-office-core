// Two workbooks' editors on one page share nothing (docs/vision.md, layer 4), whatever their
// tabs: two sheets keep their own cells, selection, shortcuts, undo and Format Painter; two
// canvases and two presentations their own elements and slides.
import { expect, type Locator, type Page, test } from '@playwright/test';

/** A new workbook from the workspace, shown at a new tab of `kind`: its ID. */
async function newWorkbook(page: Page, kind: 'Sheet' | 'Canvas' | 'Presentation'): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  const previous = page.url();
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: `New ${kind}`, exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(previous);
  const book = /#\/book\/([^/]+)/.exec(page.url())?.[1];
  if (!book) throw new Error(`No workbook in ${page.url()}`);
  // The new tab is the one shown, and so the one the harness opens it at.
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  return decodeURIComponent(book);
}

/** The two editors, side by side, for two new workbooks with a tab of `kind`. */
async function sideBySide(page: Page, kind: 'Sheet' | 'Canvas' | 'Presentation') {
  const a = await newWorkbook(page, kind);
  const b = await newWorkbook(page, kind);
  // Wide enough that each editor's ribbon shows its buttons.
  await page.setViewportSize({ width: 2800, height: 900 });
  await page.goto(`/harness/two-editors.html?a=${a}&b=${b}`);
  return {
    one: page.getByRole('region', { name: 'Editor A' }),
    two: page.getByRole('region', { name: 'Editor B' }),
  };
}

const grid = (editor: Locator) => editor.getByRole('grid', { name: 'Sheet' });
const cell = (editor: Locator, address: string) =>
  editor.getByRole('gridcell', { name: address, exact: true });
const nameBox = (editor: Locator) => editor.getByRole('textbox', { name: 'Name box' });
const bold = (editor: Locator) => editor.getByRole('button', { name: 'Bold', exact: true });
const painter = (editor: Locator) =>
  editor.getByRole('button', { name: 'Format Painter', exact: true });

test('two sheet editors on one page do not interfere', async ({ page }) => {
  // Two editors' grids: about 26 s on CI's runners, near the default 30 s.
  test.slow();
  const { one, two } = await sideBySide(page, 'Sheet');
  await expect(grid(one)).toBeVisible();
  await expect(grid(two)).toBeVisible();
  const address = page.url();

  // Each types into its own cells and moves its own selection.
  await cell(one, 'A1').click();
  await page.keyboard.type('Alpha\n');
  await expect(cell(one, 'A1')).toHaveText('Alpha');
  await expect(nameBox(one)).toHaveValue('A2');
  await cell(two, 'C3').click();
  await page.keyboard.type('Beta');
  await page.keyboard.press('Tab');
  await expect(cell(two, 'C3')).toHaveText('Beta');
  await expect(nameBox(two)).toHaveValue('D3');
  await expect(nameBox(one)).toHaveValue('A2');
  await expect(cell(one, 'C3')).toHaveText('');
  await expect(cell(two, 'A1')).toHaveText('');
  await page.keyboard.press('ArrowDown');
  await expect(nameBox(two)).toHaveValue('D4');
  await expect(cell(two, 'D4')).toHaveAttribute('aria-selected', 'true');
  await expect(nameBox(one)).toHaveValue('A2');
  await expect(cell(one, 'A2')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(one, 'D4')).not.toHaveAttribute('aria-selected', 'true');

  // A shortcut acts in the editor the keyboard is in: Bold there, nothing here.
  await cell(two, 'C3').click();
  await page.keyboard.press('ControlOrMeta+b');
  await expect(bold(two)).toHaveAttribute('aria-pressed', 'true');
  await expect(bold(one)).toHaveAttribute('aria-pressed', 'false');
  await cell(one, 'A1').click();
  await expect(bold(one)).toHaveAttribute('aria-pressed', 'false');
  await expect(nameBox(two)).toHaveValue('C3');
  // Delete clears the selection of its own editor only.
  await page.keyboard.press('Delete');
  await expect(cell(one, 'A1')).toHaveText('');
  await expect(cell(two, 'C3')).toHaveText('Beta');

  // Undo takes back the editor's own changes only.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(one, 'A1')).toHaveText('Alpha');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(one, 'A1')).toHaveText('');
  await expect(cell(two, 'C3')).toHaveText('Beta');
  await cell(two, 'C3').click();
  await expect(bold(two)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(bold(two)).toHaveAttribute('aria-pressed', 'false');
  await expect(cell(two, 'C3')).toHaveText('Beta');
  await expect(cell(one, 'A1')).toHaveText('');

  // Find and Replace, and a task pane, open in their own editor.
  await page.keyboard.press('ControlOrMeta+f');
  await expect(two.getByRole('dialog', { name: 'Find and Replace' })).toBeVisible();
  await expect(one.getByRole('dialog', { name: 'Find and Replace' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(two.getByRole('dialog', { name: 'Find and Replace' })).toHaveCount(0);
  await cell(one, 'B2').click();
  await page.keyboard.press('ControlOrMeta+1');
  await expect(one.getByRole('complementary', { name: 'All formatting options' })).toBeVisible();
  await expect(two.getByRole('complementary', { name: 'All formatting options' })).toHaveCount(0);

  // Format Painter waits in each editor that turned it on, until that one turns it off.
  await painter(one).click();
  await painter(two).click();
  await expect(painter(one)).toHaveAttribute('aria-pressed', 'true');
  await expect(painter(two)).toHaveAttribute('aria-pressed', 'true');
  await painter(one).click();
  await expect(painter(one)).toHaveAttribute('aria-pressed', 'false');
  await expect(painter(two)).toHaveAttribute('aria-pressed', 'true');
  await painter(two).click();
  await expect(painter(two)).toHaveAttribute('aria-pressed', 'false');

  // Viewing in one editor leaves the other Editing.
  await two.getByRole('button', { name: 'Editing', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Viewing' }).click();
  await expect(two.getByRole('button', { name: 'Viewing', exact: true })).toBeVisible();
  await expect(one.getByRole('button', { name: 'Editing', exact: true })).toBeVisible();
  await cell(one, 'A3').click();
  await page.keyboard.type('Gamma\n');
  await expect(cell(one, 'A3')).toHaveText('Gamma');
  expect(page.url()).toBe(address);
});

const frames = (editor: Locator) => editor.locator('.cv-frame');

/** Draws a frame on `editor`'s stage with the Frame tool. */
async function drawFrame(page: Page, editor: Locator) {
  const stage = editor.getByRole('region', { name: 'Stage' });
  await editor.getByRole('button', { name: 'Frame', exact: true }).click();
  const box = await stage.boundingBox();
  if (!box) throw new Error('No stage');
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 220, { steps: 4 });
  await page.mouse.move(box.x + 400, box.y + 320, { steps: 4 });
  await page.mouse.up();
}

test('two canvas editors on one page do not interfere', async ({ page }) => {
  const { one, two } = await sideBySide(page, 'Canvas');
  await expect(one.getByRole('region', { name: 'Stage' })).toBeVisible();
  await expect(two.getByRole('region', { name: 'Stage' })).toBeVisible();
  const address = page.url();

  // A frame drawn in one is in it alone.
  await drawFrame(page, one);
  await expect(frames(one)).toHaveCount(1);
  await expect(frames(two)).toHaveCount(0);

  // Undo in the other editor undoes nothing of this one's.
  await two.getByRole('region', { name: 'Stage' }).click({ position: { x: 40, y: 40 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(frames(one)).toHaveCount(1);

  // A frame drawn in the other is its own; Delete there takes it alone away.
  await drawFrame(page, two);
  await expect(frames(two)).toHaveCount(1);
  await page.keyboard.press('Delete');
  await expect(frames(two)).toHaveCount(0);
  await expect(frames(one)).toHaveCount(1);

  // A sidebar's tab is chosen in one editor alone.
  await two.getByRole('tab', { name: 'Tokens', exact: true }).click();
  await expect(two.getByRole('tab', { name: 'Tokens', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(one.getByRole('tab', { name: 'Layers', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Undo in the first takes its own frame away.
  await one.getByRole('region', { name: 'Stage' }).click({ position: { x: 40, y: 40 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(frames(one)).toHaveCount(0);
  expect(page.url()).toBe(address);
});

const slides = (editor: Locator) =>
  editor.getByRole('listbox', { name: 'Slides' }).getByRole('option');

test('two slides editors on one page do not interfere', async ({ page }) => {
  const { one, two } = await sideBySide(page, 'Presentation');
  await expect(slides(one)).toHaveCount(1);
  await expect(slides(two)).toHaveCount(1);
  const address = page.url();

  // New Slide in one adds to it alone.
  await one.getByRole('button', { name: 'New Slide', exact: true }).click();
  await expect(slides(one)).toHaveCount(2);
  await expect(slides(two)).toHaveCount(1);

  // Undo with the keyboard in the other undoes nothing of this one's.
  await slides(two).first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(slides(one)).toHaveCount(2);
  await expect(slides(two)).toHaveCount(1);

  // Two new slides in the other; undo there takes one of its own away.
  await two.getByRole('button', { name: 'New Slide', exact: true }).click();
  await two.getByRole('button', { name: 'New Slide', exact: true }).click();
  await expect(slides(two)).toHaveCount(3);
  await slides(two).last().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(slides(two)).toHaveCount(2);
  await expect(slides(one)).toHaveCount(2);

  // The clipboard is the page's, as the system's is: a slide copied in one pastes in the other.
  await slides(one).first().click();
  await page.keyboard.press('ControlOrMeta+c');
  await slides(two).first().click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(slides(two)).toHaveCount(3);
  await expect(slides(one)).toHaveCount(2);
  expect(page.url()).toBe(address);
});

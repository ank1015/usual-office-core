// The slides tab in the app (spec/slides/workbook.md, editor.md): a new presentation, its slides
// and objects edited with undo, and a PowerPoint file opened and downloaded again.
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 862 } });

const thumbnails = (page: Page) =>
  page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
const stage = (page: Page) => page.getByRole('application', { name: 'Slide editor' });
const selection = (page: Page) => page.locator('.sl-selection');
const slide = (page: Page) => page.getByRole('img', { name: 'Slide', exact: true });

test('SLIDES-TAB-003, SLIDES-EDIT-001 to -005: a new presentation, taken away by undo, its slides and objects, with undo', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Presentation' }).click();
  await expect(page.locator('.doc-tabs')).toContainText('Slides 1');
  await expect(thumbnails(page)).toHaveCount(1);
  await expect(page.getByText('Slide 1 of 1')).toBeVisible();

  // One undo takes the new tab away (for every tab kind); a second presentation stays to edit.
  await stage(page).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.doc-tabs')).not.toContainText('Slides 1');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Presentation' }).click();
  await expect(thumbnails(page)).toHaveCount(1);

  // New Slide adds Title and Content after the title slide; undo and redo take it away and back.
  await page.getByRole('button', { name: 'New Slide', exact: true }).click();
  await expect(thumbnails(page)).toHaveCount(2);
  await expect(page.getByText('Slide 2 of 2')).toBeVisible();
  await stage(page).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(thumbnails(page)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(thumbnails(page)).toHaveCount(2);

  // On the title slide, a click puts the caret in the title and Escape leaves it selected; the
  // arrows nudge it as one undo step.
  const box = await slide(page).boundingBox();
  if (!box) throw new Error('The slide is not shown.');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
  await page.keyboard.press('Escape');
  await expect(selection(page)).toHaveCount(1);
  const before = await selection(page).getAttribute('transform');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect(selection(page)).not.toHaveAttribute('transform', before ?? '');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(selection(page)).toHaveAttribute('transform', before ?? '');

  // Delete takes it away; undo puts it back.
  await page.keyboard.press('Delete');
  await expect(selection(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
  await expect(selection(page)).toHaveCount(1);
});

test('SLIDES-TAB-005: a .pptx opens as a slides tab and downloads as a .pptx that opens again', async ({
  page,
}) => {
  const file = readFileSync('spec/slides/corpus/powerpoint/02-layouts.pptx');
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Layouts.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: file,
  });
  await expect(page.locator('.doc-tabs')).toContainText('Layouts');
  await expect(thumbnails(page).first()).toBeVisible();
  const count = await thumbnails(page).count();
  expect(count).toBeGreaterThan(1);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Presentation', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download as PowerPoint (.pptx)' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Layouts.pptx');

  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Again.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: readFileSync(await download.path()),
  });
  await expect(page.locator('.doc-tabs')).toContainText('Again');
  await expect(thumbnails(page)).toHaveCount(count);
});

test('SLIDES-RENDER-004: the text of a deck with an embedded font is drawn in it', async ({
  page,
}) => {
  // @ts-expect-error: the corpus maker is plain JavaScript.
  const { buildAll } = await import('../slides/corpus/make.mjs');
  const file = (buildAll() as Map<string, Buffer>).get('22-embedded-font.pptx');
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Font.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: file ?? Buffer.alloc(0),
  });
  await expect(thumbnails(page)).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some((f) => f.family === 'Usual Embed Test' && f.status === 'loaded'),
      ),
    )
    .toBe(true);
  // Text in the family measures as the embedded face, not as the fallback.
  const widths = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return [0, 0];
    return ['"Usual Embed Test", sans-serif', 'sans-serif'].map((family) => {
      ctx.font = `40px ${family}`;
      return ctx.measureText('Drawn in the embedded font').width;
    });
  });
  expect(widths[0]).not.toBe(widths[1]);
});

// The slides tab's views and exports (spec/slides/editor.md, workbook.md): Slide Sorter and
// Slide Master view, and the print preview, PDF and pictures of a deck.
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 862 } });

const statusBar = (page: Page) => page.getByRole('group', { name: 'Workbook status' });

test('SLIDES-EDIT-009, SLIDES-EDIT-013: Slide Sorter moves slides; Slide Master view adds and deletes a layout', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Presentation' }).click();
  await page.getByRole('button', { name: 'New Slide', exact: true }).click();
  await page.getByRole('button', { name: 'New Slide', exact: true }).click();
  await expect(page.getByText('Slide 3 of 3')).toBeVisible();

  // The status bar's Slide Sorter shows the slides in a grid; dragging the third before the
  // first moves it, one undo step.
  await statusBar(page).getByRole('button', { name: 'Slide Sorter' }).click();
  const sorter = page.getByRole('listbox', { name: 'Slide Sorter' });
  const items = sorter.getByRole('option');
  await expect(items).toHaveCount(3);
  const ids = await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-slide')));
  const third = await items.nth(2).boundingBox();
  const first = await items.nth(0).boundingBox();
  if (!third || !first) throw new Error('The sorter is not shown.');
  await page.mouse.move(third.x + third.width / 2, third.y + third.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + 20, first.y + first.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(items.first()).toHaveAttribute('data-slide', ids[2] ?? '');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(items.first()).toHaveAttribute('data-slide', ids[0] ?? '');

  // Slide Master: its tab before Home, the master and its eleven layouts, the slide's layout
  // chosen; Insert Layout adds one, Delete takes it away; Close Master View goes back.
  await page.getByRole('tab', { name: 'View' }).click();
  await page.getByRole('button', { name: 'Slide Master', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Slide Master' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(statusBar(page).getByText('Slide Master', { exact: true })).toBeVisible();
  const pane = page.getByRole('listbox', { name: 'Slide Masters and Layouts' }).getByRole('option');
  await expect(pane).toHaveCount(12);
  const del = page.getByRole('button', { name: 'Delete', exact: true });
  await expect(del).toBeDisabled();
  await page.getByRole('button', { name: 'Insert Layout' }).click();
  await expect(pane).toHaveCount(13);
  await expect(page.getByRole('option', { name: 'Custom Layout' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await del.click();
  await expect(pane).toHaveCount(12);
  await page.getByRole('button', { name: 'Close Master View' }).click();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('listbox', { name: 'Slides' })).toBeVisible();
});

test('SLIDES-TAB-005, SLIDES-RENDER-006: the print preview leaves hidden slides out, its PDF text is text, and a slide downloads as a PNG', async ({
  page,
}, info) => {
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Structure.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: readFileSync('spec/slides/corpus/powerpoint/10-structure.pptx'),
  });
  const thumbnails = page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
  await expect(thumbnails).toHaveCount(8);

  // File › Print: seven pages of the eight slides, one being hidden, with the text as text.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Print', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  const printed = page.getByRole('document', { name: 'Printed pages' });
  await expect(printed.locator('.sl-print-page')).toHaveCount(7);
  await expect(printed.locator('text').filter({ hasText: 'Deck structure' })).toHaveCount(1);
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  await info.attach('slides.pdf', { body: pdf, contentType: 'application/pdf' });
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(7);

  // Handouts with six to a page: two pages.
  await preview.getByLabel('Layout').selectOption({ label: 'Handouts (6 Slides per Page)' });
  await expect(printed.locator('.sl-print-page')).toHaveCount(2);
  await preview.getByRole('button', { name: 'Close' }).click();

  // Export › PNG of the current slide at 1,280 px wide: 1,280 × 720.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Presentation', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Download as PNG Image (.png)' }).click();
  await page.getByLabel('Width (px)').fill('1280');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Structure - Slide 1.png');
  const png = readFileSync(await download.path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 720]);
});

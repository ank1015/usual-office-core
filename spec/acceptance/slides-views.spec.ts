// The slides tab's views and exports, as PowerPoint for the web has them (spec/slides/editor.md,
// workbook.md): Slide Sorter and Slide Master view, and File › Print and Export to images.
import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 862 } });

const statusBar = (page: Page) => page.getByRole('group', { name: 'Workbook status' });

test('SLIDES-EDIT-009, SLIDES-EDIT-013: Slide Sorter moves slides; Slide Master view inserts a placeholder', async ({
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

  // The status bar's Slide Sorter shows the slides in a grid, without zoom; dragging the third
  // before the first moves it, one undo step.
  await statusBar(page).getByRole('button', { name: 'Slide Sorter' }).click();
  await expect(statusBar(page).getByRole('button', { name: 'Zoom In' })).toBeDisabled();
  const sorter = page.getByRole('listbox', { name: 'Slide Sorter' });
  const items = sorter.getByRole('option');
  await expect(items).toHaveCount(3);
  await expect(items.locator('.sl-sorter-number')).toHaveText(['1', '2', '3']);
  const ids = await items.evaluateAll((els) => els.map((e) => e.getAttribute('data-slide')));
  const third = await items.nth(2).boundingBox();
  const first = await items.nth(0).boundingBox();
  if (!third || !first) throw new Error('The sorter is not shown.');
  expect(Math.round(first.width)).toBe(248);
  await page.mouse.move(third.x + third.width / 2, third.y + third.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + 20, first.y + first.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(items.first()).toHaveAttribute('data-slide', ids[2] ?? '');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(items.first()).toHaveAttribute('data-slide', ids[0] ?? '');

  // The slide menu is PowerPoint for the web's.
  await items.nth(1).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Slide' }).getByRole('menuitem')).toHaveText([
    /^Cut/,
    /^Copy/,
    /^Paste/,
    /^New Slide/,
    /^Duplicate Slide/,
    /^Delete Slide/,
    /^Hide Slide/,
    /^Link to this Slide/,
    /^Add Section/,
  ]);
  await page.keyboard.press('Escape');

  // View: Notes | Slide Master, Slide Sorter, Normal | Zoom, Fit To Window.
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Fit To Window' })).toBeDisabled();
  await page.getByRole('button', { name: 'Slide Master', exact: true }).click();

  // Slide Master: its tab before Home with Insert Placeholder, Background (off) and Close
  // Master View; the master and its eleven layouts, the slide's layout chosen.
  await expect(page.getByRole('tab', { name: 'Slide Master' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('button', { name: 'Background' })).toBeDisabled();
  await expect(statusBar(page).getByText('Slide 2 of 3')).toBeVisible();
  await expect(statusBar(page).getByRole('button', { name: 'Normal' })).toBeDisabled();
  const pane = page.getByRole('listbox', { name: 'Slide Masters and Layouts' }).getByRole('option');
  await expect(pane).toHaveCount(12);
  await expect(
    page.getByRole('option', { name: 'Title and Content', exact: true }),
  ).toHaveAttribute('data-tip', 'Title and Content Layout, Layout 2 of 11');
  // Insert Placeholder › Text, then a drag on the layout, draws the placeholder.
  await page.getByRole('button', { name: 'Insert Placeholder' }).click();
  await page.getByRole('menuitem', { name: 'Text' }).click();
  const stage = await page.getByLabel('Slide editor').boundingBox();
  if (!stage) throw new Error('The stage is not shown.');
  const at = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 200, at.y + 120, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Arrange' }).click();
  await page.getByRole('menuitem', { name: 'Selection Pane' }).click();
  const placed = page
    .getByRole('list', { name: 'Objects on this slide' })
    .getByRole('listitem')
    .filter({ hasText: /^Text Placeholder/ });
  await expect(placed).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(placed).toHaveCount(0);

  await page.getByRole('tab', { name: 'Slide Master' }).click();
  await page.getByRole('button', { name: 'Close Master View' }).click();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('listbox', { name: 'Slides' })).toBeVisible();

  // View › Zoom: the Zoom to dialog, Fit and seven percents.
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom', exact: true }).click();
  const zoom = page.getByRole('dialog', { name: 'Zoom to' });
  await expect(zoom.getByRole('radio')).toHaveCount(8);
  await zoom.getByLabel('150%').check();
  await zoom.getByRole('button', { name: 'OK' }).click();
  await expect(zoom).toHaveCount(0);
  await expect(statusBar(page).getByText('150%')).toBeVisible();
});

test('SLIDES-TAB-005, SLIDES-RENDER-006: File › Print prints slides, notes and handouts with text as text, and Export to images gives a PNG of each slide', async ({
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
  // The browser's print is counted, not shown.
  await page.evaluate(() => {
    const w = window as unknown as { printed: number };
    w.printed = 0;
    window.print = () => void w.printed++;
  });
  const printed = page.getByRole('document', { name: 'Printed pages' });
  const print = async (item: string) => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Print', exact: true }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };

  // Full page slides: all eight, the hidden one too, at the slide's size, text as text.
  await print('Print full page slides');
  await expect(printed.locator('.sl-print-page')).toHaveCount(8);
  await expect(printed.locator('text').filter({ hasText: 'Deck structure' })).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  await info.attach('slides.pdf', { body: pdf, contentType: 'application/pdf' });
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(8);

  // Slides with notes: a portrait page per slide; handouts: three slides to a page.
  await print('Print slides with notes');
  await expect(printed.locator('.sl-print-page')).toHaveCount(8);
  const notes = await printed.locator('.sl-print-page').first().boundingBox();
  expect(notes && notes.height > notes.width).toBe(true);
  await print('Print handouts');
  await expect(printed.locator('.sl-print-page')).toHaveCount(3);

  // Export to images: a zip of a 1,920 × 1,080 PNG for each slide.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Presentation', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export to images' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Structure.zip');
  const zip = readFileSync(await download.path());
  const pngs = [];
  for (let at = zip.indexOf('\x89PNG', 0, 'latin1'); at >= 0;) {
    pngs.push([zip.readUInt32BE(at + 16), zip.readUInt32BE(at + 20)]);
    at = zip.indexOf('\x89PNG', at + 1, 'latin1');
  }
  expect(pngs).toHaveLength(8);
  expect(pngs[0]).toEqual([1920, 1080]);
});

test('SLIDES-TAB-007: the slide show bar draws ink, shows all slides and ends the show', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Pictures.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: readFileSync('spec/slides/corpus/powerpoint/07-pictures-media.pptx'),
  });
  await expect(page.getByRole('img', { name: 'Slide', exact: true })).toBeVisible();
  await statusBar(page).getByRole('button', { name: 'Slide Show', exact: true }).click();
  const show = page.getByRole('application', { name: 'Slide Show' });
  const place = page.getByRole('toolbar', { name: 'Slide Show' });
  await expect(place).toContainText('1 of 4');

  // A pen stroke is drawn and does not move the show on.
  await page.getByRole('button', { name: 'Drawing Tools' }).click();
  await page.getByRole('menuitemradio', { name: 'Pen' }).click();
  await page.mouse.move(900, 500);
  await page.mouse.down();
  await page.mouse.move(1000, 560, { steps: 5 });
  await page.mouse.up();
  await expect(place).toContainText('1 of 4');
  const inked = await page.getByRole('img', { name: 'Ink' }).evaluate((c: HTMLCanvasElement) =>
    c
      .getContext('2d')
      ?.getImageData(0, 0, c.width, c.height)
      .data.some((v, i) => i % 4 === 3 && v > 0),
  );
  expect(inked).toBe(true);

  // See All Slides: a slide picked is shown.
  await page.getByRole('button', { name: 'See All Slides' }).click();
  await page
    .getByRole('dialog', { name: 'All Slides' })
    .getByRole('button', { name: 'Slide 3' })
    .click();
  await expect(place).toContainText('3 of 4');

  await page.getByRole('button', { name: 'End Show' }).click();
  await expect(show).toHaveCount(0);
});

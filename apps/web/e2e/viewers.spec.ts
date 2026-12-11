// The read-only viewers (docs/vision.md, layer 4: `DocumentView`, `SheetView`, `CanvasView`,
// `SlidesView`) draw a workbook's tabs as they print, without an editor, and change nothing.
import { expect, type Locator, type Page, test } from '@playwright/test';

/** The workbook and tab the app shows. */
async function shown(page: Page): Promise<{ book: string; tab: string }> {
  let found: { book: string; tab: string } | undefined;
  await expect
    .poll(() => {
      const match = /#\/book\/([^/?]+)\/([^/?]+)/.exec(page.url());
      found = match?.[1] && match[2] ? { book: match[1], tab: match[2] } : undefined;
      return found !== undefined;
    })
    .toBe(true);
  if (!found) throw new Error(`No tab in ${page.url()}`);
  return { book: decodeURIComponent(found.book), tab: decodeURIComponent(found.tab) };
}

const saved = (page: Page) => expect(page.getByRole('status')).toHaveText('Saved to this device');

/** Adds a tab of `kind` to the workbook shown: its ID. */
async function addTab(page: Page, kind: 'Sheet' | 'Canvas' | 'Presentation'): Promise<string> {
  const previous = page.url();
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: `New ${kind}`, exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(previous);
  await saved(page);
  return (await shown(page)).tab;
}

/** A workbook with a document, a sheet, a presentation and a canvas, each with something in it. */
async function workbook(page: Page) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  const text = page.getByRole('textbox', { name: 'Document', exact: true });
  await expect(text).toBeVisible();
  await text.click();
  await page.keyboard.insertText('Quarterly report for the viewers');
  await expect(text.getByRole('paragraph')).toHaveText(['Quarterly report for the viewers']);
  await saved(page);
  const { book, tab: doc } = await shown(page);

  const sheet = await addTab(page, 'Sheet');
  const cell = (address: string) => page.getByRole('gridcell', { name: address, exact: true });
  await cell('A1').click();
  await page.keyboard.type('Revenue\n');
  await cell('B1').click();
  await page.keyboard.type('4242\n');
  await expect(cell('B1')).toHaveText('4242');
  await saved(page);

  const slides = await addTab(page, 'Presentation');
  const slide = page.getByRole('img', { name: 'Slide', exact: true });
  await expect(slide).toBeVisible();
  const box = await slide.boundingBox();
  if (!box) throw new Error('The slide is not shown.');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeFocused();
  await page.keyboard.type('Plan for 2027');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await saved(page);

  const canvas = await addTab(page, 'Canvas');
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  const at = await stage.boundingBox();
  if (!at) throw new Error('No stage');
  await page.mouse.move(at.x + 120, at.y + 120);
  await page.mouse.down();
  await page.mouse.move(at.x + 260, at.y + 220, { steps: 4 });
  await page.mouse.move(at.x + 400, at.y + 320, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.cv-frame')).toHaveCount(1);
  await saved(page);
  return { book, doc, sheet, slides, canvas };
}

/** Nothing in `viewer` takes typing, and nothing in it is a control that changes anything. */
async function readOnly(viewer: Locator) {
  await expect(viewer.locator('[contenteditable="true"], [contenteditable=""]')).toHaveCount(0);
  await expect(viewer.getByRole('textbox')).toHaveCount(0);
  await expect(viewer.locator('input, textarea, select, button')).toHaveCount(0);
  await expect(viewer.getByRole('grid')).toHaveCount(0);
}

test('the viewers draw each kind of tab as it prints, and nothing in them is editable', async ({
  page,
}) => {
  const tabs = await workbook(page);
  const ids = [tabs.doc, tabs.sheet, tabs.slides, tabs.canvas].map((t) => `tab=${t}`).join('&');
  await page.goto(`/harness/viewers.html?book=${tabs.book}&${ids}`);
  const address = page.url();

  const document = page.getByRole('document', { name: 'Document view' });
  const sheet = page.getByRole('document', { name: 'Sheet view' });
  const slides = page.getByRole('document', { name: 'Slides view' });
  const canvas = page.getByRole('document', { name: 'Canvas view' });

  // The document: its text on its first page, laid out as it prints.
  const firstPage = document.getByRole('group', { name: 'Page 1', exact: true });
  await expect(firstPage).toContainText('Quarterly report for the viewers');
  await expect(document.locator('.uo-view-paper')).toHaveAttribute('data-state', 'ready');

  // The sheet: its printed page with the cells' values.
  const printed = sheet.getByRole('group', { name: 'Page 1 of 1' });
  await expect(printed).toContainText('Revenue');
  await expect(printed).toContainText('4242');

  // The presentation: its slide, its text as text.
  const first = slides.getByRole('group', { name: 'Slide 1', exact: true });
  await expect(first.locator('svg')).toBeVisible();
  await expect(first).toContainText('Plan for 2027');

  // The canvas: its frame, drawn by its render form.
  const frame = canvas.locator('iframe');
  await expect(frame).toHaveCount(1);
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');

  for (const viewer of [document, sheet, slides, canvas]) await readOnly(viewer);

  // Typing and clicking change nothing, and the page's address stays the host's.
  await firstPage.click();
  await page.keyboard.type('more');
  await printed.click();
  await page.keyboard.press('Delete');
  await expect(firstPage).toHaveText(/^Quarterly report for the viewers$/);
  await expect(printed).toContainText('Revenue');
  expect(page.url()).toBe(address);
});

test('a viewer beside an editor follows its saved changes', async ({ page }) => {
  const tabs = await workbook(page);
  await page.goto(`/harness/viewers.html?book=${tabs.book}&tab=${tabs.doc}&editor`);
  const viewer = page.getByRole('document', { name: 'Document view' });
  const editor = page.getByRole('region', { name: 'Editor' });
  await expect(viewer.getByRole('group', { name: 'Page 1', exact: true })).toContainText(
    'Quarterly report for the viewers',
  );

  // A paragraph typed in the editor shows in the viewer once it is saved.
  const text = editor.getByRole('textbox', { name: 'Document', exact: true });
  await expect(text).toBeVisible();
  await text.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Added in the editor');
  await expect(editor.getByRole('status')).toHaveText('Saved to this device');
  await expect(viewer.getByRole('group', { name: 'Page 1', exact: true })).toContainText(
    'Added in the editor',
  );
  await readOnly(viewer);
});

test('a viewer shows one page or slide at the scale it is given', async ({ page }) => {
  const tabs = await workbook(page);
  await page.goto(
    `/harness/viewers.html?book=${tabs.book}&tab=${tabs.slides}&tab=${tabs.doc}&page=1&width=320`,
  );
  const slides = page.getByRole('document', { name: 'Slides view' });
  const slide = slides.getByRole('group', { name: 'Slide 1', exact: true });
  await expect(slide).toContainText('Plan for 2027');
  await expect.poll(async () => Math.round((await slide.boundingBox())?.width ?? 0)).toBe(320);
  const document = page.getByRole('document', { name: 'Document view' });
  await expect(document.getByRole('group', { name: /^Page / })).toHaveCount(1);
  const paper = await document.getByRole('group', { name: 'Page 1', exact: true }).boundingBox();
  expect(Math.round(paper?.width ?? 0)).toBe(320);
});

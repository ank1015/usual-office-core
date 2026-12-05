import { expect, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

const ribbon = (page: Page) => page.getByRole('tablist', { name: 'Workbook commands' });
const panel = (page: Page, name: string) => page.getByRole('tabpanel', { name });
const text = (page: Page) => page.getByRole('textbox', { name: 'Document' });
const paragraphs = (page: Page) => text(page).getByRole('paragraph');
const status = (page: Page) => page.getByRole('group', { name: 'Document status' });
const nav = (page: Page) => page.getByRole('complementary', { name: 'Navigation' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const printPages = (page: Page) =>
  page.getByRole('region', { name: 'Printable document' }).getByRole('group', { name: /^Page / });

async function newDocument(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await button(page, 'Add').click();
  await page.getByRole('menu', { name: 'Add' }).getByRole('menuitem', { name: 'Document' }).click();
  await expect(text(page)).toBeFocused();
}

async function openTab(page: Page, name: string) {
  await ribbon(page).getByRole('tab', { name, exact: true }).click();
}

test('[DOCS-VIEW-001] File, Home, Review and View appear in order', async ({ page }) => {
  await newDocument(page);
  await expect(button(page, 'File')).toBeVisible();
  await expect(ribbon(page).getByRole('tab')).toHaveText([
    'Home',
    'Insert',
    'Layout',
    'References',
    'Review',
    'View',
  ]);
});

test('[DOCS-VIEW-002] presets and fit commands set the status zoom and page size', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1040, height: 850 });
  await newDocument(page);
  await openTab(page, 'View');
  const canvas = page.getByRole('region', { name: 'Document pages' });
  const slider = status(page).getByRole('slider', { name: 'Zoom' });
  await panel(page, 'View').getByRole('combobox', { name: 'Zoom', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Zoom', exact: true });
  await expect(menu.getByRole('menuitemradio')).toHaveText(['50%', '75%', '100%', '150%', '200%']);
  await menu.getByRole('menuitemradio', { name: '75%' }).click();
  await expect(slider).toHaveAttribute('aria-valuetext', '75%');
  await button(page, 'Zoom In').click();
  await expect(slider).toHaveAttribute('aria-valuetext', '80%');
  await button(page, '100%').click();
  await expect(slider).toHaveAttribute('aria-valuetext', '100%');

  await button(page, 'One Page').click();
  await expect(slider).not.toHaveAttribute('aria-valuetext', '100%');
  const fit = await slider.getAttribute('aria-valuetext');
  if (fit === null) throw new Error('The zoom slider did not report its fit value');
  await panel(page, 'View').getByRole('combobox', { name: 'Zoom', exact: true }).click();
  await expect(menu.getByRole('menuitemradio', { name: fit, exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => canvas.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1);
  await button(page, 'Page Width').click();
  await expect
    .poll(() => canvas.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await expect.poll(async () => (await text(page).boundingBox())?.width).toBeGreaterThan(740);
});

test('[DOCS-VIEW-003] ruler drags snap and undo across the selected paragraphs', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('First');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second');
  await page.keyboard.press('ControlOrMeta+a');
  await openTab(page, 'View');
  const toggle = button(page, 'Ruler');
  const ruler = page.getByRole('group', { name: 'Ruler' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');

  for (const [name, dx, property] of [
    ['Left Indent', 17, 'padding-left'],
    ['First Line Indent', 17, 'text-indent'],
    ['Right Indent', -17, 'padding-right'],
  ] as const) {
    const marker = ruler.getByRole('slider', { name });
    await expect(marker).toBeVisible();
    const box = await marker.boundingBox();
    if (box === null) throw new Error('Ruler marker has no bounds');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 4 });
    await page.mouse.up();
    // At 100%, 17 pixels rounds to one eighth of an inch, or 12 pixels.
    await expect(paragraphs(page).first()).toHaveCSS(property, '12px');
    await expect(paragraphs(page).last()).toHaveCSS(property, '12px');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(paragraphs(page).first()).toHaveCSS(property, '0px');
    await expect(paragraphs(page).last()).toHaveCSS(property, '0px');
    await page.keyboard.press('ControlOrMeta+a');
  }
  await toggle.click();
  await expect(ruler).toBeHidden();
});

test('[DOCS-VIEW-004] Navigation tracks headings and shares Find results', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type('Overview');
  await page.keyboard.press('ControlOrMeta+Alt+Digit1');
  // Put the second heading beyond the first heading's viewport.
  for (let i = 0; i < 26; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('Details');
  await page.keyboard.press('ControlOrMeta+Alt+Digit2');
  await openTab(page, 'View');
  await button(page, 'Navigation').click();
  await expect(button(page, 'Navigation')).toHaveAttribute('aria-pressed', 'true');
  const headings = nav(page).getByRole('list', { name: 'Headings' });
  const details = headings.getByRole('button', { name: 'Details' });
  await expect(details).toHaveAttribute('aria-current', 'location');
  const overview = headings.getByRole('button', { name: 'Overview' });
  await expect(details).toHaveCSS('padding-inline-start', '24px');
  await expect(overview).toHaveCSS('padding-inline-start', '8px');
  const firstParagraph = paragraphs(page).first();
  await expect(firstParagraph).not.toBeInViewport();
  await overview.click();
  await expect(firstParagraph).toBeInViewport();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('New ');
  await expect(headings.getByRole('button', { name: 'New Overview' })).toHaveAttribute(
    'aria-current',
    'location',
  );
  await page.keyboard.press('ControlOrMeta+f');
  await nav(page).getByRole('searchbox', { name: 'Search document' }).fill('Details');
  await expect(nav(page).getByRole('tab', { name: 'Results' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(nav(page).getByRole('list', { name: 'Results' })).toContainText('Details');
  await page.keyboard.press('Escape');
  await expect(nav(page)).toBeHidden();
});

test('[DOCS-VIEW-005] Immersive Reader changes reading size and line focus and restores the caret', async ({
  page,
}) => {
  await newDocument(page);
  for (const line of ['One', 'Two', 'Three', 'Four', 'Five', 'Six']) {
    await page.keyboard.type(line);
    if (line !== 'Six') await page.keyboard.press('Enter');
  }
  await openTab(page, 'View');
  await button(page, 'Immersive Reader').click();
  const reader = page.getByRole('dialog', { name: 'Immersive Reader' });
  await expect(reader).toBeVisible();
  await expect(reader).toHaveCSS('width', `${page.viewportSize()?.width}px`);
  const reading = reader.getByRole('region', { name: 'Reading area' });
  const first = reading.getByRole('paragraph').first();
  await expect(first).toBeVisible();
  const before = await first.boundingBox();
  if (before === null) throw new Error('Reader text has no bounds');
  await reader.getByRole('button', { name: 'Increase Text Size' }).click();
  await expect.poll(async () => (await first.boundingBox())?.height).toBeGreaterThan(before.height);
  await reader.getByRole('button', { name: 'Decrease Text Size' }).click();
  const focus = reader.getByRole('combobox', { name: 'Line Focus' });
  const indicator = reader.getByRole('status', { name: 'Focused lines' });
  for (const [mode, label] of [
    ['one', 'Line 1 of 6'],
    ['three', 'Lines 1 to 3 of 6'],
    ['five', 'Lines 1 to 5 of 6'],
  ] as const) {
    await focus.selectOption(mode);
    await expect(indicator).toHaveText(label);
  }
  await page.keyboard.press('ArrowDown');
  await expect(indicator).toHaveText('Lines 2 to 6 of 6');
  await page.keyboard.press('Escape');
  await expect(reader).toBeHidden();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('!');
  await expect(paragraphs(page).last()).toHaveText('Six!');
  await button(page, 'Immersive Reader').click();
  await reader.getByRole('button', { name: 'Exit Immersive Reader' }).click();
  await expect(reader).toBeHidden();
});

test('[DOCS-REVIEW-001] Word Count counts the document and then just its selection', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('one two');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('three');
  await openTab(page, 'Review');
  const proofing = panel(page, 'Review').getByRole('group', { name: 'Proofing' });
  const count = proofing.getByRole('button', { name: 'Word Count' });
  const dialog = page.getByRole('dialog', { name: 'Word Count' });
  await count.click();
  // Twelve characters including the space. The empty paragraph and paragraph breaks add none.
  await expect(dialog.getByRole('definition')).toHaveText(['1', '3', '11', '12', '2']);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await count.click();
  await expect(dialog.getByRole('definition')).toHaveText(['1', '1', '2', '2', '1']);
});

test('[DOCS-REVIEW-002] Review opens workbook Changes and Version History', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type('Draft');
  await openTab(page, 'Review');
  await button(page, 'Changes and History options').click();
  const menu = page.getByRole('menu', { name: 'Changes and History' });
  await menu.getByRole('menuitem', { name: 'Show Changes' }).click();
  const changes = page.getByRole('complementary', { name: 'Changes' });
  await expect(
    changes.getByText('Changes are shown for files saved to your account.', { exact: true }),
  ).toBeVisible();
  await button(page, 'Changes and History options').click();
  await menu.getByRole('menuitem', { name: 'Version History' }).click();
  await expect(page.getByRole('complementary', { name: 'Version History' })).toBeVisible();
});

async function observePrint(page: Page) {
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset['printedTitle'] = document.title;
      window.dispatchEvent(new Event('afterprint'));
    };
  });
}

test('[DOCS-PRINT-001] Print and its shortcut print the pages without editor chrome', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('First page');
  // More 11 pt lines than fit in the 9-inch text area of a Letter page.
  for (let i = 0; i < 52; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('Last page');
  await expect(status(page)).toContainText('Page 2 of 2');
  await observePrint(page);
  await button(page, 'File').click();
  await page.getByRole('menuitem', { name: 'Print', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.body.dataset['printedTitle'])).toBeDefined();
  await page.evaluate(() => delete document.body.dataset['printedTitle']);
  await page.keyboard.press('ControlOrMeta+p');
  await expect.poll(() => page.evaluate(() => document.body.dataset['printedTitle'])).toBeDefined();

  await expect(printPages(page)).toHaveCount(0);
  await page.emulateMedia({ media: 'print' });
  await expect(ribbon(page)).toBeHidden();
  await expect(text(page)).toBeHidden();
  const paper = printPages(page);
  await expect(paper).toHaveCount(2);
  await expect(paper.first()).toHaveCSS('width', '816px');
  await expect(paper.first()).toHaveCSS('height', '1056px');
  await expect(paper.first()).toHaveCSS('break-after', 'page');
  await expect(paper.first().getByRole('paragraph').first()).toContainText('First page');
  await expect(paper.last().getByRole('paragraph').last()).toContainText('Last page');
  const sheet = await paper.first().boundingBox();
  const line = await paper.first().getByRole('paragraph').first().boundingBox();
  if (sheet === null || line === null) throw new Error('Printed page has no bounds');
  expect(line.x - sheet.x).toBe(96);
  expect(line.y - sheet.y).toBe(96);
});

test('[DOCS-PRINT-002] Download as PDF suggests the document name and uses the same pages', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('PDF draft');
  await observePrint(page);
  const title = await page.title();
  await button(page, 'File').click();
  await page.getByRole('menuitem', { name: 'Export' }).hover();
  await page.getByRole('menuitem', { name: 'Download as PDF (.pdf)', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => document.body.dataset['printedTitle']))
    .toBe('Document1');
  await expect(page).toHaveTitle(title);
  await page.emulateMedia({ media: 'print' });
  await expect(printPages(page)).toHaveCount(1);
  await expect(printPages(page).getByRole('paragraph')).toHaveText('PDF draft');
});

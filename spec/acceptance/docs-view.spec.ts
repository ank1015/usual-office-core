import { expect, type Page, test } from '@playwright/test';

import { newDocument } from './doc-fixtures.ts';

const ribbon = (page: Page) => page.getByRole('tablist', { name: 'Document commands' });
const panel = (page: Page, name: string) => page.getByRole('tabpanel', { name });
const text = (page: Page) => page.getByRole('textbox', { name: 'Document' });
const paragraphs = (page: Page) => text(page).getByRole('paragraph');
const status = (page: Page) => page.getByRole('group', { name: 'Document status' });
const nav = (page: Page) => page.getByRole('complementary', { name: 'Navigation' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const printPages = (page: Page) =>
  page.getByRole('region', { name: 'Printable document' }).getByRole('group', { name: /^Page / });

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
    'Help',
  ]);
});

test('[DOCS-VIEW-002] presets and fit commands set the status zoom and page size', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1040, height: 850 });
  await newDocument(page);
  await openTab(page, 'View');
  const canvas = page.getByRole('region', { name: 'Document pages' });
  const zoom = status(page).getByRole('button', { name: 'Zoom', exact: true });
  await panel(page, 'View').getByRole('combobox', { name: 'Zoom', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Zoom', exact: true });
  await expect(menu.getByRole('menuitemradio')).toHaveText([
    '50%',
    '75%',
    '90%',
    '100%',
    '120%',
    '150%',
    '175%',
    '200%',
    'Fit',
  ]);
  await menu.getByRole('menuitemradio', { name: '75%', exact: true }).click();
  await expect(zoom).toHaveText('75%');
  await button(page, 'Zoom In').click();
  await expect(zoom).toHaveText('80%');
  await button(page, '100%').click();
  await expect(zoom).toHaveText('100%');

  await button(page, 'One Page').click();
  await expect(zoom).not.toHaveText('100%');
  const fit = await zoom.textContent();
  if (fit === null) throw new Error('The zoom box did not report its fit value');
  await panel(page, 'View').getByRole('combobox', { name: 'Zoom', exact: true }).click();
  await expect(menu.getByRole('menuitemradio', { name: fit, exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => canvas.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1);
  await panel(page, 'View').getByRole('combobox', { name: 'Zoom', exact: true }).click();
  await menu.getByRole('menuitem', { name: 'Multiple Pages', exact: true }).click();
  await expect
    .poll(async () => parseInt((await zoom.textContent()) ?? '', 10))
    .toBeLessThan(parseInt(fit, 10));
  await button(page, 'Fit').click();
  await expect(button(page, 'Fit')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Page Width').click();
  await expect
    .poll(() => canvas.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await expect.poll(async () => (await text(page).boundingBox())?.width).toBeGreaterThan(700);
  // Like Word's, the fitted page keeps a margin of the canvas at each side.
  const sheet = await page.locator('.doc-page').first().boundingBox();
  const view = await canvas.boundingBox();
  expect(sheet && view && sheet.x - view.x).toBeGreaterThanOrEqual(20);
  expect(sheet && view && view.x + view.width - (sheet.x + sheet.width)).toBeGreaterThanOrEqual(20);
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
    ['One line', 'Line 1 of 6'],
    ['Three lines', 'Lines 1 to 3 of 6'],
    ['Five lines', 'Lines 1 to 5 of 6'],
  ] as const) {
    await focus.click();
    await reader.getByRole('option', { name: mode, exact: true }).click();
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
  await expect(dialog.getByRole('definition')).toHaveText(['1', '3', '11', '12', '2', '3']);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await count.click();
  await expect(dialog.getByRole('definition')).toHaveText(['1', '1', '2', '2', '1', '1']);
});

test('[DOCS-REVIEW-002] Review shows the local document changes', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type('Draft');
  await openTab(page, 'Review');
  await button(page, 'Show Changes').click();
  const changes = page.getByRole('complementary', { name: 'Changes' });
  // Typing a word is one change, in a card with who made it and the paragraph's words.
  const cards = changes.getByRole('list', { name: 'Changes' }).getByRole('listitem');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Added text');
  await expect(cards.first()).toContainText('Draft');
  await expect(changes).not.toContainText('Insert text');
  await expect(page.getByRole('status').first()).toHaveText('Saved to this device');
  await page.reload();
  await openTab(page, 'Review');
  await button(page, 'Show Changes').click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Added text');

  // A card goes to the text it names.
  await cards.first().getByRole('button').click();
  await page.keyboard.type('First ');
  await expect(paragraphs(page).first()).toHaveText('First Draft');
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
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  const printed = () => page.evaluate(() => document.body.dataset['printedTitle']);
  await button(page, 'File').click();
  await page.getByRole('menuitem', { name: 'Print', exact: true }).click();
  await expect(preview).toBeVisible();
  await expect(preview.getByRole('group', { name: /^Page / })).toHaveCount(2);
  expect(await printed()).toBeUndefined();
  await preview.getByRole('button', { name: 'Print', exact: true }).click();
  await expect.poll(printed).toBe('Document 1');
  await preview.getByRole('button', { name: 'Close' }).click();
  await expect(text(page)).toBeFocused();
  await page.evaluate(() => delete document.body.dataset['printedTitle']);
  await page.keyboard.press('ControlOrMeta+p');
  await expect(preview).toBeVisible();
  expect(await printed()).toBeUndefined();
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();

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
  const documentId = await paper.first().boundingBox();
  const line = await paper.first().getByRole('paragraph').first().boundingBox();
  if (documentId === null || line === null) throw new Error('Printed page has no bounds');
  expect(line.x - documentId.x).toBe(96);
  expect(line.y - documentId.y).toBe(96);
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
  await page.getByRole('menuitem', { name: 'This Document', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'Download as PDF (.pdf)', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview.getByText(/Save as PDF/)).toBeVisible();
  expect(await page.evaluate(() => document.body.dataset['printedTitle'])).toBeUndefined();
  await preview.getByRole('button', { name: 'Print', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => document.body.dataset['printedTitle']))
    .toBe('Document 1');
  await expect(page).toHaveTitle(title);
  await preview.getByRole('button', { name: 'Close' }).click();
  await button(page, 'File').click();
  await page.getByRole('menuitem', { name: 'Export' }).hover();
  await page.getByRole('menuitem', { name: 'This Document', exact: true }).hover();
  const wordFile = page.waitForEvent('download');
  await page
    .getByRole('menuitem', { name: 'Download as Word Document (.docx)', exact: true })
    .click();
  expect((await wordFile).suggestedFilename()).toBe('Document 1.docx');
  await page.emulateMedia({ media: 'print' });
  await expect(printPages(page)).toHaveCount(1);
  await expect(printPages(page).getByRole('paragraph')).toHaveText('PDF draft');
});

test('[DOCS-VIEW-005] reader preferences and installed speech voices work locally', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const voices = [
      { voiceURI: 'local', name: 'Local voice', lang: 'en', localService: true, default: true },
      { voiceURI: 'other', name: 'Another voice', lang: 'en', localService: true, default: false },
      { voiceURI: 'remote', name: 'Remote voice', lang: 'en', localService: false, default: false },
    ];
    const synth = new EventTarget();
    Object.assign(synth, {
      getVoices: () => voices,
      speak: (utterance: SpeechSynthesisUtterance) => {
        document.body.dataset['speech'] =
          `${utterance.voice?.name} ${utterance.rate} ${utterance.text}`;
      },
      pause: () => {
        document.body.dataset['playback'] = 'paused';
      },
      resume: () => {
        document.body.dataset['playback'] = 'resumed';
      },
      cancel: () => {
        document.body.dataset['playback'] = 'cancelled';
      },
    });
    Object.defineProperty(window, 'speechSynthesis', { value: synth });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class extends EventTarget {
        text: string;
        constructor(phrase: string) {
          super();
          this.text = phrase;
        }
      },
    });
  });
  await newDocument(page);
  await page.keyboard.type('Read this aloud');
  await openTab(page, 'View');
  await button(page, 'Immersive Reader').click();
  const reader = page.getByRole('dialog', { name: 'Immersive Reader' });
  await reader.getByRole('checkbox', { name: 'Increase Spacing' }).check();
  await reader.getByRole('combobox', { name: 'Font' }).click();
  await reader.getByRole('option', { name: 'Sitka', exact: true }).click();
  await reader.getByRole('combobox', { name: 'Theme' }).click();
  await reader.getByRole('option', { name: 'Dark', exact: true }).click();
  await expect(reader).toHaveCSS('background-color', 'rgb(32, 33, 36)');
  await expect(reader.getByRole('paragraph').first()).toHaveCSS('font-family', /Sitka/);
  await expect(reader.getByRole('paragraph').first()).not.toHaveCSS('letter-spacing', 'normal');
  const voice = reader.getByRole('combobox', { name: 'Voice', exact: true });
  await voice.click();
  await expect(reader.getByRole('listbox', { name: 'Voice' }).getByRole('option')).toHaveText([
    'Local voice',
    'Another voice',
  ]);
  await reader.getByRole('option', { name: 'Another voice' }).click();
  await reader.getByRole('slider', { name: 'Voice speed' }).fill('1.5');
  await reader.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-speech',
    'Another voice 1.5 Read this aloud',
  );
  await reader.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-playback', 'paused');
  await reader.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-playback', 'resumed');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-playback', 'cancelled');
  await expect(paragraphs(page)).toHaveText('Read this aloud');
});

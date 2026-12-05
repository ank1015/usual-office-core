import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { newDocument, openFixture, paragraphs, text } from './doc-fixtures.ts';

const image = (page: Page) => text(page).getByRole('img');
const handles = (page: Page) => text(page).getByRole('button', { name: /^Resize picture/ });
const file = (width: number, height: number, twoColors = false) => ({
  name: 'sample.svg',
  mimeType: 'image/svg+xml',
  buffer: Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#185abd"/>${twoColors ? '<rect width="50%" height="100%" fill="red"/>' : ''}</svg>`,
  ),
});

async function insert(page: Page, width = 120, height = 80) {
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Pictures', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'This Device', exact: true }).click();
  await (await chooser).setFiles(file(width, height));
  await expect(image(page)).toBeVisible();
}

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error('Expected a visible ' + locator);
  return bounds;
}

// Measure painted ink. Chromium can expose an empty caret range even when it draws the caret.
async function caretHeight(page: Page, x: number, y: number, height: number) {
  const png = await page.screenshot({
    clip: { x: Math.round(x) - 2, y: Math.floor(y), width: 5, height: Math.ceil(height) + 4 },
    caret: 'initial',
    style:
      '[contenteditable=true], [contenteditable=true] * {color: magenta !important; caret-color: magenta !important; caret-animation: manual !important;}',
  });
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Cannot measure the caret pixels');
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
    const rows = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 255 && pixels[i + 1] === 0 && pixels[i + 2] === 255)
        rows.add(Math.floor(i / 4 / img.width));
    }
    return rows.size;
  }, png.toString('base64'));
}

test.beforeEach(async ({ page }) => newDocument(page));

test('[DOCS-PIC-101] both picture edges paint a text-height caret and blank paper resumes typing', async ({
  page,
}) => {
  await insert(page, 90, 250);
  const b = await box(image(page));
  async function caret(after: boolean) {
    const height = await caretHeight(page, b.x + (after ? b.width : 0), b.y, b.height);
    expect(height).toBeGreaterThanOrEqual(10);
    expect(height).toBeLessThan(28);
  }
  await caret(true);
  await page.keyboard.press('ArrowLeft');
  await caret(false);
  for (const y of [b.y + b.height / 2, b.y + b.height + 50]) {
    await image(page).click();
    await page.mouse.click(b.x + b.width + 25, y);
    await expect(handles(page)).toHaveCount(0);
    await caret(true);
    await page.keyboard.type('x');
    await expect(paragraphs(page)).toHaveText('x');
    expect(await image(page).evaluate((img) => img.closest('p')?.lastChild?.textContent)).toBe('x');
    await page.keyboard.press('Backspace');
  }
});

test('[DOCS-PIC-102] Escape, Enter, typing and arrows on a single picture', async ({ page }) => {
  await insert(page);
  await image(page).click();
  await page.keyboard.press('Escape');
  await expect(handles(page)).toHaveCount(0);
  await page.keyboard.type('R');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(handles(page)).toHaveCount(8);
  await page.keyboard.press('Enter');
  await expect(paragraphs(page)).toHaveText(['', 'R']);
  await expect(paragraphs(page).first().getByRole('img')).toBeVisible();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(handles(page)).toHaveCount(8);
  await page.keyboard.type('L');
  await expect(paragraphs(page)).toHaveText(['L', 'R']);
  await expect(image(page)).toHaveCount(0);
});

async function drag(page: Page, handle: string, dx: number, dy: number) {
  const b = await box(
    text(page).getByRole('button', { name: 'Resize picture from ' + handle, exact: true }),
  );
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy);
  return text(page).getByRole('status', { name: 'Picture resize preview' });
}

test('[DOCS-PIC-104] the preview anchors the opposite corner and agrees with independent sides and size limits', async ({
  page,
}) => {
  await insert(page);
  await image(page).click();
  const original = await box(image(page));
  const preview = await drag(page, 'top left', -30, -20);
  await expect(preview).toBeVisible();
  expect(await box(preview)).toEqual({
    x: original.x - 30,
    y: original.y - 20,
    width: 150,
    height: 100,
  });
  await page.mouse.up();
  for (const [handle, dx, dy, width, height] of [
    ['right', 50, 0, 200, 100],
    ['top', 0, 95, 200, 20],
    ['left', -800, 0, 624, 20],
  ] as const) {
    await drag(page, handle, dx, dy);
    await expect(preview).toBeVisible();
    expect(await box(preview)).toMatchObject({ width, height });
    await page.mouse.up();
    expect(await box(image(page))).toMatchObject({ width, height });
  }
  await page.keyboard.press('ControlOrMeta+z');
  expect(await box(image(page))).toMatchObject({ width: 200, height: 20 });
  await page.keyboard.down('Shift');
  await drag(page, 'right', 100, 0);
  await expect(preview).toBeVisible();
  expect(await box(preview)).toMatchObject({ width: 300, height: 30 });
  await page.keyboard.up('Shift');
  await page.mouse.up();
  expect(await box(image(page))).toMatchObject({ width: 300, height: 30 });
});

test('[DOCS-PIC-105] picture options describe, size, replace, rotate and crop in place', async ({
  page,
}) => {
  await page.keyboard.type('LR');
  await page.keyboard.press('ArrowLeft');
  await insert(page);
  async function command(name: string) {
    await image(page).dblclick();
    await page
      .getByRole('menu', { name: 'Picture options' })
      .getByRole('menuitem', { name, exact: true })
      .click();
  }
  await command('Edit Alt Text…');
  await page.getByRole('textbox', { name: 'Alternative text' }).fill('Blue tile');
  const apply = page.getByRole('button', { name: 'OK', exact: true });
  await apply.click();
  await expect(text(page)).toBeFocused();
  await command('Size and Position…');
  await page.getByRole('spinbutton', { name: 'Width (pt)' }).fill('60');
  await expect(page.getByRole('spinbutton', { name: 'Height (pt)' })).toHaveValue('40');
  await page
    .getByRole('dialog', { name: 'Picture size' })
    .getByRole('checkbox', { name: 'Lock aspect ratio' })
    .uncheck();
  await page.getByRole('spinbutton', { name: 'Height (pt)' }).fill('60');
  await apply.click();
  expect(await box(image(page))).toMatchObject({ width: 80, height: 80 });
  const chooser = page.waitForEvent('filechooser');
  await command('Change Picture…');
  await (await chooser).setFiles(file(20, 40, true));
  const replaced = text(page).getByRole('img', { name: 'Blue tile' });
  await expect.poll(() => replaced.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(20);
  await command('Crop…');
  await page.getByRole('spinbutton', { name: 'Left (%)' }).fill('100');
  await expect(apply).toBeDisabled();
  await page.getByRole('spinbutton', { name: 'Left (%)' }).fill('25');
  await apply.click();
  await expect.poll(async () => (await box(replaced)).width).toBe(60);
  await command('Rotate Right');
  await expect.poll(async () => (await box(replaced)).width).toBe(80);
  expect((await box(replaced)).height).toBe(60);
  expect(
    await replaced.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Cannot inspect the rotated image');
      ctx.drawImage(img, 0, 0);
      const pixel = (y: number) => [...ctx.getImageData(0, y, 1, 1).data];
      return [canvas.width, canvas.height, pixel(4), pixel(5)];
    }),
  ).toEqual([40, 15, [255, 0, 0, 255], [24, 90, 189, 255]]);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await box(replaced)).toMatchObject({ width: 60, height: 80 });
  await expect(paragraphs(page)).toHaveText('LR');
  await expect(page.getByText('Saved to this device', { exact: true })).toBeVisible();
  await page.reload();
  await expect(text(page)).toBeVisible();
  await expect(replaced).toBeVisible();
  expect(await box(replaced)).toMatchObject({ width: 60, height: 80 });
});

test('[DOCS-PIC-106] Picture tab, layout menu, crop handles and reset', async ({ page }) => {
  await insert(page);
  await image(page).click();
  await expect(page.getByRole('tab', { name: 'Picture', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Crop', exact: true }).click();
  const handle = text(page).getByRole('button', { name: 'Crop picture from left', exact: true });
  const b = await box(handle);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2);
  await page.mouse.up();
  await expect.poll(async () => (await box(image(page))).width).toBe(90);
  await page.getByRole('button', { name: 'Reset Picture', exact: true }).click();
  await expect.poll(async () => (await box(image(page))).width).toBe(120);
  await image(page).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Picture options' });
  for (const name of [
    'Cut',
    'Copy',
    'Paste Options',
    'Change Picture…',
    'Group…',
    'Wrap Text',
    'Edit Alt Text…',
    'Size and Position…',
    'Format Picture',
    'New Comment',
  ]) {
    const item = menu.getByRole('menuitem', { name, exact: true });
    await expect(item).toBeVisible();
    expect(await item.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThan(
      10,
    );
  }
});
test('[DOCS-PIC-107] square and top-and-bottom exclude text and dragging floats reanchors them', async ({
  page,
}) => {
  await page.keyboard.type('Before');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Target');
  await page.keyboard.press('Control+Home');
  await insert(page);
  await image(page).click();
  async function wrap(name: string) {
    await text(page).getByRole('button', { name: 'Layout Options', exact: true }).click();
    await page.getByRole('menuitemradio', { name, exact: true }).click();
  }
  await wrap('Square');
  const first = paragraphs(page).first();
  const before = first.getByText('Before', { exact: true });
  const square = await box(image(page));
  expect((await box(before)).x).toBeGreaterThanOrEqual(square.x + square.width);
  await wrap('Top and Bottom');
  await expect
    .poll(async () => (await box(before)).y)
    .toBeGreaterThanOrEqual(square.y + square.height - 1);
  await wrap('In Front of Text');
  const start = await box(image(page)),
    target = await box(paragraphs(page).last());
  const x = target.x + 200,
    y = target.y + target.height / 2;
  await page.mouse.move(start.x + 10, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
  await page.mouse.up();
  await expect(paragraphs(page).last().getByRole('img')).toBeVisible();
  await expect.poll(async () => Math.round((await box(image(page))).x)).toBe(Math.round(x - 10));
  await page.keyboard.press('ControlOrMeta+z');
  await expect(first.getByRole('img')).toBeVisible();
});
test('[DOCS-PIC-108] insert a text box with its own editable paragraphs and a DrawingML shape', async ({
  page,
}) => {
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Shapes', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Text Box', exact: true }).click();
  await page.getByRole('textbox', { name: 'Text box paragraphs' }).fill('First\nSecond');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  const textBox = text(page).getByRole('img', { name: 'Text Box', exact: true });
  await expect(textBox).toHaveText('FirstSecond');
  await textBox.dblclick();
  await page.getByRole('textbox', { name: 'Text box paragraphs' }).fill('Edited');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(textBox).toHaveText('Edited');
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Shapes', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Right Arrow', exact: true }).click();
  await expect(text(page).getByRole('img', { name: 'Right Arrow' })).toBeVisible();
});

test('[DOCS-PIC-108] five imported pictures have a decoded preview or a named metafile placeholder', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByLabel('Import Word document').setInputFiles({
    name: 'VariousPictures.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: readFileSync(
      new URL('../../crates/core/tests/fixtures/picture-formats.docx', import.meta.url),
    ),
  });
  await expect(image(page)).toHaveCount(5);
  const unavailable = text(page).getByText(/Preview unavailable/);
  await expect(unavailable).toHaveCount(3);
  for (const placeholder of await unavailable.all()) {
    await expect(placeholder).toHaveAccessibleName(/.+/);
    await expect(placeholder).toBeVisible();
  }
  for (const name of ['tomcat.png', 'clock.jpg']) {
    const decoded = text(page).getByRole('img', { name });
    await expect
      .poll(() => decoded.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
  }
});

test('[DOCS-PIC-107] a fixed square stays on its anchor page', async ({ page }) => {
  await page.keyboard.type('First page');
  await page.keyboard.press('Control+Enter');
  await page.keyboard.type('Second page');
  await page.keyboard.press('Home');
  await insert(page);
  await image(page).click();
  async function option(name: string) {
    await text(page).getByRole('button', { name: 'Layout Options' }).click();
    await page.getByRole('menuitemradio', { name, exact: true }).click();
  }
  await option('Square');
  await option('Fix position on page');
  const pageTwo = await box(page.getByLabel('Header, page 2', { exact: true }));
  const drawing = await box(image(page));
  expect(drawing.y).toBeGreaterThan(pageTwo.y);
  const next = await box(text(page).getByText('Second page', { exact: true }));
  expect(next.x).toBeGreaterThanOrEqual(drawing.x + drawing.width - 1);
  expect((await box(text(page).getByText('First page', { exact: true }))).x).toBeLessThan(next.x);
});

test('[DOCS-PIC-106] picture styles, free rotation and decorative alt text apply in place', async ({
  page,
}) => {
  await insert(page);
  await image(page).click();
  await page.getByRole('button', { name: 'Picture Styles', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Metal Oval', exact: true }).click();
  await expect(image(page)).toHaveCSS('border-radius', '50%');
  const handle = await box(text(page).getByRole('button', { name: 'Rotate picture', exact: true }));
  const pic = await box(image(page));
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(pic.x + pic.width, pic.y + pic.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await box(image(page))).width)).toBe(80);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => Math.round((await box(image(page))).width)).toBe(120);
  await image(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit Alt Text…' }).click();
  await page.getByRole('checkbox', { name: 'Mark as decorative' }).check();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(image(page)).toHaveCount(0);
  await expect(text(page).locator('img[alt=""]')).toBeVisible();
});

test('[DOCS-PIC-107] Square wraps a line on both sides of a centered picture', async ({ page }) => {
  await page.keyboard.insertText('Words on either side of the center picture. '.repeat(16));
  await page.keyboard.press('Control+Home');
  await insert(page, 150, 80);
  await image(page).click();
  await text(page).getByRole('button', { name: 'Layout Options' }).click();
  await page.getByRole('menuitemradio', { name: 'Square', exact: true }).click();
  await image(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Size and Position…' }).click();
  await page.getByRole('spinbutton', { name: 'Horizontal position (pt)' }).fill('132');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect
    .poll(() =>
      paragraphs(page)
        .first()
        .evaluate((p) => {
          const frame = p.querySelector('img')?.getBoundingClientRect();
          if (!frame) return false;
          const range = document.createRange();
          const sides = new Map<number, Set<string>>();
          for (const span of p.querySelectorAll('[data-at]:not([data-doc-object])')) {
            const node = span.firstChild;
            if (!(node instanceof Text)) continue;
            for (const word of node.data.matchAll(/\S+/g)) {
              range.setStart(node, word.index);
              range.setEnd(node, word.index + word[0].length);
              const rect = range.getBoundingClientRect();
              if (rect.bottom <= frame.top || rect.top >= frame.bottom) continue;
              if (rect.right > frame.left + 1 && rect.left < frame.right - 1) return false;
              const line = Math.round(rect.top);
              const places = sides.get(line) ?? new Set();
              places.add(rect.left < frame.left ? 'left' : 'right');
              sides.set(line, places);
            }
          }
          return [...sides.values()].some((line) => line.size === 2);
        }),
    )
    .toBe(true);
});

const picture = (alt: string, relativeFrom: string, offset: number, top: number, wrap: string) => ({
  text: '\uFFFC',
  object: {
    kind: 'picture',
    format: 'gif',
    bytes: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    width: 45,
    height: 45,
    alt,
    anchor: {
      wrap,
      horizontal: { relativeFrom, offset },
      vertical: { relativeFrom: 'page', offset: top },
      layer: 1,
    },
  },
});

test('[DOCS-PIC-107] mixed section paper, margins and columns place and wrap pictures on screen and in print', async ({
  page,
}) => {
  const setup = {
    width: 720,
    height: 500,
    margins: { top: 50, left: 48, right: 36, bottom: 36 },
    columns: { count: 2, spacing: 24 },
    section: {
      start: 'nextPage',
      stories: [
        {
          id: 'letterhead',
          part: 'header',
          variant: 'default',
          paragraphs: [
            {
              id: 'letterhead-logo',
              style: 'Header',
              runs: [picture('Header logo', 'page', 144, 12, 'inFrontOfText')],
            },
          ],
        },
      ],
    },
  };
  const cover = { width: 480, height: 650, margins: { top: 40, left: 30, right: 30, bottom: 30 } };
  const doc = {
    page: setup,
    blocks: [
      {
        kind: 'paragraph',
        id: 'cover',
        style: 'Normal',
        sectionEnd: cover,
        sectionBreakAfter: true,
        runs: [picture('Cover', 'page', 30, 40, 'inFrontOfText'), { text: 'Cover page' }],
      },
      {
        kind: 'paragraph',
        id: 'left',
        style: 'Normal',
        runs: [picture('Page fixed', 'page', 12, 100, 'inFrontOfText'), { text: 'Left column' }],
      },
      {
        kind: 'paragraph',
        id: 'right',
        style: 'Normal',
        columnBreakBefore: true,
        runs: [picture('Column square', 'column', 0, 50, 'square'), { text: 'Alongside' }],
      },
      { kind: 'paragraph', id: 'below', style: 'Normal', runs: [{ text: 'Following' }] },
    ],
  };
  await openFixture(page, 'Positioned drawings', JSON.stringify({ version: 1, doc }));
  for (const mode of ['editor', 'preview', 'print']) {
    const preview = page.getByRole('dialog', { name: 'Print Preview' });
    if (mode === 'preview') {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Print', exact: true }).click();
    } else if (mode === 'print') {
      await preview.getByRole('button', { name: 'Close', exact: true }).click();
      await page.emulateMedia({ media: 'print' });
    }
    const story =
      mode === 'preview'
        ? preview
        : mode === 'print'
          ? page.getByRole('region', { name: 'Printable document' })
          : page.getByRole('region', { name: 'Document pages' });
    const sheets = story.locator(mode === 'editor' ? '.doc-pages > .doc-page' : '.doc-print-page');
    await expect(sheets).toHaveCount(2);
    const first = await box(sheets.first()),
      second = await box(sheets.last());
    const scale = second.width / 720;
    for (const [label, paper, x, y] of [
      ['Cover', first, 30, 40],
      ['Header logo', second, 144, 12],
      ['Page fixed', second, 12, 100],
      ['Column square', second, 378, 50],
    ] as const) {
      const shape = await box(story.getByRole('img', { name: label, exact: true }));
      expect(Math.abs(shape.x - paper.x - x * scale)).toBeLessThan(2);
      expect(Math.abs(shape.y - paper.y - y * scale)).toBeLessThan(2);
    }
    const thumb = await box(story.getByRole('img', { name: 'Column square' }));
    for (const word of ['Alongside', 'Following']) {
      const words = await box(story.getByText(word, { exact: true }).last());
      expect(words.y < thumb.y + thumb.height && words.x >= thumb.x + thumb.width - 1).toBe(true);
    }
  }
});

// DOCS-REF-007
test('a bookmarked figure keeps its picture selection and numbered caption', async ({ page }) => {
  await insert(page);
  await image(page).click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  const bookmark = {
    click: async () => {
      await page.getByRole('button', { name: 'Bookmarks', exact: true }).click();
      await page.getByRole('menuitem', { name: 'New Bookmark' }).click();
    },
  };
  await bookmark.click();
  await page.getByRole('textbox', { name: 'Bookmark name' }).fill('Illustration');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('tab', { name: 'References', exact: true }).click();
  await page.getByRole('button', { name: 'Insert Caption', exact: true }).click();
  await page.getByRole('textbox', { name: 'Caption text' }).fill('Plate');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(paragraphs(page).nth(1)).toHaveText('Figure 1 Plate');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await bookmark.click();
  await page.getByRole('combobox', { name: 'Bookmarks', exact: true }).click();
  await page.getByRole('option', { name: 'Illustration', exact: true }).click();
  await page.getByRole('button', { name: 'Go to', exact: true }).click();
  await expect(handles(page).first()).toBeVisible();
});

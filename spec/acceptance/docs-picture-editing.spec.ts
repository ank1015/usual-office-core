import { expect, type Locator, type Page, test } from '@playwright/test';
import { newDocument, paragraphs, tab, text } from './doc-fixtures.ts';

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
  await page.getByRole('menuitem', { name: 'This Device…' }).click();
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

test('[DOCS-PIC-103] clicks inside a multi-digit field leave its keyboard live on the clicked side', async ({
  page,
}) => {
  await tab(page, 'Sheet1').click();
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  await input.fill('12345');
  await input.press('Enter');
  await tab(page, 'Document1').click();
  await page.keyboard.type('LR');
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Cell Value', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert Cell Value' });
  await dialog.getByRole('textbox', { name: 'Cell', exact: true }).fill('Sheet1!A1');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const field = text(page).getByRole('group', { name: 'Cell value Sheet1!A1' });
  await expect(field).toHaveText('12345');
  for (const fraction of [0.15, 0.85]) {
    const b = await box(field);
    await page.mouse.click(b.x + b.width * fraction, b.y + b.height / 2);
    await page.keyboard.type('x');
    await expect(paragraphs(page)).toHaveText(fraction < 0.5 ? 'Lx12345R' : 'L12345xR');
    await page.keyboard.press('Backspace');
  }
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Delete');
  await expect(paragraphs(page)).toHaveText('LR');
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
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await apply.click();
  await expect(text(page)).toBeFocused();
  await command('Size…');
  await page.getByRole('spinbutton', { name: 'Width (pt)' }).fill('60');
  await apply.click();
  expect(await box(image(page))).toMatchObject({ width: 80, height: 80 });
  const chooser = page.waitForEvent('filechooser');
  await command('Replace Picture…');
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
  await expect(page.getByText('All changes saved', { exact: true })).toBeVisible();
  await page.reload();
  await tab(page, 'Document1').click();
  await expect(replaced).toBeVisible();
  expect(await box(replaced)).toMatchObject({ width: 60, height: 80 });
});

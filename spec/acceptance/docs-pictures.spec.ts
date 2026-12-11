import { expect, type Page, test } from '@playwright/test';

import { newDocument } from './doc-fixtures.ts';

const doc = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });
const status = (page: Page) => page.getByRole('group', { name: 'Document status' });
const svg = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"
    onload="document.documentElement.dataset.pictureScript = 'ran'">
    <rect width="100%" height="100%" fill="#185abd"/>
  </svg>`;

test('[DOCS-INSERT-004] a file is inserted at the caret and can be resized, described and deleted', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('Beforeafter');
  for (let i = 0; i < 'after'.length; i++) await page.keyboard.press('ArrowLeft');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Pictures', exact: true }).click();
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'This Device', exact: true }).click();
  await (
    await choosing
  ).setFiles({
    name: 'wide.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(svg(1248, 200)),
  });

  const image = doc(page).getByRole('img', { name: 'Picture', exact: true });
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src', /^(?:blob:|data:image\/svg\+xml;base64,)/);
  expect(
    await image.evaluate(
      async (img: HTMLImageElement) => (await (await fetch(img.src)).blob()).type,
    ),
  ).toBe('image/svg+xml');
  expect(await image.evaluate((img) => img.localName)).toBe('img');
  await expect(page.locator('html')).not.toHaveAttribute('data-picture-script');
  const original = await image.boundingBox();
  expect(original?.width).toBe(624);
  expect(original?.height).toBe(100);

  await image.click();
  await expect(doc(page).getByRole('button', { name: /^Resize picture/ })).toHaveCount(8);
  const corner = doc(page).getByRole('button', { name: 'Resize picture from bottom right' });
  const handle = await corner.boundingBox();
  if (handle === null) throw new Error('The resize handle is missing');
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 312, y - 50, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await image.boundingBox())?.width).toBe(312);
  expect((await image.boundingBox())?.height).toBe(50);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await image.boundingBox())?.width).toBe(624);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await image.boundingBox())?.width).toBe(312);

  await image.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit Alt Text…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Alt Text' });
  await dialog.getByRole('textbox', { name: 'Alternative text' }).fill('Blue bar');
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  const described = doc(page).getByRole('img', { name: 'Blue bar' });
  await expect(described).toBeVisible();
  await expect(page.getByText('Saved to this device', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Document' })).toBeVisible();
  await expect(described).toBeVisible();
  expect((await described.boundingBox())?.width).toBe(312);
  expect(
    await described.evaluate((img) => {
      const run = img.closest('[contenteditable="false"]');
      return [run?.previousSibling?.textContent, run?.nextSibling?.textContent];
    }),
  ).toEqual(['Before', 'after']);

  await described.click();
  await page.keyboard.press('Backspace');
  await expect(described).toHaveCount(0);
  await expect(doc(page).getByRole('paragraph')).toHaveText('Beforeafter');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(described).toBeVisible();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 'Before'.length; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  await expect(described).toHaveCount(0);
  await expect(doc(page).getByRole('paragraph')).toHaveText('Beforeafter');
});

test('[DOCS-INSERT-004] an image pasted on a tall line moves to the next page and prints', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('before '.repeat(100));
  await doc(page).evaluate(
    (editor, picture) => {
      const data = new DataTransfer();
      data.items.add(new File([picture], 'tall.svg', { type: 'image/svg+xml' }));
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    },
    svg(620, 780),
  );
  const image = doc(page).getByRole('img', { name: 'Picture' });
  await expect(image).toBeVisible();
  await expect(status(page)).toContainText('Page 2 of 2');
  await expect(doc(page).getByRole('paragraph')).toHaveCount(2);
  await page.keyboard.insertText('after');
  await expect(doc(page).getByText('after', { exact: true })).toBeVisible();

  await image.click();
  await expect(doc(page).getByRole('button', { name: /^Resize picture/ })).toHaveCount(8);
  await page.emulateMedia({ media: 'print' });
  const paper = page.getByRole('region', { name: 'Printable document' });
  const printed = paper
    .getByRole('group', { name: 'Page 2' })
    .getByRole('img', { name: 'Picture' });
  await expect(printed).toBeVisible();
  expect((await printed.boundingBox())?.height).toBe(780);
  await expect(paper.getByRole('button', { name: /^Resize picture/ })).toHaveCount(0);
});

test('[DOCS-INSERT-004] dropping a picture uses the drop point and is one undoable change', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('First');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('second');
  await doc(page)
    .getByRole('paragraph')
    .first()
    .evaluate((paragraph) => {
      const data = new DataTransfer();
      const pixel = Uint8Array.from(
        atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
        (byte) => byte.charCodeAt(0),
      );
      data.items.add(new File([pixel], 'pixel.gif', { type: 'image/gif' }));
      const { x, y } = paragraph.getBoundingClientRect();
      paragraph.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          clientX: x + 1,
          clientY: y + 8,
          dataTransfer: data,
        }),
      );
    });
  await expect(
    doc(page).getByRole('paragraph').first().getByRole('img', { name: 'Picture' }),
  ).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(doc(page).getByRole('img')).toHaveCount(0);
  await expect(doc(page).getByRole('paragraph')).toHaveText(['First', 'second']);
});

test('[DOCS-INSERT-004] a paste keeps PNG, JPEG and WebP pictures in their original formats', async ({
  page,
}) => {
  await newDocument(page);
  const formats = ['png', 'jpeg', 'webp'];
  await doc(page).evaluate(async (editor, supported) => {
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 12;
    const data = new DataTransfer();
    for (const format of supported) {
      const mime = `image/${format}`;
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((encoded) => {
          if (encoded?.type === mime) resolve(encoded);
          else reject(new Error(`Could not encode a ${format} fixture`));
        }, mime);
      });
      data.items.add(new File([blob], `image.${format}`, { type: mime }));
    }
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  }, formats);
  const pictures = doc(page).getByRole('img', { name: 'Picture', exact: true });
  await expect(pictures).toHaveCount(formats.length);
  for (const [index, format] of formats.entries()) {
    await expect(pictures.nth(index)).toHaveAttribute(
      'src',
      new RegExp(`^(?:blob:|data:image/${format};)`),
    );
    expect(
      await pictures
        .nth(index)
        .evaluate(async (img: HTMLImageElement) => (await (await fetch(img.src)).blob()).type),
    ).toBe(`image/${format}`);
    expect((await pictures.nth(index).boundingBox())?.width).toBe(24);
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect(pictures).toHaveCount(0);
});

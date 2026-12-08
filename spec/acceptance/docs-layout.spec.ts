import { expect, type Page, test } from '@playwright/test';

import { openFixture, newDocument } from './doc-fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const paragraph = (id: string, text: string) => ({ id, style: 'Normal', runs: [{ text }] });
const documentText = (page: Page) => page.getByRole('textbox', { name: 'Document' });
const paper = (page: Page) =>
  page.getByRole('region', { name: 'Printable document' }).getByRole('group', { name: /^Page / });
const status = (page: Page) => page.getByRole('group', { name: 'Document status' });

async function openLayout(page: Page) {
  await page
    .getByRole('tablist', { name: 'Document commands' })
    .getByRole('tab', { name: 'Layout', exact: true })
    .click();
}

async function choose(page: Page, menu: string, name: string, checked?: boolean) {
  await button(page, menu).click();
  const item = page.getByRole('menu', { name: menu, exact: true }).getByRole('menuitemradio', {
    name,
    exact: true,
  });
  if (checked !== undefined) await expect(item).toHaveAttribute('aria-checked', String(checked));
  await item.click();
}

async function pageBreak(page: Page) {
  await button(page, 'Breaks').click();
  await page
    .getByRole('menu', { name: 'Breaks' })
    .getByRole('menuitem', { name: 'Page', exact: true })
    .click();
}

test('[DOCS-LAYOUT-001] presets, custom margins and a break at the caret apply to editor and paper', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('FirstSecond');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  await openLayout(page);

  await choose(page, 'Margins', 'Normal', true);
  await choose(page, 'Margins', 'Narrow', false);
  await choose(page, 'Margins', 'Narrow', true);
  await choose(page, 'Orientation', 'Portrait', true);
  await choose(page, 'Orientation', 'Landscape', false);
  await choose(page, 'Orientation', 'Landscape', true);
  await choose(page, 'Size', 'Letter', true);
  await choose(page, 'Size', 'Legal', false);
  await choose(page, 'Size', 'Legal', true);

  await button(page, 'Margins').click();
  await page
    .getByRole('menu', { name: 'Margins' })
    .getByRole('menuitem', { name: 'Custom Margins…' })
    .click();
  const margins = page.getByRole('dialog', { name: 'Custom Margins' });
  const top = margins.getByRole('spinbutton', { name: 'Top' });
  await expect(top).toHaveValue('0.5');
  await top.fill('8');
  await expect(margins.getByRole('button', { name: 'OK' })).toBeDisabled();
  await expect(margins.getByRole('alert')).toContainText('at least 1 inch');
  for (const [name, value] of [
    ['Top', '0.75'],
    ['Bottom', '1.25'],
    ['Left', '1.5'],
    ['Right', '0.5'],
  ] as const) {
    await margins.getByRole('spinbutton', { name, exact: true }).fill(value);
  }
  await margins.getByRole('button', { name: 'OK' }).click();
  await expect(margins).toBeHidden();
  // Landscape Legal is 14 inches wide, with 2 inches of combined side margins.
  await expect(documentText(page)).toHaveCSS('width', '1152px');
  await pageBreak(page);
  await expect(status(page)).toContainText('Page 2 of 2');
  await expect(documentText(page).getByRole('paragraph')).toHaveText(['First', 'Second']);

  await page.emulateMedia({ media: 'print' });
  await expect(paper(page)).toHaveCount(2);
  for (const [i, word] of ['First', 'Second'].entries()) {
    const documentId = paper(page).nth(i);
    const line = documentId.getByRole('paragraph');
    await expect(documentId).toHaveCSS('width', '1344px');
    await expect(documentId).toHaveCSS('height', '816px');
    await expect(line).toHaveText(word);
    const sheetBox = await documentId.boundingBox();
    const lineBox = await line.boundingBox();
    if (sheetBox === null || lineBox === null) throw new Error('Printed page has no bounds');
    expect(lineBox.x - sheetBox.x).toBe(144);
    expect(lineBox.y - sheetBox.y).toBe(72);
  }
});

test('[DOCS-LAYOUT-001] changing the text width reflows a paragraph already split across pages', async ({
  page,
}) => {
  await newDocument(page);
  await openLayout(page);
  await choose(page, 'Margins', 'Wide');
  // Wide and Normal have the same vertical margins. Only the line wrapping changes.
  await page.keyboard.insertText('A short phrase. '.repeat(240).trim());
  await expect(status(page)).toContainText('Page 2 of 2');
  await choose(page, 'Margins', 'Normal');
  await expect(status(page)).toContainText('Page 1 of 1');
  await choose(page, 'Margins', 'Wide');
  await expect(status(page)).toContainText('Page 2 of 2');
  await page.emulateMedia({ media: 'print' });
  await expect(paper(page)).toHaveCount(2);
});

test('[DOCS-LAYOUT-002] paragraph spin boxes show mixed values and apply to the selection', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('First');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second');
  await openLayout(page);
  const group = page.getByRole('group', { name: 'Paragraph', exact: true });
  const field = (name: string) => group.getByRole('spinbutton', { name, exact: true });
  await expect(field('After')).toHaveValue('8');
  await field('Left').fill('0.5');
  await field('Left').press('Enter');
  const lines = documentText(page).getByRole('paragraph');
  await expect(lines.first()).toHaveCSS('padding-left', '0px');
  await expect(lines.last()).toHaveCSS('padding-left', '48px');

  await documentText(page).press('ControlOrMeta+a');
  await expect(field('Left')).toHaveValue('');
  for (const [name, typed, property, pixels] of [
    ['Left', '0.25', 'padding-left', '24px'],
    ['Right', '0.5', 'padding-right', '48px'],
    ['Before', '12', 'padding-top', '16px'],
    ['After', '18', 'padding-bottom', '24px'],
  ] as const) {
    await field(name).fill(typed);
    await field(name).press('Enter');
    await expect(lines.first()).toHaveCSS(property, pixels);
    // The second paragraph adds only the space before that exceeds the first paragraph’s space after.
    await expect(lines.last()).toHaveCSS(property, name === 'Before' ? /^5\.33/ : pixels);
    await expect(field(name)).toHaveValue(typed);
  }
  await field('Before').press('ArrowUp');
  await expect(field('Before')).toHaveValue('18');
  await expect(lines.first()).toHaveCSS('padding-top', '24px');
  await expect(lines.last()).toHaveCSS('padding-top', '0px');
  await group.getByRole('button', { name: 'Decrease before', exact: true }).click();
  await expect(field('Before')).toHaveValue('12');
  await expect(lines.last()).toHaveCSS('padding-top', '0px');
});

test('[DOCS-LAYOUT-003] every page takes the chosen color and borders, and can clear them', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('First');
  await openLayout(page);
  await pageBreak(page);
  await page.keyboard.type('Second');

  async function color(name: string) {
    await button(page, 'Page Color').click();
    const palette = page.getByRole('dialog', { name: 'Page Color' });
    await palette.getByRole('menuitemradio', { name, exact: true }).click();
  }
  await color('Yellow');
  // Page Borders is Word's menu: the box at once, then the line's weight, style and color.
  const borders = page.getByRole('menu', { name: 'Page Borders' });
  async function border(item: string, choice?: string) {
    if (!(await borders.isVisible())) await button(page, 'Page Borders').click();
    if (choice === undefined) {
      await borders.getByRole('button', { name: item, exact: true }).click();
      return;
    }
    await borders.getByRole('menuitem', { name: item, exact: true }).click();
    await page
      .getByRole('menu', { name: item, exact: true })
      .getByRole('menuitemradio', { name: choice, exact: true })
      .click();
  }
  await border('Box');
  await expect(borders.getByRole('button', { name: 'Box', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await border('Style', 'Dashed');
  await border('Weight', '3 pt');
  await border('Color', 'Dark Blue');
  await page.keyboard.press('Escape');

  // Read the same decoration on each physical page in print.
  await page.emulateMedia({ media: 'print' });
  await expect(paper(page)).toHaveCount(2);
  for (const i of [0, 1]) {
    const documentId = paper(page).nth(i);
    await expect(documentId).toHaveCSS('background-color', 'rgb(255, 255, 0)');
    await expect
      .poll(() => documentId.evaluate((el) => getComputedStyle(el, '::before').borderTopStyle))
      .toBe('dashed');
    await expect
      .poll(() => documentId.evaluate((el) => getComputedStyle(el, '::before').borderTopWidth))
      .toBe('4px');
    await expect
      .poll(() => documentId.evaluate((el) => getComputedStyle(el, '::before').borderTopColor))
      .toBe('rgb(0, 32, 96)');
  }

  await page.emulateMedia({ media: 'screen' });
  await color('No Color');
  await button(page, 'Page Borders').click();
  await borders.getByRole('menuitem', { name: 'Remove Page Border', exact: true }).click();
  await page.emulateMedia({ media: 'print' });
  await expect(paper(page)).toHaveCount(2);
  await expect(paper(page).first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect
    .poll(() =>
      paper(page)
        .first()
        .evaluate((el) => getComputedStyle(el, '::before').borderTopStyle),
    )
    .toBe('none');
});

test('[DOCS-LAYOUT-004] a column break moves the caret text sideways on screen and paper', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('FirstSecond');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  await openLayout(page);
  await choose(page, 'Columns', 'Two');
  await button(page, 'Breaks').click();
  await page.getByRole('menuitem', { name: 'Column', exact: true }).click();
  await expect(documentText(page).getByRole('paragraph')).toHaveText(['First', 'Second']);
  for (const print of [false, true]) {
    if (print) await page.emulateMedia({ media: 'print' });
    const lines = (print ? paper(page) : documentText(page)).getByRole('paragraph');
    await expect
      .poll(async () => {
        const a = await lines.first().boundingBox(),
          b = await lines.last().boundingBox();
        return a && b && Math.abs(a.y - b.y) < 1 && Math.abs(b.x - a.x - 336) < 1;
      })
      .toBe(true);
  }
});

test('[DOCS-LAYOUT-004] unequal columns wrap a long paragraph at each width across physical pages', async ({
  page,
}) => {
  await newDocument(page);
  const text = 'A short phrase. '.repeat(800).trim();
  await page.keyboard.insertText(text);
  await openLayout(page);
  await choose(page, 'Columns', 'Left');
  await button(page, 'Columns').click();
  await page.getByRole('menuitem', { name: 'More Columns…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Columns' });
  await expect(dialog.getByRole('checkbox', { name: 'Equal column width' })).not.toBeChecked();
  await dialog.getByRole('spinbutton', { name: 'Width 1' }).fill('1.5');
  await dialog.getByRole('checkbox', { name: 'Line between' }).check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  const pieces = documentText(page).getByRole('paragraph');
  await expect(pieces.nth(2)).toBeAttached();
  await expect(pieces.first()).toHaveCSS('width', '144px');
  await expect(pieces.nth(1)).toHaveCSS('width', '432px');
  expect((await pieces.allTextContents()).join('')).toBe(text);
  await page.emulateMedia({ media: 'print' });
  await expect(paper(page).first().getByRole('paragraph')).toHaveCount(2);
  const columns = await paper(page)
    .first()
    .getByRole('paragraph')
    .evaluateAll((ps) =>
      ps.map((p) => {
        const box = p.getBoundingClientRect();
        return { top: box.top, height: box.height, length: p.textContent?.length ?? 0 };
      }),
    );
  const [first, second] = columns;
  if (!first || !second) throw new Error('Expected both columns');
  expect(first.top).toBe(second.top);
  // Nine inches of body height. Both columns fill to the last complete line.
  for (const col of columns) {
    expect(col.height).toBeLessThanOrEqual(865);
    expect(col.height).toBeGreaterThan(835);
  }
  expect(second.length).toBeGreaterThan(first.length * 2);
});

test('[DOCS-LAYOUT-004] tables and pictures fit their column while notes and page fields span the paper', async ({
  page,
}) => {
  const {
    addAsset,
    Document: LocalDocument,
    loadCoreNode,
  } = await import('../../packages/core/src/node.ts');
  loadCoreNode();
  const dot =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
  using model = LocalDocument.fromDoc({
    page: {
      width: 612,
      height: 792,
      margins: { top: 72, bottom: 72, left: 72, right: 72 },
      columns: { count: 2, spacing: 36, widths: [288, 144], line: true },
    },
    blocks: [
      { kind: 'toc', id: 'contents', levels: 1 },
      {
        kind: 'paragraph',
        ...paragraph('heading', 'Evidence'),
        style: 'Heading 1',
        columnBreakBefore: true,
      },
      {
        kind: 'table',
        id: 'grid',
        columns: [234, 234],
        rows: [
          {
            id: 'row',
            cells: [
              { id: 'a', paragraphs: [paragraph('a1', 'Sample')] },
              { id: 'b', paragraphs: [paragraph('b1', 'Result')] },
            ],
          },
        ],
      },
      {
        kind: 'paragraph',
        id: 'image',
        style: 'Normal',
        runs: [
          {
            text: '\uFFFC',
            object: {
              kind: 'picture',
              format: 'png',
              alt: 'Sample picture',
              width: 288,
              height: 36,
              asset: addAsset(
                Uint8Array.from(atob(dot), (c) => c.charCodeAt(0)),
                'png',
              ),
            },
          },
          { text: '\uFFFC', object: { kind: 'note', note: 'n' } },
        ],
      },
      {
        kind: 'paragraph',
        ...paragraph('last', 'Conclusion'),
        style: 'Heading 1',
        columnBreakBefore: true,
      },
    ],
    notes: [{ id: 'n', kind: 'foot', paragraphs: [paragraph('source', 'Source note')] }],
    header: [paragraph('h', 'Lab report')],
    footer: [{ id: 'f', style: 'Footer', runs: [{ text: '\uFFFC', object: { kind: 'page' } }] }],
  });
  // The page has none of this engine's bytes: the file carries them (CHANGE-ASSET-001).
  await openFixture(page, 'Memo', model.toJsonWithAssets());
  await expect(documentText(page).getByRole('link', { name: 'Conclusion 2' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(paper(page)).toHaveCount(2);
  const first = paper(page).first();
  const heading = first.getByRole('paragraph').filter({ hasText: 'Evidence' });
  const table = first.getByRole('table', { name: 'Document table' });
  const picture = first.getByRole('img', { name: 'Sample picture' });
  const head = first.getByRole('group', { name: 'Header, page 1' }).getByRole('paragraph');
  const note = first.getByText('Source note', { exact: true });
  for (const el of [table, picture]) {
    const box = await el.boundingBox(),
      at = await heading.boundingBox();
    if (!box || !at) throw new Error('Expected the object and heading on page one');
    expect(Math.abs(box.x - at.x)).toBeLessThan(1);
    expect(Math.abs(box.width - 192)).toBeLessThan(1);
  }
  await expect(head).toHaveCSS('width', '624px');
  const source = await note.boundingBox(),
    image = await picture.boundingBox();
  if (!source || !image) throw new Error('Expected a footnote below the picture');
  expect(source.x).toBeLessThan(image.x);
  expect(source.y).toBeGreaterThan(image.y + image.height);
  await expect(paper(page).last().getByRole('group', { name: 'Footer, page 2' })).toHaveText('2');
});

test('[DOCS-LAYOUT-004] undo and redo of text that rewraps a column restore where the next paragraph sits', async ({
  page,
}) => {
  const { Document: LocalDocument, loadCoreNode } = await import('../../packages/core/src/node.ts');
  loadCoreNode();
  using model = LocalDocument.fromDoc({
    page: {
      width: 612,
      height: 792,
      margins: { top: 72, bottom: 72, left: 72, right: 72 },
      columns: { count: 2, spacing: 36 },
    },
    blocks: ['first', 'second', 'third'].map((id) => ({
      kind: 'paragraph' as const,
      ...paragraph(id, 'The column holds this paragraph. '.repeat(3)),
    })),
  });
  await openFixture(page, 'Columns', model.toJson());
  const text = page.getByRole('textbox', { name: 'Document', exact: true });
  const third = text.locator('[data-p="third"]').first();
  const top = async () => (await third.boundingBox())?.y;
  const before = await top();
  await text.locator('[data-p="first"]').first().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' More words that need another line in this column.');
  await expect.poll(top).toBeGreaterThan(before ?? 0);
  const after = await top();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(top).toBe(before);
  await page.keyboard.press('ControlOrMeta+y');
  await expect.poll(top).toBe(after);
});

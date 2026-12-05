import { expect, type Locator, type Page, test } from '@playwright/test';
import { addDocument, newDocument, paragraphs, tab, text } from './doc-fixtures.ts';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
test.beforeEach(async ({ page }) => newDocument(page));

async function point(paragraph: Locator, offset: number) {
  return paragraph.evaluate((p, n) => {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const length = node.textContent?.length ?? 0;
      if (!length) continue;
      if (n <= length) {
        const r = new Range();
        r.setStart(node, Math.min(n, length - 1));
        r.setEnd(node, Math.min(n + 1, length));
        const b = r.getBoundingClientRect();
        return { x: n === length ? b.right - 0.1 : b.left + 0.1, y: b.y + b.height / 2 };
      }
      n -= length;
    }
    throw Error('No character at this offset');
  }, offset);
}
type Point = { x: number; y: number };
async function drag(page: Page, from: Point, to: Point, count = 1) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ clickCount: count });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up({ clickCount: count });
}
const selected = (page: Page) => page.evaluate(() => getSelection()?.toString());
async function paste(page: Page, html: string, plain = '') {
  await text(page).evaluate(
    (el, [rich, raw]) => {
      const data = new DataTransfer();
      data.setData('text/html', rich ?? '');
      data.setData('text/plain', raw ?? '');
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      );
    },
    [html, plain],
  );
}

test('[DOCS-DRAG-001] move and copy highlighted text by mouse', async ({ page }) => {
  await page.keyboard.insertText('alpha beta gamma');
  const p = paragraphs(page).first();
  await drag(page, await point(p, 6), await point(p, 10));
  await expect.poll(() => selected(page)).toBe('beta');
  await drag(page, await point(p, 8), await point(p, 16));
  await expect(p).toHaveText('alpha  gammabeta');
  await drag(page, await point(p, 12), await point(p, 16));
  await page.keyboard.down('Alt');
  await drag(page, await point(p, 14), await point(p, 0));
  await page.keyboard.up('Alt');
  await expect(p).toHaveText('betaalpha  gammabeta');
});

const imageHtml =
  '<img alt="sample" src="data:image/svg+xml;base64,' +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="20"/>').toString(
    'base64',
  ) +
  '">';
test('[DOCS-DRAG-002] move and copy a picture between paragraphs', async ({ page }) => {
  await paste(page, imageHtml);
  await expect(text(page).getByRole('img')).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('target');
  const img = text(page).getByRole('img').first();
  async function center() {
    const b = await img.boundingBox();
    if (!b) throw Error('Expected the picture');
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  await img.click();
  await drag(page, await center(), await point(paragraphs(page).last(), 3));
  await expect(paragraphs(page).last().getByRole('img')).toHaveCount(1);
  await page.keyboard.down('Alt');
  await drag(page, await center(), await point(paragraphs(page).last(), 6));
  await page.keyboard.up('Alt');
  await expect(text(page).getByRole('img')).toHaveCount(2);
});

test('[DOCS-DRAG-003] external text drops at the pointer', async ({ page }) => {
  await page.keyboard.insertText('beforeafter');
  const pos = await point(paragraphs(page).first(), 6);
  await text(page).evaluate((el, { x, y }) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', ' middle ');
    el.dispatchEvent(
      new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        dataTransfer,
      }),
    );
  }, pos);
  await expect(paragraphs(page)).toHaveText(['before middle after']);
});

test('[DOCS-DRAG-004] word extension, sentence and margin selection', async ({ page }) => {
  await page.keyboard.insertText('One two three. Four five.');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Next');
  const p = paragraphs(page).first();
  const word = await point(p, 5);
  await page.mouse.click(word.x, word.y);
  await drag(page, word, await point(p, 9), 2);
  await expect.poll(() => selected(page)).toBe('two three');
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.click(word.x, word.y);
  await page.keyboard.up('ControlOrMeta');
  await expect.poll(async () => (await selected(page))?.trim()).toBe('One two three.');
  const left = (await point(p, 0)).x - 20;
  await page.mouse.click(left, word.y, { clickCount: 2 });
  await expect.poll(() => selected(page)).toBe('One two three. Four five.');
  await page.mouse.click(left, word.y, { clickCount: 3 });
  await expect.poll(() => selected(page)).toContain('Next');
});

test('[DOCS-DRAG-005] sheet cells and cut passage retain table structure across documents', async ({
  page,
}) => {
  await page.keyboard.insertText('before');
  await tab(page, 'Sheet1').click({ position: { x: 8, y: 8 } });
  const grid = page.getByRole('grid', { name: 'Sheet', exact: true });
  for (const [ref, value] of [
    ['A1', 'Red'],
    ['B1', '42'],
    ['A2', 'Blue'],
    ['B2', '73'],
  ] as const) {
    await grid.getByRole('gridcell', { name: ref, exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Cell input' });
    await input.fill(value);
    await input.press('Enter');
  }
  await grid.getByRole('gridcell', { name: 'A1', exact: true }).click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ControlOrMeta+c');
  await tab(page, 'Document1').click({ position: { x: 8, y: 8 } });
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+v');
  const cells = text(page).getByRole('cell');
  await expect(cells).toHaveText(['Red', '42', 'Blue', '73']);
  await paragraphs(page).last().click();
  await page.keyboard.insertText('after');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+x');
  await expect(cells).toHaveCount(0);
  await addDocument(page);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cells).toHaveText(['Red', '42', 'Blue', '73']);
  await cells.first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Table' }).click();
  await expect(cells).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cells).toHaveCount(4);
});

test('[DOCS-DRAG-006] captions, embedded image and hyperlink paste together', async ({ page }) => {
  await paste(
    page,
    '<p>Before' +
      imageHtml +
      '<a href="https://example.com" style="color:red;font-size:20pt">After</a></p>',
  );
  const p = paragraphs(page).first();
  await expect(p).toHaveText('BeforeAfter');
  await expect(p.getByRole('img')).toBeVisible();
  await expect(p.getByText('After', { exact: true })).toHaveCSS('font-size', '26.6667px');
  await expect(p.getByRole('link', { name: 'After' })).toHaveAttribute(
    'href',
    'https://example.com',
  );
  await page.keyboard.press('ControlOrMeta+Alt+v');
  await expect(page.getByRole('dialog', { name: 'Paste Special' })).toBeVisible();
});

test('[DOCS-DRAG-007] undo and redo a paste over a backward selection', async ({ page }) => {
  await page.keyboard.insertText('alpha beta gamma');
  const p = paragraphs(page).first();
  await drag(page, await point(p, 10), await point(p, 6));
  await paste(page, '', 'one\ntwo');
  await expect(paragraphs(page)).toHaveText(['alpha one', 'two gamma']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => selected(page)).toBe('beta');
  await expect.poll(() => page.evaluate(() => getSelection()?.anchorOffset)).toBe(10);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await page.keyboard.insertText('!');
  await expect(paragraphs(page)).toHaveText(['alpha one', 'two! gamma']);
});

test('[DOCS-DRAG-008] right-click copy and cut act on the highlight', async ({ page }) => {
  await page.keyboard.insertText('alpha beta gamma');
  const p = paragraphs(page).first();
  await drag(page, await point(p, 6), await point(p, 10));
  const pos = await point(p, 8);
  await page.mouse.click(pos.x, pos.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Cut', exact: true }).click();
  await expect(p).toHaveText('alpha  gamma');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('beta');
});

for (const [name, key] of [
  ['Header, page 1', ''],
  ['Footer, page 1', ''],
  ['Footnote 1', 'f'],
  ['Endnote i', 'd'],
] as const) {
  test('[DOCS-DRAG-001] dragging within ' + name, async ({ page }) => {
    if (key) await page.keyboard.press('ControlOrMeta+Alt+' + key);
    else await page.getByRole('group', { name, exact: true }).dblclick();
    const p = page.getByRole('textbox', { name, exact: true }).getByRole('paragraph').first();
    await page.keyboard.insertText('move here');
    await expect(p).toHaveText('move here');
    await drag(page, await point(p, 0), await point(p, 4));
    await expect.poll(() => selected(page)).toBe('move');
    await drag(page, await point(p, 2), await point(p, 9));
    await expect(p).toHaveText(' heremove');
  });
}

test('[DOCS-DRAG-002] the corner handle moves and copies the whole table', async ({ page }) => {
  await page.keyboard.insertText('Before');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('gridcell', { name: '1 x 1 Table', exact: true }).click();
  await page.keyboard.insertText('cell');
  await paragraphs(page).last().click();
  await page.keyboard.insertText('After');
  const tbl = text(page).getByRole('table').first();
  async function handle() {
    await tbl.hover();
    const b = await tbl.getByRole('button', { name: 'Select table', exact: true }).boundingBox();
    if (!b) throw Error('Expected the table handle');
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  await drag(page, await handle(), await point(paragraphs(page).first(), 0));
  await expect(paragraphs(page).first()).toHaveText('cell');
  await page.keyboard.down('Alt');
  await drag(page, await handle(), await point(paragraphs(page).last(), 5));
  await page.keyboard.up('Alt');
  await expect(text(page).getByRole('cell')).toHaveText(['cell', 'cell']);
});

test('[DOCS-DRAG-002] dragging up to a picture includes it with the preceding text', async ({
  page,
}) => {
  await paste(page, '<p>Before' + imageHtml + 'After</p>');
  const img = text(page).getByRole('img');
  await expect(img).toBeVisible();
  const box = await img.boundingBox();
  if (!box) throw Error('Expected the picture');
  await drag(page, await point(paragraphs(page).first(), 2), {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  });
  const html = await text(page).evaluate((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return data.getData('text/html');
  });
  expect(html).toContain('fore');
  expect(html).toContain('<img');
  expect(html).not.toContain('After');
});

test('[DOCS-DRAG-003] a text file drops between the pointed characters', async ({ page }) => {
  await page.keyboard.insertText('ab');
  const pos = await point(paragraphs(page).first(), 1);
  await text(page).evaluate((el, { x, y }) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['one\ntwo'], 'words.txt', { type: 'text/plain' }));
    el.dispatchEvent(
      new DragEvent('drop', {
        clientX: x,
        clientY: y,
        dataTransfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, pos);
  await expect(paragraphs(page)).toHaveText(['aone', 'twob']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['ab']);
});

test('[DOCS-DRAG-004] a margin drag takes complete lines and keeps scrolling at the edge', async ({
  page,
}) => {
  const lines = Array.from({ length: 75 }, (_, i) => 'Paragraph ' + (i + 1));
  await paste(page, '', lines.join('\n'));
  await expect(paragraphs(page)).toHaveCount(lines.length);
  await page.keyboard.press('Control+Home');
  await paragraphs(page).first().scrollIntoViewIfNeeded();
  const start = await point(paragraphs(page).first(), 0);
  const end = await point(paragraphs(page).nth(1), 3);
  await page.mouse.move(start.x - 20, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await expect.poll(() => selected(page)).toMatch(/^Paragraph 1\s+Paragraph 2$/);
  const view = page.getByRole('region', { name: 'Document pages' });
  const bounds = await view.boundingBox();
  if (!bounds) throw Error('Expected the scroll area');
  await page.mouse.move(end.x, bounds.y + bounds.height - 1);
  await expect.poll(() => selected(page)).toContain('Paragraph 40');
  await page.mouse.up();
});

test('[DOCS-DRAG-006] a picture file and a formatted caption paste in one step', async ({
  page,
}) => {
  await text(page).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/html', '<p><b>Caption</b></p>');
    data.items.add(
      new File(['<svg xmlns="http://www.w3.org/2000/svg" width="20" height="12"/>'], 'clip.svg', {
        type: 'image/svg+xml',
      }),
    );
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(paragraphs(page)).toHaveText(['Caption']);
  await expect(text(page).getByRole('img')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['']);
  await expect(text(page).getByRole('img')).toHaveCount(0);
});

test('[DOCS-DRAG-001] a multiline backward selection moves once and undo restores its direction', async ({
  page,
}) => {
  await paste(page, '', 'leftABC\nDEFright\ntarget');
  const ps = paragraphs(page);
  await drag(page, await point(ps.nth(1), 3), await point(ps.first(), 4));
  await drag(page, await point(ps.first(), 5), await point(ps.last(), 6));
  await expect(ps).toHaveText(['leftright', 'targetABC', 'DEF']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(ps).toHaveText(['leftABC', 'DEFright', 'target']);
  await expect.poll(() => selected(page)).toMatch(/^ABC\s+DEF$/);
  await expect
    .poll(() => page.evaluate(() => getSelection()?.anchorNode?.textContent))
    .toBe('DEFright');
});

test('[DOCS-DRAG-005] a plain TSV range retains empty cells and columns', async ({ page }) => {
  await paste(page, '', 'Red\t\t42\nBlue\tgreen\t73');
  await expect(text(page).getByRole('cell')).toHaveText(['Red', '', '42', 'Blue', 'green', '73']);
});

test('[DOCS-DRAG-006] Paste Special inserts the chosen clipboard representation', async ({
  page,
}) => {
  await page.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob(['<p><b>formatted</b></p>'], { type: 'text/html' }),
        'text/plain': new Blob(['plain'], { type: 'text/plain' }),
      }),
    ]),
  );
  await page.keyboard.press('ControlOrMeta+Alt+v');
  const dialog = page.getByRole('dialog', { name: 'Paste Special' });
  await dialog
    .getByRole('combobox', { name: 'Paste as' })
    .selectOption({ label: 'Keep Text Only' });
  await dialog.getByRole('button', { name: 'Paste', exact: true }).click();
  await expect(paragraphs(page)).toHaveText(['plain']);
});

test('[DOCS-DRAG-007] undoing a multiline insertion resumes typing at the original offset', async ({
  page,
}) => {
  await page.keyboard.insertText('alpha charlie');
  const p = paragraphs(page).first();
  const pos = await point(p, 6);
  await page.mouse.click(pos.x, pos.y);
  await paste(page, '', 'one\ntwo');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.insertText('!');
  await expect(p).toHaveText('alpha !charlie');
});

test('[DOCS-DRAG-006] a plain caption can accompany an image-only HTML representation', async ({
  page,
}) => {
  await paste(page, imageHtml, 'Plain caption');
  await expect(text(page).getByRole('img')).toBeVisible();
  await expect(paragraphs(page)).toHaveText(['Plain caption']);
});

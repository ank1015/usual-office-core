import { expect, type Page, test } from '@playwright/test';

import { newDocument, paragraphs, text } from './doc-fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: 'Document pages' });
const margin = (page: Page, name: string) => canvas(page).getByRole('group', { name, exact: true });
const key = (page: Page, chord: string) => page.keyboard.press(chord);

function ribbon(page: Page, name: string) {
  return page
    .getByRole('tablist', { name: 'Document commands' })
    .getByRole('tab', { name, exact: true });
}

async function choose(page: Page, menu: string, item: string) {
  await button(page, menu).click();
  await page
    .getByRole('menu', { name: menu, exact: true })
    .getByText(item, { exact: true })
    .click();
}

async function seed(page: Page, lines: string[]) {
  await newDocument(page);
  for (const [i, line] of lines.entries()) {
    if (i > 0) await key(page, 'Enter');
    await page.keyboard.insertText(line);
  }
  await expect(paragraphs(page)).toHaveText(lines);
}

async function at(page: Page, paragraph: number, offset: number) {
  await key(page, 'Control+Home');
  for (let i = 0; i < paragraph; i++) await key(page, 'Control+ArrowDown');
  for (let i = 0; i < offset; i++) await key(page, 'ArrowRight');
}

async function clickInMargin(
  page: Page,
  name: string,
  across: number,
  down: number,
  double = false,
) {
  const edge = margin(page, name);
  await edge.scrollIntoViewIfNeeded();
  const box = await edge.boundingBox();
  if (!box) throw new Error('Expected a page margin');
  const point = [box.x + box.width * across, box.y + box.height * down] as const;
  if (double) await page.mouse.dblclick(...point);
  else await page.mouse.click(...point);
}

async function zoomTo(page: Page, zoom: number) {
  if (zoom === 100) return;
  await ribbon(page, 'View').click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).click();
  await page.getByRole('menuitemradio', { name: zoom + '%', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Zoom', exact: true })).toHaveText(zoom + '%');
}

for (const zoom of [50, 100, 150]) {
  test(`[DOCS-KEY-001] top and bottom margins land in body text at ${zoom}%`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seed(page, ['Alpha']);
    await key(page, 'Control+Enter');
    await page.keyboard.insertText('Bravo');
    await expect(paragraphs(page)).toHaveText(['Alpha', 'Bravo']);
    await zoomTo(page, zoom);
    await clickInMargin(page, 'Footer, page 1', 0.5, 0.5);
    await expect(text(page)).toBeFocused();
    await page.keyboard.type('Q');
    await expect(paragraphs(page)).toHaveText(['AlphaQ', 'Bravo']);
    await clickInMargin(page, 'Header, page 2', 0.5, 0.5);
    await page.keyboard.type('R');
    await expect(paragraphs(page)).toHaveText(['AlphaQ', 'RBravo']);
  });

  test(`[DOCS-KEY-002] grey page edges preserve the selection at ${zoom}%`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seed(page, ['Alpha']);
    await key(page, 'Control+Enter');
    await page.keyboard.insertText('Bravo');
    await expect(paragraphs(page)).toHaveText(['Alpha', 'Bravo']);
    await zoomTo(page, zoom);
    await at(page, 0, 2);
    await key(page, 'Shift+ArrowRight');
    const footer = margin(page, 'Footer, page 1');
    await footer.scrollIntoViewIfNeeded();
    const a = await footer.boundingBox();
    const b = await margin(page, 'Header, page 2').boundingBox();
    if (!a || !b) throw new Error('Expected margins on both pages');
    await page.mouse.click(a.x + a.width / 2, (a.y + a.height + b.y) / 2);
    await expect(text(page)).toBeFocused();
    await page.keyboard.type('Q');
    await expect(paragraphs(page)).toHaveText(['AlQha', 'Bravo']);
    await footer.scrollIntoViewIfNeeded();
    const edge = await footer.boundingBox();
    if (!edge) throw new Error('Expected the left page edge');
    await page.mouse.click(edge.x - 8, edge.y + edge.height / 2);
    await expect(text(page)).toBeFocused();
    await page.keyboard.type('R');
    await expect(paragraphs(page)).toHaveText(['AlQRha', 'Bravo']);
  });
}

test('[DOCS-KEY-002] the gap between pages of one paragraph keeps its original selection', async ({
  page,
}) => {
  const line = 'Alpha beta gamma '.repeat(400);
  await newDocument(page);
  await page.keyboard.insertText(line);
  const footer = margin(page, 'Footer, page 1');
  const header = margin(page, 'Header, page 2');
  await expect(header).toBeAttached();
  await at(page, 0, 2);
  await key(page, 'Shift+ArrowRight');
  await footer.scrollIntoViewIfNeeded();
  const a = await footer.boundingBox();
  const b = await header.boundingBox();
  if (!a || !b) throw new Error('Expected the two paper edges');
  await page.mouse.click(a.x + a.width / 2, (a.y + a.height + b.y) / 2);
  await page.keyboard.type('Q');
  await expect(paragraphs(page).first()).toContainText('AlQha beta gamma');
});

test('[DOCS-KEY-001] the left margin selects one wrapped line and the right places the caret', async ({
  page,
}) => {
  await seed(page, ['Alpha '.repeat(20) + 'Bravo']);
  const first = paragraphs(page).first();
  const header = await margin(page, 'Header, page 1').boundingBox();
  const line = await first.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const lines = Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
    const last = lines.at(-1);
    if (!last || lines.length < 2) throw new Error('Expected a wrapped paragraph');
    return last.y + last.height / 2;
  });
  if (!header) throw new Error('Expected the paper edges');
  await page.mouse.click(header.x + 12, line);
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString()))
    .toMatch(/^Alpha .*Bravo$/);
  await expect.poll(() => page.evaluate(() => getSelection()?.toString().length)).toBeLessThan(100);
  await page.mouse.click(header.x + header.width - 12, line);
  await page.keyboard.type('Q');
  await expect(first).toHaveText('Alpha '.repeat(20) + 'BravoQ');
});

test('[DOCS-KEY-001] double-clicking a header preserves the body position on Escape', async ({
  page,
}) => {
  await seed(page, ['Alpha']);
  await at(page, 0, 2);
  await clickInMargin(page, 'Header, page 1', 0.5, 0.5, true);
  await expect(canvas(page).getByRole('textbox', { name: 'Header, page 1' })).toBeFocused();
  await page.keyboard.type('Header');
  await key(page, 'Escape');
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('Q');
  await expect(paragraphs(page)).toHaveText(['AlQpha']);
});

for (const style of ['Heading 2', 'Bullets']) {
  test(`[DOCS-KEY-003] Shift+Enter keeps one ${style} paragraph`, async ({ page }) => {
    await seed(page, ['Alpha']);
    if (style === 'Bullets') await button(page, 'Bullets').click();
    else {
      await button(page, 'Styles list').click();
      await page
        .getByRole('menu', { name: 'Styles', exact: true })
        .getByRole('menuitemradio', { name: style, exact: true })
        .click();
    }
    await at(page, 0, 2);
    await key(page, 'Shift+ArrowRight');
    const first = paragraphs(page).first();
    const singleLine = await first.boundingBox();
    if (!singleLine) throw new Error('Expected a line of text');
    await key(page, 'Shift+Enter');
    await expect(paragraphs(page)).toHaveCount(1);
    await expect
      .poll(async () => (await first.boundingBox())?.height ?? 0)
      .toBeGreaterThan(singleLine.height + 8);
    await page.keyboard.type('Q');
    await expect(first).toHaveText('Al Qha');
    await key(page, 'ArrowLeft');
    await key(page, 'Backspace');
    await expect(first).toHaveText('AlQha');
    await key(page, 'ControlOrMeta+z');
    await expect(first).toHaveText('Al Qha');
    await key(page, 'ArrowLeft');
    await key(page, 'Delete');
    await expect(first).toHaveText('AlQha');
  });
}

test('[DOCS-KEY-003] typing on a trailing manual break creates text on its new line', async ({
  page,
}) => {
  await seed(page, ['Alpha']);
  const first = paragraphs(page).first();
  const singleLine = await first.boundingBox();
  if (!singleLine) throw new Error('Expected a line of text');
  await key(page, 'Shift+Enter');
  await expect(paragraphs(page)).toHaveCount(1);
  await expect
    .poll(async () => (await first.boundingBox())?.height ?? 0)
    .toBeGreaterThan(singleLine.height + 8);
  await expect
    .poll(() =>
      first.evaluate((element) => {
        const caret = getSelection();
        if (!caret?.focusNode || !caret.rangeCount) return 0;
        const range = caret.getRangeAt(0);
        const rect =
          range.getClientRects()[0] ??
          (caret.focusNode instanceof Element
            ? caret.focusNode.getBoundingClientRect()
            : undefined);
        return rect ? rect.top - element.getBoundingClientRect().top : 0;
      }),
    )
    .toBeGreaterThan(8);
  await key(page, 'ControlOrMeta+z');
  await expect(first).toHaveText('Alpha');
  await key(page, 'Shift+Enter');
  await page.keyboard.type('Bravo');
  await expect(first).toHaveText('Alpha Bravo');
});

test('[DOCS-KEY-004] Tab inserts an editable tab and the next paragraph keeps its indent', async ({
  page,
}) => {
  await seed(page, ['Alpha']);
  const first = paragraphs(page).first();
  await key(page, 'Home');
  await key(page, 'Tab');
  await expect.poll(() => first.textContent()).toBe('\tAlpha');
  await key(page, 'End');
  await key(page, 'Enter');
  await page.keyboard.type('Bravo');
  await expect(paragraphs(page).nth(1)).toHaveCSS('padding-left', '0px');
  await expect.poll(() => paragraphs(page).nth(1).textContent()).toBe('Bravo');
});

async function selection(page: Page) {
  return text(page).evaluate((root) => {
    const ps = Array.from(root.querySelectorAll('p'));
    const sel = getSelection();
    if (!sel?.anchorNode || !sel.focusNode) return undefined;
    const point = (node: Node, offset: number) => {
      const paragraph = ps.find((p) => p.contains(node));
      if (!paragraph) return undefined;
      const range = document.createRange();
      range.setStart(paragraph, 0);
      range.setEnd(node, offset);
      return [ps.indexOf(paragraph), range.toString().length];
    };
    return [point(sel.anchorNode, sel.anchorOffset), point(sel.focusNode, sel.focusOffset)];
  });
}

test('[DOCS-KEY-005] paragraph and line chords move or extend from the original anchor', async ({
  page,
}) => {
  await seed(page, ['First', 'Middle text', 'Last']);
  for (const modifier of ['Meta', 'Control']) {
    for (const [direction, first, second] of [
      ['Up', modifier === 'Meta' ? [0, 0] : [1, 0], [0, 0]],
      ['Down', [2, 0], [2, 4]],
    ] as const) {
      await at(page, 0, 0);
      await key(page, 'ArrowDown');
      await key(page, 'Home');
      for (let i = 0; i < 3; i++) await key(page, 'ArrowRight');
      await key(page, modifier + '+Shift+Arrow' + direction);
      await expect.poll(() => selection(page)).toEqual([[1, 3], first]);
      await key(page, modifier + '+Shift+Arrow' + direction);
      await expect.poll(() => selection(page)).toEqual([[1, 3], second]);
    }
  }
  await at(page, 1, 3);
  await key(page, 'Meta+Shift+ArrowRight');
  await expect
    .poll(() => selection(page))
    .toEqual([
      [1, 3],
      [1, 11],
    ]);
  await key(page, 'Meta+ArrowLeft');
  await expect
    .poll(() => selection(page))
    .toEqual([
      [1, 0],
      [1, 0],
    ]);
});

test('[DOCS-KEY-006] words and adjacent punctuation have separate keyboard stops', async ({
  page,
}) => {
  await seed(page, ['alpha beta,delta gamma']);
  for (const modifier of ['Control']) {
    await at(page, 0, 8);
    await key(page, modifier + '+Shift+ArrowRight');
    await expect
      .poll(() => selection(page))
      .toEqual([
        [0, 8],
        [0, 10],
      ]);
    await key(page, modifier + '+Shift+ArrowRight');
    await expect
      .poll(() => selection(page))
      .toEqual([
        [0, 8],
        [0, 11],
      ]);
    await key(page, modifier + '+Shift+ArrowLeft');
    await expect
      .poll(() => selection(page))
      .toEqual([
        [0, 8],
        [0, 10],
      ]);
  }
  await at(page, 0, 8);
  await key(page, 'Alt+ArrowRight');
  await expect
    .poll(() => selection(page))
    .toEqual([
      [0, 10],
      [0, 10],
    ]);
  await at(page, 0, 8);
  await key(page, 'Alt+Delete');
  await expect(paragraphs(page)).toHaveText(['alpha be,delta gamma']);
  await key(page, 'Control+Backspace');
  await expect(paragraphs(page)).toHaveText(['alpha ,delta gamma']);
});

test('[DOCS-KEY-007] vertical movement crosses columns with its horizontal position', async ({
  page,
}) => {
  await seed(page, ['Alpha textAlpha text']);
  await at(page, 0, 10);
  await ribbon(page, 'Layout').click();
  await choose(page, 'Columns', 'Two');
  await choose(page, 'Breaks', 'Column');
  const ps = paragraphs(page);
  await expect(ps).toHaveText(['Alpha text', 'Alpha text']);
  await expect
    .poll(async () => (await ps.last().boundingBox())?.x ?? 0)
    .toBeGreaterThan((await ps.first().boundingBox())?.x ?? 0);
  await at(page, 0, 4);
  await key(page, 'ArrowDown');
  await expect
    .poll(() => selection(page))
    .toEqual([
      [1, 4],
      [1, 4],
    ]);
  await key(page, 'Shift+ArrowUp');
  await expect
    .poll(() => selection(page))
    .toEqual([
      [1, 4],
      [0, 4],
    ]);
});

test('[DOCS-KEY-007] a short first line in the next column preserves the preferred position', async ({
  page,
}) => {
  await seed(page, ['Alpha textX', 'Alpha text']);
  await at(page, 0, 10);
  await ribbon(page, 'Layout').click();
  await choose(page, 'Columns', 'Two');
  await choose(page, 'Breaks', 'Column');
  await at(page, 0, 4);
  await key(page, 'Shift+ArrowDown');
  await expect
    .poll(() => selection(page))
    .toEqual([
      [0, 4],
      [1, 1],
    ]);
  await key(page, 'Shift+ArrowDown');
  await expect
    .poll(() => selection(page))
    .toEqual([
      [0, 4],
      [2, 4],
    ]);
});

test('[DOCS-KEY-008] ribbon, dialog, tab and insert actions return the writing position', async ({
  page,
}) => {
  await seed(page, ['abcdef']);
  await at(page, 0, 3);
  await button(page, 'Bold').click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('B');
  await button(page, 'Styles list').click();
  await key(page, 'Escape');
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('S');

  await ribbon(page, 'Layout').click();
  await choose(page, 'Margins', 'Custom Margins…');
  const dialog = page.getByRole('dialog', { name: 'Custom Margins' });
  await dialog.getByRole('spinbutton', { name: 'Top', exact: true }).fill('0.8');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('D');

  await expect(text(page)).toBeFocused();
  await page.keyboard.type('T');

  await ribbon(page, 'Insert').click();
  await choose(page, 'Symbol', '©');
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('I');
  await button(page, 'Page Break').click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('P');
  await expect(paragraphs(page)).toHaveText(['abcBSDT©I', 'Pdef']);
});

test('[DOCS-KEY-009] inserting contents splits the paragraph at the writing position', async ({
  page,
}) => {
  await seed(page, ['abcdef']);
  await at(page, 0, 3);
  await ribbon(page, 'References').click();
  await button(page, 'Insert Table of Contents').click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type('Q');
  await expect(paragraphs(page)).toHaveText(['abc', 'Qdef']);
  const toc = text(page).getByRole('navigation', { name: 'Table of Contents' });
  const before = await paragraphs(page).first().boundingBox();
  const after = await paragraphs(page).last().boundingBox();
  const box = await toc.boundingBox();
  if (!before || !after || !box) throw new Error('Expected text on either side of the contents');
  expect(before.y).toBeLessThan(box.y);
  expect(after.y).toBeGreaterThan(box.y);
  await key(page, 'ControlOrMeta+z');
  await key(page, 'ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['abcdef']);
  await expect(toc).toHaveCount(0);
});

test('[DOCS-KEY-009] contents at the start of an empty document leaves its paragraph for typing', async ({
  page,
}) => {
  await newDocument(page);
  await ribbon(page, 'References').click();
  await button(page, 'Insert Table of Contents').click();
  await page.keyboard.type('After');
  await expect(paragraphs(page)).toHaveText(['After']);
  const contents = await text(page)
    .getByRole('navigation', { name: 'Table of Contents' })
    .boundingBox();
  const paragraph = await paragraphs(page).first().boundingBox();
  if (!contents || !paragraph) throw new Error('Expected contents followed by a writing position');
  expect(paragraph.y).toBeGreaterThan(contents.y);
});

for (const mac of [true, false]) {
  test(`[DOCS-KEY-012] document zoom and script use separate physical keys on ${mac ? 'Mac' : 'Windows'}`, async ({
    page,
  }) => {
    await page.addInitScript(
      (apple) =>
        Object.defineProperty(navigator, 'platform', { value: apple ? 'MacIntel' : 'Win32' }),
      mac,
    );
    await newDocument(page);
    const mod = mac ? 'Meta' : 'Control';
    const zoom = page.getByRole('button', { name: 'Zoom', exact: true });
    await key(page, mod + '+Equal');
    await expect(zoom).toHaveText('110%');
    await key(page, mod + '+Shift+Equal');
    await expect(zoom).toHaveText('120%');
    await key(page, mod + '+Minus');
    await expect(zoom).toHaveText('110%');
    await key(page, mod + '+Digit0');
    await expect(zoom).toHaveText('100%');
    await key(page, mod + '+Alt+Digit0');
    await expect(button(page, 'Fit')).toHaveAttribute('aria-pressed', 'true');
    await key(page, 'Control+Comma');
    await page.keyboard.type('x');
    await expect(paragraphs(page).first().getByText('x', { exact: true })).toHaveCSS(
      'vertical-align',
      'sub',
    );
  });
}

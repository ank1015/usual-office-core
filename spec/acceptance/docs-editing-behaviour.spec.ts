import { expect, test, type Page } from '@playwright/test';
import { Document as LocalDocument, loadCoreNode } from '../../packages/core/src/node.ts';
import { newDocument, openFixture, paragraphs, text } from './doc-fixtures.ts';

const pageSetup = {
  width: 612,
  height: 792,
  margins: { top: 72, bottom: 72, left: 72, right: 72 },
};
const p = (id: string, value: string) => ({
  id,
  style: 'Normal',
  runs: [{ text: value }],
});
const fixture = (page: Page, blocks: unknown[], parts = {}) =>
  openFixture(
    page,
    'Editing fixture',
    JSON.stringify({ version: 1, doc: { page: pageSetup, blocks, ...parts } }),
  );
const key = (page: Page, chord: string) => page.keyboard.press(chord);
const insert = async (page: Page) => {
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
};

test('[DOCS-KEY-010] End and Backspace at a terminal footnote', async ({ page }) => {
  await fixture(
    page,
    [
      {
        ...p('body', ''),
        runs: [{ text: 'Reference' }, { text: '\uFFFC', object: { kind: 'note', note: 'n' } }],
      },
      { ...p('heading', 'Following heading'), style: 'Heading 2' },
    ],
    { notes: [{ id: 'n', kind: 'foot', paragraphs: [p('note', 'Footnote text')] }] },
  );
  await expect(text(page)).toBeFocused();
  await key(page, 'Control+Home');
  await key(page, 'End');
  await key(page, 'Backspace');
  await expect(paragraphs(page)).toHaveText(['Reference', 'Following heading']);
  await key(page, 'ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['Reference1', 'Following heading']);
});

test('[DOCS-EDIT-006] Enter keeps character formatting and imported paragraph settings', async ({
  page,
}) => {
  loadCoreNode();
  using imported = LocalDocument.fromDoc({
    page: pageSetup,
    blocks: [
      {
        ...p('imported', ''),
        kind: 'paragraph',
        style: 'No Spacing',
        lineSpacing: 1.5,
        align: 'right',
        runs: [{ text: 'Imported', font: 'Georgia', size: 16, bold: true, italic: true }],
      },
    ],
  });
  await page.goto('/');
  await page.getByLabel('Import Word document').setInputFiles({
    name: 'Continued.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from(imported.docx('Continued')),
  });
  await expect(text(page)).toBeFocused();
  await key(page, 'End');
  await key(page, 'Enter');
  await key(page, 'Enter');
  await key(page, 'ControlOrMeta+z');
  await key(page, 'ControlOrMeta+Shift+z');
  await expect(page.getByRole('button', { name: 'Styles', exact: true })).toContainText(
    'No Spacing',
  );
  await page.keyboard.insertText('Continued');
  const continued = text(page).getByText('Continued', { exact: true });
  await expect(continued).toHaveCSS('font-family', /Georgia/);
  await expect(continued).toHaveCSS('font-size', '21.3333px');
  await expect(continued).toHaveCSS('font-weight', '700');
  await expect(continued).toHaveCSS('font-style', 'italic');
  await expect(paragraphs(page).last()).toHaveCSS('text-align', 'right');
  const spacing = await paragraphs(page)
    .first()
    .evaluate((line) => getComputedStyle(line).lineHeight);
  await expect(paragraphs(page).last()).toHaveCSS('line-height', spacing);
});

test('[DOCS-EDIT-006] typing after Enter keeps the marks on the left of a split', async ({
  page,
}) => {
  await fixture(page, [
    {
      ...p('mixed', ''),
      runs: [
        { text: 'Bold', bold: true },
        { text: 'Italic', italic: true },
      ],
    },
  ]);
  await expect(text(page)).toBeFocused();
  await key(page, 'Control+Home');
  for (let i = 0; i < 4; i++) await key(page, 'ArrowRight');
  await key(page, 'Enter');
  await page.keyboard.insertText('Typed');
  await expect(paragraphs(page)).toHaveText(['Bold', 'TypedItalic']);
  const typed = text(page).getByText('Typed', { exact: true });
  await expect(typed).toHaveCSS('font-weight', '700');
  await expect(typed).toHaveCSS('font-style', 'normal');
  await expect(text(page).getByText('Italic', { exact: true })).toHaveCSS('font-style', 'italic');
});

async function letterCenter(page: Page, label: string, offset: number) {
  return text(page)
    .getByText(label, { exact: true })
    .evaluate((element, at) => {
      const node = element.firstChild;
      if (!node) throw new Error('Expected a text run');
      const range = new Range();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, offset);
}

test('[DOCS-DRAG-001] moving all text removes the emptied source paragraph', async ({ page }) => {
  await fixture(page, [p('one', 'Moving'), p('two', 'Target')]);
  await expect(text(page)).toBeFocused();
  await key(page, 'Control+Home');
  await key(page, 'Shift+End');
  const source = await letterCenter(page, 'Moving', 2);
  const target = await letterCenter(page, 'Target', 2);
  await page.mouse.move(source.x, source.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await page.mouse.up();
  await expect(paragraphs(page)).toHaveCount(1);
  await expect(paragraphs(page).first()).toHaveText(/^Ta(?:rMoving|Movingr)get$/);
  await key(page, 'ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['Moving', 'Target']);
});

test('[DOCS-DRAG-001] moving a paragraph into a cell removes it from the body', async ({
  page,
}) => {
  await fixture(page, [
    p('one', 'Moving'),
    {
      kind: 'table',
      id: 'table',
      columns: [144],
      rows: [{ id: 'row', cells: [{ id: 'cell', paragraphs: [p('c', 'Target')] }] }],
    },
    p('after', 'After'),
  ]);
  await expect(text(page)).toBeFocused();
  await key(page, 'Control+Home');
  await key(page, 'Shift+End');
  const source = await letterCenter(page, 'Moving', 2);
  const target = await letterCenter(page, 'Target', 2);
  await page.mouse.move(source.x, source.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await page.mouse.up();
  await expect(paragraphs(page)).toHaveCount(2);
  await expect(text(page).getByRole('cell')).toHaveText(/^Ta(?:rMoving|Movingr)get$/);
  await key(page, 'ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['Moving', 'Target', 'After']);
});

test('[DOCS-INSERT-005] link addresses accept bare emails and auto-link on Space and Enter', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Contact');
  await key(page, 'Shift+Home');
  await key(page, 'ControlOrMeta+k');
  await page.getByRole('textbox', { name: 'Address' }).fill('a@b.com');
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(text(page).getByRole('link', { name: 'Contact' })).toHaveAttribute(
    'href',
    'mailto:a@b.com',
  );
  await page.keyboard.insertText(' First+tag@example.com ');
  await page.keyboard.insertText('last@example.org');
  await key(page, 'Enter');
  await expect(text(page).getByRole('link', { name: 'First+tag@example.com' })).toHaveAttribute(
    'href',
    'mailto:First+tag@example.com',
  );
  await expect(text(page).getByRole('link', { name: 'last@example.org' })).toHaveAttribute(
    'href',
    'mailto:last@example.org',
  );
});

test('[DOCS-INSERT-001] Page Break is unavailable in cells, headers and footers', async ({
  page,
}) => {
  await fixture(
    page,
    [
      p('body', 'Ordinary'),
      {
        kind: 'table',
        id: 'table',
        columns: [144],
        rows: [{ id: 'row', cells: [{ id: 'cell', paragraphs: [p('c', 'Cell text')] }] }],
      },
      p('after', 'After'),
    ],
    { header: [p('h', 'Header text')], footer: [p('f', 'Footer text')] },
  );
  await insert(page);
  const button = page.getByRole('button', { name: 'Page Break', exact: true });
  await expect(button).toBeEnabled();
  await text(page).getByRole('cell').getByText('Cell text').click();
  await expect(button).toBeDisabled();
  await key(page, 'ControlOrMeta+Enter');
  await expect(text(page).getByRole('cell').getByRole('paragraph')).toHaveText(['Cell text']);
  for (const region of ['Header', 'Footer']) {
    await page
      .getByRole('group', { name: region + ', page 1', exact: true })
      .getByText(region + ' text')
      .dblclick();
    await expect(page.getByRole('tab', { name: 'Header & Footer' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await insert(page);
    await expect(button).toBeDisabled();
    await page.getByRole('textbox', { name: region + ', page 1', exact: true }).press('Escape');
  }
});

test('[DOCS-DRAG-004, DOCS-KEY-005] select a sentence and move between paragraph starts', async ({
  page,
}) => {
  await fixture(page, [
    p('one', 'First paragraph'),
    p('two', 'One two three. Four five.'),
    p('last', 'Third paragraph'),
  ]);
  const point = await letterCenter(page, 'One two three. Four five.', 9);
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.click(point.x, point.y);
  await page.mouse.click(point.x, point.y, { clickCount: 3 });
  await page.keyboard.up('ControlOrMeta');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('One two three.');
  for (const [chord, id, offset] of [
    ['Meta+ArrowDown', 'last', 0],
    ['Meta+ArrowUp', 'two', 0],
    ['Meta+ArrowUp', 'one', 0],
    ['Meta+End', 'last', 'Third paragraph'.length],
    ['Control+Home', 'one', 0],
  ] as const) {
    await key(page, chord);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const sel = getSelection();
          return [
            sel?.focusNode?.parentElement?.closest('[data-p]')?.getAttribute('data-p'),
            sel?.focusOffset,
          ];
        }),
      )
      .toEqual([id, offset]);
  }
});

test('[DOCS-AUTO-001] AutoCorrect runs as you type and Undo restores the input', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('teh ');
  await expect(paragraphs(page).first()).toHaveText('The ');
  await key(page, 'ControlOrMeta+z');
  await expect(paragraphs(page).first()).toHaveText('teh ');
  await key(page, 'ControlOrMeta+Shift+z');
  await expect(paragraphs(page).first()).toHaveText('The ');
  await page.keyboard.type('"quote" and i got (c) (r) (tm) 1/2 1/4 3/4 1st ');
  await expect(paragraphs(page).first()).toHaveText('The “quote” and I got © ® ™ ½ ¼ ¾ 1st ');
  await expect(text(page).getByText('st', { exact: true })).toHaveCSS('vertical-align', 'super');
  await page.keyboard.type('left -- right. after left--right adn');
  await key(page, 'Enter');
  await expect(paragraphs(page).first()).toContainText('left – right. After left—right and');
  await key(page, 'ControlOrMeta+z');
  await expect(paragraphs(page).first()).toContainText('left – right. After left—right adn');
  await expect(paragraphs(page)).toHaveCount(2);
});

test('[DOCS-AUTO-001] table cells capitalize and AutoCorrect options persist', async ({ page }) => {
  await fixture(page, [
    p('body', 'Body'),
    {
      kind: 'table',
      id: 'table',
      columns: [144],
      rows: [{ id: 'row', cells: [{ id: 'cell', paragraphs: [{ id: 'c', style: 'Normal' }] }] }],
    },
    p('after', 'After'),
  ]);
  const cell = text(page).getByRole('cell');
  await cell.click();
  await page.keyboard.type('first ');
  await expect(cell).toHaveText('First ');
  await key(page, 'ControlOrMeta+z');
  await expect(cell).toHaveText('first ');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'AutoCorrect', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AutoCorrect' });
  await dialog
    .getByRole('checkbox', { name: 'Replace straight quotes with smart quotes' })
    .uncheck();
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(text(page)).toBeFocused();
  await page.reload();
  await expect(text(page)).toBeFocused();
  await key(page, 'Control+End');
  await page.keyboard.type(' "straight"');
  await expect(paragraphs(page).last()).toHaveText('After "straight"');
});

test('[DOCS-AUTO-002] border lines are editable, undoable and optional', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type('===');
  await key(page, 'Enter');
  await expect(paragraphs(page).first()).toHaveText('');
  await expect(paragraphs(page).first()).toHaveCSS('border-bottom-style', 'double');
  await key(page, 'ControlOrMeta+z');
  await expect(paragraphs(page).first()).toHaveText('===');
  await key(page, 'ControlOrMeta+Shift+z');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'AutoCorrect', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AutoCorrect' });
  await dialog.getByRole('checkbox', { name: 'Border lines' }).uncheck();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await page.keyboard.type('---');
  await key(page, 'Enter');
  await expect(paragraphs(page).nth(1)).toHaveText('---');
});

import { expect, test, type Page } from '@playwright/test';
import { newDocument, openFixture, paragraphs, text } from './doc-fixtures.ts';

const para = (id: string, words: string) => ({ id, style: 'Normal', runs: [{ text: words }] });

const cachedReference = (value: string) => ({
  text: '\uFFFC',
  object: { kind: 'reference', anchor: 'heading', display: 'text', value },
});

async function platform(page: Page, mac: boolean) {
  await page.addInitScript(
    (apple) =>
      Object.defineProperty(navigator, 'platform', { value: apple ? 'MacIntel' : 'Win32' }),
    mac,
  );
  await newDocument(page);
  return (chord: string) => page.keyboard.press(chord.replace('Mod', mac ? 'Meta' : 'Control'));
}

for (const mac of [true, false]) {
  const os = mac ? 'Mac' : 'Windows';
  test(`[DOCS-KEY-011, DOCS-KEY-015] file commands, focus cycle, key tips and shortcut discovery on ${os}`, async ({
    page,
  }) => {
    const press = await platform(page, mac),
      dialog = (name: string) => page.getByRole('dialog', { name, exact: true });
    await page.keyboard.insertText('Saved text');
    await press('Mod+s');
    await expect(page.getByRole('alert').filter({ hasText: /^Saved$/ })).toBeVisible();
    await press('Mod+p');
    await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeVisible();
    await press('Escape');
    await press('Alt+q');
    await expect(
      page.getByRole('combobox', { name: 'Search for tools, help, and more' }),
    ).toBeFocused();
    await press('Escape');
    await text(page).focus();
    await press('F6');
    const statusBar = page
      .getByRole('group', { name: 'Document status' })
      .getByRole('button', { name: 'Hide Document Tabs' });
    await expect(statusBar).toBeFocused();
    await press('Shift+F6');
    await expect(text(page)).toBeFocused();
    await page.getByRole('tab', { name: 'Review' }).click();
    await page.getByRole('button', { name: 'Check Accessibility' }).click();
    await text(page).focus();
    await press('F6');
    const pane = page.getByRole('complementary', { name: 'Accessibility' });
    await expect(pane.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await press('F6');
    await expect(statusBar).toBeFocused();
    await press('Shift+F6');
    await press('Escape');
    await expect(text(page)).toBeFocused();
    await press(mac ? 'Control+Alt' : 'Meta+Alt');
    const tips = page.getByLabel('Ribbon key tips');
    await expect(tips.getByText('H', { exact: true })).toBeVisible();
    await press('n');
    await expect(page.getByRole('tab', { name: 'Insert', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(tips.locator('kbd').first()).toBeVisible();
    await press('Escape');
    await expect(tips.getByText('H', { exact: true })).toBeVisible();
    await press('Escape');
    await expect(tips).toHaveCount(0);
    await press(mac ? 'Control+Alt' : 'Meta+Alt');
    await press('h');
    const boldTip = tips.getByLabel('Bold', { exact: true });
    await expect(boldTip).toBeVisible();
    await press(await boldTip.innerText());
    await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(text(page)).toBeFocused();
    await press('Mod+Slash');
    await dialog('Keyboard Shortcuts').getByLabel('Search shortcuts').fill('Subscript');
    await expect(dialog('Keyboard Shortcuts').locator('kbd')).toHaveText(
      mac ? ['⌃', ','] : ['Ctrl', ','],
    );
    await press('Escape');
    await press('Mod+Shift+f');
    await expect(page.getByRole('combobox', { name: 'Font', exact: true })).toBeFocused();
    await text(page).focus();
    await press('Mod+Shift+p');
    await expect(page.getByRole('combobox', { name: 'Font Size' })).toBeFocused();
    await page.getByRole('button', { name: 'Bold', exact: true }).hover();
    await expect(
      page.getByText(mac ? 'Bold (⌘B)' : 'Bold (Ctrl+B)', { exact: true }),
    ).toBeVisible();
    await text(page).focus();
    await press('Mod+Alt+1');
    for (const chord of ['Mod+g', 'F5']) {
      await press(chord);
      const go = dialog('Go To');
      await go.getByRole('combobox', { name: 'Go to what' }).click();
      await go.getByRole('option', { name: 'Heading', exact: true }).click();
      await expect(go.getByRole('combobox', { name: 'Destination' })).toContainText('Saved text');
      await go.getByRole('button', { name: 'Go To', exact: true }).click();
      await expect(text(page)).toBeFocused();
    }
    await press('Mod+Shift+g');
    const count = dialog('Word Count');
    await expect(count.getByText('Lines', { exact: true })).toBeVisible();
    await count.getByLabel('Include textboxes, footnotes and endnotes').uncheck();
  });
  test(`[DOCS-KEY-017] bookmark navigation, equations and shortcut hints on ${os}`, async ({
    page,
  }) => {
    const press = await platform(page, mac);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const dialog = (name: string) => page.getByRole('dialog', { name, exact: true });
    const bookmarkKey = mac ? '⌘⇧F5' : 'Ctrl+Shift+F5';
    const equationKey = mac ? '⌃=' : 'Alt+=';
    await page.keyboard.insertText('First');
    await press('Enter');
    await page.keyboard.insertText('Anchor');
    await press('Shift+Home');
    await press('Mod+Shift+F5');
    await dialog('Bookmark').getByRole('heading').hover();
    await expect(page.getByText('Bookmark (' + bookmarkKey + ')', { exact: true })).toBeVisible();
    await dialog('Bookmark').getByLabel('Bookmark name').fill('Source');
    await dialog('Bookmark').getByRole('button', { name: 'Add' }).click();
    await press('Control+Home');
    await press('F5');
    await dialog('Go To').getByRole('combobox', { name: 'Go to what' }).click();
    await dialog('Go To').getByRole('option', { name: 'Bookmark', exact: true }).click();
    await dialog('Go To').getByRole('combobox', { name: 'Destination' }).click();
    await dialog('Go To').getByRole('option', { name: 'Source', exact: true }).click();
    await dialog('Go To').getByRole('button', { name: 'Go To' }).click();
    await page.keyboard.insertText('Here ');
    await expect(paragraphs(page).nth(1)).toHaveText('Here Anchor');
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
    await button('Equation').hover();
    await expect(page.getByText('Equation (' + equationKey + ')', { exact: true })).toBeVisible();
    await text(page).focus();
    await press(mac ? 'Control+Equal' : 'Alt+Equal');
    const pane = page.getByRole('complementary', { name: 'Equation Tools' });
    await pane.getByRole('textbox', { name: 'Equation', exact: true }).fill('a^2');
    await pane.getByRole('button', { name: 'Insert on page' }).click();
    const equations = text(page).locator('[data-doc-object="equation"]');
    await expect(equations).toHaveCount(1);
    await press('End');
    await press('F4');
    await expect(equations).toHaveCount(2);
    await button('Symbol').click();
    await page.getByRole('menuitem', { name: 'More Symbols' }).click();
    await dialog('Symbol').getByRole('button', { name: '©', exact: true }).hover();
    await expect(page.locator('.x-tooltip')).toHaveText(
      'U+00A9 COPYRIGHT SIGN (' + (mac ? '⌘⌥C' : 'Ctrl+Alt+C') + ')',
    );
  });
  test(`[DOCS-KEY-013] font effects, scripts and a single undoable Font dialog edit on ${os}`, async ({
    page,
  }) => {
    const press = await platform(page, mac);
    await page.keyboard.insertText('Alpha beta');
    await press('Mod+a');
    const sample = paragraphs(page).first().locator('[data-at]').first();
    for (const [chord, property, value] of [
      ['Mod+Shift+a', 'text-transform', 'uppercase'],
      ['Mod+Shift+k', 'font-variant-caps', 'small-caps'],
      ['Mod+Shift+d', 'text-decoration-style', 'double'],
      ['Mod+Shift+w', 'text-decoration-line', 'underline'],
      ['Control+Comma', 'vertical-align', 'sub'],
      [mac ? 'Control+Shift+Equal' : 'Control+Shift+Comma', 'vertical-align', 'super'],
    ] as const) {
      await press(chord);
      await expect(sample).toHaveCSS(property, value);
    }
    await expect(paragraphs(page).first().locator('[data-at]').nth(1)).toHaveCSS(
      'text-decoration-line',
      'none',
    );
    await press('Mod+d');
    const dialog = page.getByRole('dialog', { name: 'Font', exact: true });
    await dialog.getByLabel('Size', { exact: true }).fill('24');
    await dialog.getByRole('combobox', { name: 'Font style' }).click();
    await dialog.getByRole('option', { name: 'Bold Italic' }).click();
    await dialog.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(sample).toHaveCSS('font-weight', '700');
    await expect(sample).toHaveCSS('font-style', 'italic');
    await press('Mod+z');
    await expect(sample).toHaveCSS('font-weight', '400');
    await expect(sample).toHaveCSS('font-style', 'normal');
  });
  test(`[DOCS-KEY-014] insertions, repeat, redo and paragraph commands on ${os}`, async ({
    page,
  }) => {
    const press = await platform(page, mac);
    for (const key of [
      'Mod+Alt+c',
      'Mod+Alt+r',
      'Mod+Alt+t',
      'Mod+Alt+Period',
      'Mod+Shift+Space',
      'Mod+Shift+Minus',
      mac ? 'Control+Minus' : 'Control+Alt+Shift+h',
      'Mod+Alt+Minus',
      'Mod+Alt+Shift+Minus',
    ])
      await press(key);
    await expect
      .poll(() => paragraphs(page).first().textContent())
      .toBe('©®™…\u00a0\u2011\u00ad—–');
    await press('F4');
    await expect(paragraphs(page).first()).toContainText('—––');
    await press('Mod+z');
    await press('Mod+y');
    await expect(paragraphs(page).first()).toContainText('—––');
    await press('Mod+y');
    await expect(paragraphs(page).first()).toContainText('—–––');
    await press('Enter');
    await page.keyboard.insertText('Two');
    await press('F4');
    await expect(paragraphs(page).nth(1)).toHaveText('TwoTwo');
    await press('Alt+Shift+ArrowUp');
    await expect(paragraphs(page).first()).toHaveText('TwoTwo');
    await press('Alt+Shift+ArrowDown');
    await expect(paragraphs(page).nth(1)).toHaveText('TwoTwo');
    const p = paragraphs(page).nth(1);
    await press('Mod+m');
    await expect(p).toHaveCSS('padding-left', '48px');
    await press('Mod+Shift+m');
    await expect(p).toHaveCSS('padding-left', '0px');
    await press(mac ? 'Meta+Alt+Shift+h' : 'Control+Alt+h');
    await expect(p).toHaveCSS('text-indent', '-48px');
    await press('Mod+Shift+t');
    await expect(p).toHaveCSS('text-indent', '0px');
    if (!mac) {
      await press('Mod+m');
      await press('Control+q');
      await expect(p).toHaveCSS('padding-left', '0px');
    }
    await press('Mod+Shift+l');
    await expect(p).toHaveAttribute('data-label', /./);
    await press('Alt+Shift+ArrowRight');
    await expect(p).toHaveCSS('padding-left', '96px');
    await press('Alt+Shift+ArrowLeft');
    await expect(p).toHaveCSS('padding-left', '48px');
    await press('Mod+Shift+Enter');
    await expect(paragraphs(page)).toHaveCount(3);
  });
  test(`[DOCS-KEY-014] grid edges, row moves and splitting the table on ${os}`, async ({
    page,
  }) => {
    const press = await platform(page, mac);
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await page.getByRole('gridcell', { name: '2 x 2 Table', exact: true }).click();
    for (const [i, v] of ['A', 'B', 'C', 'D'].entries()) {
      if (i) await press('Tab');
      await page.keyboard.insertText(v);
    }
    const table = text(page).getByRole('table');
    const selectedCell = () =>
      page.evaluate(() => getSelection()?.focusNode?.parentElement?.closest('td')?.textContent);
    for (const [chord, value] of [
      ['Alt+Home', 'C'],
      ['Alt+PageUp', 'A'],
      ['Alt+End', 'B'],
      ['Alt+PageDown', 'D'],
    ] as const) {
      await press(chord);
      await expect.poll(selectedCell).toBe(value);
    }
    await press('Alt+Shift+ArrowUp');
    await expect(table.getByRole('row').first()).toContainText('CD');
    await press('Alt+Shift+ArrowDown');
    await expect(table.getByRole('row').first()).toContainText('AB');
    await press('Mod+Shift+Enter');
    await expect(table).toHaveCount(2);
    await press('Mod+z');
    await expect(table).toHaveCount(1);
    await expect(table.getByRole('row')).toHaveCount(2);
  });
}

test('[DOCS-KEY-014] Go To uses document destinations and Word Count includes optional stories', async ({
  page,
}) => {
  const picture = {
    kind: 'picture',
    format: 'png',
    width: 12,
    height: 12,
    alt: 'Blue pixel',
    bytes:
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
  };
  const objects = [
    { kind: 'note', note: 'foot' },
    { kind: 'note', note: 'end' },
    picture,
    { kind: 'shape', preset: 'rect', width: 80, height: 20, paragraphs: ['Box text'] },
    {
      kind: 'shape',
      preset: 'rect',
      width: 80,
      height: 20,
      story: { id: 'story', paragraphs: [para('box', 'Named box')] },
    },
  ];
  const from = { paragraph: 'first', at: 0 };
  await openFixture(
    page,
    'Destinations',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, left: 72, bottom: 72, right: 72 } },
        blocks: [
          { ...para('first', 'Chapter'), style: 'Heading 1' },
          {
            kind: 'table',
            id: 'table',
            style: 'Table Grid',
            columns: [80],
            rows: [{ id: 'row', cells: [{ id: 'cell', paragraphs: [para('inside', 'Cell')] }] }],
          },
          {
            ...para('last', ''),
            pageBreakBefore: true,
            runs: objects.map((object) => ({ text: '\uFFFC', object })),
          },
        ],
        bookmarks: [
          {
            id: 'boxMark',
            name: 'Box',
            range: { from: { paragraph: 'box', at: 1 }, to: { paragraph: 'box', at: 4 } },
          },
        ],
        notes: ['foot', 'end'].map((kind) => ({
          id: kind,
          kind,
          paragraphs: [para(kind + 'note', kind + ' text')],
        })),
      },
      comments: [
        {
          id: 'comment',
          resolved: false,
          from,
          to: { ...from, at: 2 },
          messages: [{ id: 'comment', author: 'A', text: 'Check chapter', at: 1 }],
        },
      ],
    }),
  );
  await expect(text(page)).toBeFocused();
  for (const [kind, id] of [
    ['Page', 'last'],
    ['Heading', 'first'],
    ['Comment', 'first'],
    ['Footnote', 'footnote'],
    ['Endnote', 'endnote'],
    ['Bookmark', 'box'],
    ['Table', 'inside'],
    ['Picture', 'last'],
  ] as const) {
    await page.keyboard.press('F5');
    const go = page.getByRole('dialog', { name: 'Go To' });
    await go.getByRole('combobox', { name: 'Go to what' }).click();
    await go.getByRole('option', { name: kind, exact: true }).click();
    if (kind === 'Page') {
      await go.getByRole('combobox', { name: 'Destination' }).click();
      await go.getByRole('option', { name: 'Page 2', exact: true }).click();
    }
    await go.getByRole('button', { name: 'Go To' }).click();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const node = getSelection()?.focusNode;
          return (node instanceof Element ? node : node?.parentElement)
            ?.closest('[data-p]')
            ?.getAttribute('data-p');
        }),
      )
      .toBe(id);
  }
  await page.keyboard.press('ControlOrMeta+Shift+g');
  const dialog = page.getByRole('dialog', { name: 'Word Count' });
  const words = dialog.getByText('Words', { exact: true }).locator('..').getByRole('definition');
  await expect(words).toHaveText('10');
  await dialog.getByLabel('Include textboxes, footnotes and endnotes').uncheck();
  await expect(words).toHaveText('2');
});

test('[DOCS-KEY-014] repeated ribbon formatting and paragraph moves resolve at the current selection', async ({
  page,
}) => {
  await newDocument(page);
  for (const [i, line] of ['One', 'Two', 'Three', 'Four'].entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.insertText(line);
  }
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+Shift+ArrowDown');
  await page.keyboard.press('Control+Shift+ArrowDown');
  await page.keyboard.press('Alt+Shift+ArrowDown');
  await expect(paragraphs(page)).toHaveText(['Three', 'One', 'Two', 'Four']);
  await page.keyboard.press('Alt+Shift+ArrowUp');
  await expect(paragraphs(page)).toHaveText(['One', 'Two', 'Three', 'Four']);
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+End');
  await page.getByRole('button', { name: 'Italic', exact: true }).click();
  await page.keyboard.press('Control+ArrowDown');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('F4');
  await expect(paragraphs(page).nth(1).locator('[data-at]').first()).toHaveCSS(
    'font-style',
    'italic',
  );
});

test('[DOCS-KEY-017] F9 refreshes the active field or all selected fields', async ({ page }) => {
  await openFixture(
    page,
    'Update fields',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, left: 72, bottom: 72, right: 72 } },
        blocks: [
          { ...para('heading', 'Chapter'), style: 'Heading 1' },
          { ...para('one', ''), runs: [cachedReference('First cached value')] },
          { ...para('two', ''), runs: [cachedReference('Second cached value')] },
        ],
      },
    }),
  );
  const fields = text(page).locator('[data-doc-object="reference"]');
  await expect(fields).toHaveText(['First cached value', 'Second cached value']);
  await page.keyboard.press('Control+End');
  await page.keyboard.press('F9');
  await expect(fields).toHaveText(['First cached value', 'Chapter']);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('F9');
  await expect(fields).toHaveText(['Chapter', 'Chapter']);
  await page.getByRole('tab', { name: 'References' }).click();
  await page.getByRole('button', { name: 'Update Field' }).hover();
  await expect(page.locator('.x-tooltip')).toHaveText('Update Field (F9)');
});

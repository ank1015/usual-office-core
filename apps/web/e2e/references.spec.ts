import { expect, test } from '@playwright/test';
import { newDocument, openFixture } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-REF-003] bookmark selection, internal link, copy and reopen', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(body).toBeFocused();
  await page.keyboard.type('Named text');
  await page.keyboard.press('Shift+Home');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button('Bookmarks').click();
  await page.getByRole('menuitem', { name: 'New Bookmark' }).click();
  await page.getByLabel('Bookmark name').fill('Source');
  await button('Add').click();
  await body.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await button('Link').click();
  await page.getByRole('combobox', { name: 'Link to', exact: true }).click();
  await page.getByRole('option', { name: 'This document', exact: true }).click();
  await page.getByRole('combobox', { name: 'Headings and bookmarks', exact: true }).click();
  await page.getByRole('option', { name: 'Source', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Insert', exact: true }).click();
  const link = body.getByRole('link', { name: 'Source' });
  await link.hover();
  await button('Copy link').click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain('?at=');
  await expect(page.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
  await page.goto(url);
  await page.reload();
  await expect(body).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.getSelection()?.focusNode?.parentElement?.closest('p')?.textContent,
      ),
    )
    .toBe('Named text');
});

test('[DOCS-REF-004] a custom contents table can omit heading links and page numbers', async ({
  page,
}) => {
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  await expect(body).toBeFocused();
  await page.keyboard.type('Introduction');
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'References' }).click();
  await page.getByRole('button', { name: 'Custom Table of Contents', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Custom Table of Contents' });
  await dialog.getByRole('spinbutton', { name: 'Show levels' }).fill('9');
  await dialog.getByRole('checkbox', { name: 'Show page numbers' }).uncheck();
  await dialog.getByRole('checkbox', { name: 'Use hyperlinks' }).uncheck();
  await dialog.getByRole('button', { name: 'OK' }).click();
  const toc = body.getByRole('navigation', { name: 'Table of Contents' });
  await expect(toc).toHaveText('ContentsIntroduction');
  await expect(toc.getByRole('link')).toHaveCount(0);
});

test('[DOCS-REF-005] format notes, convert them and undo', async ({ page }) => {
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: 'References' }).click();
  await button('Insert Footnote').click();
  await page.keyboard.type('Reference text');
  await button('Footnote and Endnote Options').click();
  const dialog = page.getByRole('dialog', { name: 'Footnote and Endnote' });
  await dialog.getByRole('combobox', { name: 'Number format', exact: true }).click();
  await dialog.getByRole('option', { name: 'a, b, c', exact: true }).click();
  await dialog.getByRole('spinbutton', { name: 'Start at' }).fill('3');
  await button('OK').click();
  await expect(page.getByRole('textbox', { name: 'Footnote c' })).toHaveText('Reference text');
  await button('Footnote and Endnote Options').click();
  await button('Convert footnotes to endnotes').click();
  await expect(page.getByRole('textbox', { name: 'Endnote i' })).toHaveText('Reference text');
  await page.getByRole('textbox', { name: 'Endnote i' }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('textbox', { name: 'Footnote c' })).toHaveText('Reference text');
});

test('[DOCS-REF-006] a caption is numbered and Update Field refreshes its cross-reference', async ({
  page,
}) => {
  await newDocument(page);
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await body.pressSequentially('Photograph');
  await page.getByRole('tab', { name: 'References' }).click();
  await button('Insert Caption').click();
  await page.getByRole('textbox', { name: 'Caption text' }).fill('Harbor');
  await button('OK').click();
  const caption = body.getByRole('paragraph').filter({ hasText: 'Figure 1 Harbor' });
  await expect(caption).toBeVisible();
  await page.keyboard.press('F4');
  await expect(body.getByRole('paragraph').filter({ hasText: 'Figure 2 Harbor' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await caption.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await button('Cross-reference').click();
  const dialog = page.getByRole('dialog', { name: 'Cross-reference' });
  await dialog.getByRole('combobox', { name: 'Reference type', exact: true }).click();
  await dialog.getByRole('option', { name: 'Caption', exact: true }).click();
  await dialog.getByRole('button', { name: 'Insert' }).click();
  const field = body.locator('[data-doc-object="reference"]');
  await expect(field).toHaveText('Figure 1 Harbor');
  await page.keyboard.press('End');
  await page.keyboard.press('F4');
  await expect(field).toHaveText(['Figure 1 Harbor', 'Figure 1 Harbor']);
  await page.keyboard.press('ControlOrMeta+z');
  await caption.first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' view');
  await button('Update Field').click();
  await expect(field).toHaveText('Figure 1 Harbor view');
});

test('[DOCS-REF-005/B35] the break marker clears a long footnote and its continuation rule', async ({
  page,
}) => {
  const setup = {
    width: 612,
    height: 360,
    headerDistance: 24,
    footerDistance: 24,
    margins: { top: 48, right: 60, bottom: 48, left: 60 },
  };
  const noteText = Array.from({ length: 38 }, (_, i) => 'Note line ' + i).join('\u2028');
  const ref = { text: '\uFFFC', object: { kind: 'note', note: 'n' } };
  await openFixture(
    page,
    'Continued note',
    JSON.stringify({
      version: 1,
      doc: {
        page: setup,
        blocks: [
          { kind: 'paragraph', id: 'source', style: 'Normal', runs: [{ text: 'Source' }, ref] },
          {
            kind: 'paragraph',
            id: 'next',
            style: 'Normal',
            pageBreakBefore: true,
            runs: [{ text: 'Next page' }],
          },
        ],
        notes: [
          {
            id: 'n',
            kind: 'foot',
            paragraphs: [{ id: 'note', style: 'Footnote Text', runs: [{ text: noteText }] }],
          },
        ],
      },
    }),
  );
  await page.getByRole('button', { name: 'More Paragraph Options', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Show/Hide ¶' }).click();
  const mark = page.getByRole('separator', { name: 'Page Break', exact: true });
  await expect(mark).toBeVisible();
  const surface = page.getByRole('region', { name: 'Document pages' });
  const rules = surface.locator('.doc-note-rule');
  await expect.poll(() => rules.count()).toBeGreaterThan(1);
  const rule = surface.locator('.doc-note-rule[data-continued]').first();
  await expect
    .poll(async () => (await rule.boundingBox())?.width ?? 0)
    .toBeGreaterThan((await rules.first().boundingBox())?.width ?? Infinity);
  await expect
    .poll(async () => {
      const marker = await mark.boundingBox();
      if (!marker) return false;
      const boxes = await surface
        .getByRole('textbox', { name: 'Footnote 1', exact: true })
        .getByRole('paragraph')
        .evaluateAll((ps) =>
          ps.map((p) => ({
            top: p.getBoundingClientRect().top,
            bottom: p.getBoundingClientRect().bottom,
          })),
        );
      return boxes.every((box) => box.bottom <= marker.y || box.top >= marker.y + marker.height);
    })
    .toBe(true);
});

const note = (id: string) => ({ text: '\uFFFC', object: { kind: 'note', note: id } });

test('[DOCS-REF-005] note numbering restarts on physical pages and section endnotes precede the next section', async ({
  page,
}) => {
  const setup = { width: 612, height: 500, margins: { top: 48, left: 56, bottom: 48, right: 56 } };
  await openFixture(
    page,
    'Section notes',
    JSON.stringify({
      version: 1,
      doc: {
        page: setup,
        footnoteOptions: {
          format: 'symbol',
          start: 1,
          placement: 'beneathText',
          restart: 'eachPage',
        },
        endnoteOptions: {
          format: 'lowerRoman',
          start: 2,
          placement: 'sectEnd',
          restart: 'eachSect',
        },
        blocks: [
          {
            kind: 'paragraph',
            id: 'first',
            style: 'Normal',
            sectionEnd: setup,
            runs: [{ text: 'First section' }, note('f1'), note('e1')],
          },
          {
            kind: 'paragraph',
            id: 'second',
            style: 'Normal',
            runs: [{ text: 'Second section' }, note('f2'), note('e2')],
          },
        ],
        notes: ['f1', 'e1', 'f2', 'e2'].map((id) => ({
          id,
          kind: id.startsWith('f') ? 'foot' : 'end',
          paragraphs: [
            {
              id: id + 'text',
              style: id.startsWith('f') ? 'Footnote Text' : 'Endnote Text',
              runs: [{ text: id }],
            },
          ],
        })),
      },
    }),
  );
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  await expect(body.getByRole('paragraph').first()).toHaveText('First section*ii');
  await expect(body.getByRole('paragraph').last()).toHaveText('Second section*ii');
  await page.emulateMedia({ media: 'print' });
  for (const i of [1, 2]) {
    const sheet = page.getByRole('group', { name: 'Page ' + i, exact: true });
    await expect(sheet.getByText('f' + i, { exact: true })).toBeVisible();
    await expect(sheet.getByText('e' + i, { exact: true })).toBeVisible();
  }
});

test('[DOCS-REF-003] renamed headings and hidden bookmarks keep their destinations', async ({
  page,
}) => {
  await openFixture(
    page,
    'Destinations',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 500, margins: { top: 48, bottom: 48, left: 48, right: 48 } },
        blocks: [
          { kind: 'paragraph', id: 'p', style: 'Normal', runs: [{ text: 'Jump', link: '#h' }] },
          {
            kind: 'paragraph',
            id: 'h',
            style: 'Heading 1',
            pageBreakBefore: true,
            runs: [{ text: 'Chapter' }],
          },
        ],
        bookmarks: [
          {
            id: 'hidden',
            name: '_RefChapter',
            range: { from: { paragraph: 'h', at: 0 }, to: { paragraph: 'h', at: 7 } },
          },
        ],
      },
    }),
  );
  const body = page.getByRole('textbox', { name: 'Document', exact: true });
  await body.getByText('Chapter', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' One');
  await body.getByRole('link', { name: 'Jump' }).click({ modifiers: ['ControlOrMeta'] });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.getSelection()?.focusNode?.parentElement?.closest('p')?.dataset['p'],
      ),
    )
    .toBe('h');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  const bookmarks = page.getByRole('button', { name: 'Bookmarks', exact: true });
  const bookmark = {
    click: async () => {
      await bookmarks.click();
      await page.getByRole('menuitem', { name: 'New Bookmark' }).click();
    },
  };
  await bookmark.click();
  const dialog = page.getByRole('dialog', { name: 'Bookmark', exact: true });
  await expect(dialog.getByRole('option', { name: '_RefChapter' })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Hidden bookmarks' }).check();
  await dialog.getByRole('combobox', { name: 'Bookmarks', exact: true }).click();
  await dialog.getByRole('option', { name: '_RefChapter', exact: true }).click();
  await dialog.getByRole('button', { name: 'Go to' }).click();
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe('Chapter');
  await bookmark.click();
  await dialog.getByRole('checkbox', { name: 'Hidden bookmarks' }).check();
  await dialog.getByRole('combobox', { name: 'Bookmarks', exact: true }).click();
  await dialog.getByRole('option', { name: '_RefChapter', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await bookmark.click();
  await dialog.getByRole('checkbox', { name: 'Hidden bookmarks' }).check();
  await expect(dialog.getByRole('option', { name: '_RefChapter' })).toHaveCount(0);
});

test('[DOCS-REF-007] copy a selected text-box range and return to it from a caption', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button('Shapes').click();
  await page.getByRole('menuitem', { name: 'Text Box', exact: true }).click();
  await page.getByRole('textbox', { name: 'Text box paragraphs' }).fill('Box source');
  await button('OK').click();
  const shape = page.getByRole('img', { name: 'Text Box', exact: true }).first();
  await shape.dblclick();
  await button('Edit in document').click();
  const box = page.getByRole('textbox', { name: 'Text box content', exact: true }).first();
  await expect(box).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ContextMenu');
  await page
    .getByRole('menu', { name: 'Text options' })
    .getByRole('menuitem', { name: 'Copy Link', exact: true })
    .click();
  // Copy Link writes its HTML and custom reference together with the URL.
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('?at=');
  const url = await page.evaluate(() => navigator.clipboard.readText());
  await page.getByRole('tab', { name: 'References', exact: true }).click();
  await button('Insert Caption').click();
  await page.getByRole('textbox', { name: 'Caption text' }).fill('Inset');
  await button('OK').click();
  await expect(box).toContainText('Figure 1 Inset');
  await expect(page.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
  await page.goto(url);
  await page.reload();
  await expect(box).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.getSelection()?.focusNode?.parentElement?.closest('p')?.textContent,
      ),
    )
    .toBe('Box source');
});

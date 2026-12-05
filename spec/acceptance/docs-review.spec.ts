import { expect, type Page, test } from '@playwright/test';
import { newDocument, paragraphs, shared, text } from './doc-fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function choose(page: Page, menu: string, name: string) {
  await button(page, menu).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}
test('[DOCS-COMMENT-002] comment on the word at the caret, reply and resolve in the pane', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Some writing');
  await page.keyboard.press('ControlOrMeta+Alt+m');
  const card = page.getByRole('dialog', { name: 'Comment' });
  await card.getByRole('textbox', { name: 'Comment' }).fill('Keep this word?');
  await card.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(card).toContainText('Keep this word?');
  await page.getByRole('tab', { name: 'Review' }).click();
  await button(page, 'Show Comments').click();
  const threads = page.getByRole('list', { name: 'Comment threads' });
  await expect(threads).toContainText('writing');
  await threads.getByRole('textbox', { name: 'Reply' }).fill('Yes');
  await threads.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(threads).toContainText('Yes');
  await threads.getByRole('button', { name: 'Resolve thread' }).click();
  await expect(threads).toHaveCount(0);
});

test('[DOCS-SUGGEST-004] Viewing preserves text and undo while Suggesting tracks typing', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('first');
  await choose(page, 'Editing', 'Viewing');
  await text(page).press('End');
  await page.keyboard.type('wrong');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['first']);
  await choose(page, 'Viewing', 'Suggesting');
  await text(page).press('End');
  await page.keyboard.insertText(' draft');
  await expect(page.getByText('Inserted: draft', { exact: true })).toBeVisible();
});

test('[DOCS-SUGGEST-005] markup and review of deleted text, including undo', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.insertText('two');
  await choose(page, 'Editing', 'Suggesting');
  await text(page).press('End');
  await page.keyboard.press('Backspace');
  await expect(paragraphs(page)).toHaveText(['two']);
  await expect(page.getByText('Deleted: o', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Review' }).click();
  await page.getByRole('combobox', { name: 'Markup view' }).selectOption('Simple Markup');
  await expect(paragraphs(page)).toHaveText(['tw'], { useInnerText: true });
  await page.getByRole('combobox', { name: 'Markup view' }).selectOption('All Markup');
  const tracking = page.getByRole('group', { name: 'Tracking', exact: true });
  await tracking.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('o');
  await tracking.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(paragraphs(page)).toHaveText(['tw']);
  await text(page).press('ControlOrMeta+z');
  await expect(page.getByText('Deleted: o', { exact: true })).toBeVisible();
});
test.describe('shared review', () => {
  test.use({ baseURL: `http://localhost:${Number(process.env['PREVIEW_PORT'] ?? 4173) + 1}` });
  test('[DOCS-SUGGEST-005] a guest suggests and the owner accepts', async ({ page, browser }) => {
    const { guest, context } = await shared(page, browser, 'original');
    await choose(guest, 'Editing', 'Suggesting');
    await text(guest).press('End');
    await guest.keyboard.insertText(' addition');
    const card = page.getByRole('article', { name: 'Suggestion' });
    await expect(card).toContainText('Robin');
    await expect(button(page, 'Editing')).toBeVisible();
    await card.getByRole('button', { name: 'Accept', exact: true }).click();
    for (const copy of [page, guest]) {
      await expect(paragraphs(copy)).toHaveText(['original addition']);
      await expect(copy.getByRole('article', { name: 'Suggestion' })).toHaveCount(0);
    }
    await context.close();
  });
});

for (const surface of ['Header', 'Footer', 'Footnote', 'Endnote', 'Table cell']) {
  test(`[DOCS-COMMENT-002] comment and review suggested text in a ${surface.toLowerCase()}`, async ({
    page,
  }) => {
    await newDocument(page);
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
    if (surface === 'Header') await button(page, 'Header & Footer').click();
    else if (surface === 'Footer')
      await page.getByRole('group', { name: 'Footer, page 1' }).dblclick();
    else if (surface === 'Table cell') {
      await button(page, 'Table').click();
      await page.getByRole('gridcell', { name: '1 x 1 Table', exact: true }).click();
    } else
      await page.keyboard.press(
        surface === 'Footnote' ? 'ControlOrMeta+Alt+f' : 'ControlOrMeta+Alt+d',
      );
    await page.keyboard.insertText('source');
    await choose(page, 'Editing', 'Suggesting');
    await page.keyboard.insertText(' edited');
    const change = page.getByRole('article', { name: 'Suggestion' });
    await expect(change).toContainText('Inserted: edited');
    await change.getByRole('button', { name: 'Accept' }).click();
    await button(page, 'New Comment').click();
    const card = page.getByRole('dialog', { name: 'Comment', exact: true });
    await card.getByRole('textbox', { name: 'Comment' }).fill(surface + ' thread');
    await card.getByRole('button', { name: 'Comment', exact: true }).click();
    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await button(page, 'Show Comments').click();
    const list = page.getByRole('list', { name: 'Comment threads' });
    await expect(list).toContainText('edited');
    await expect(list).toContainText(surface + ' thread');
  });
}

test('[DOCS-SUGGEST-005] Replace All is one reviewable change and Reject All restores the text', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('blue red blue');
  await choose(page, 'Editing', 'Suggesting');
  await text(page).press('ControlOrMeta+h');
  const dialog = page.getByRole('dialog', { name: 'Find and Replace' });
  await dialog.getByRole('textbox', { name: 'Find what' }).fill('blue');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('green');
  await dialog.getByRole('button', { name: 'Replace All' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 replacements');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('combobox', { name: 'Markup view' }).selectOption('No Markup');
  await expect(paragraphs(page)).toHaveText(['green red green'], { useInnerText: true });
  await button(page, 'Reject options').click();
  await page.getByRole('menuitem', { name: 'Reject All Changes' }).click();
  await expect(paragraphs(page)).toHaveText(['blue red blue']);
  await text(page).press('ControlOrMeta+z');
  await page.getByRole('combobox', { name: 'Markup view' }).selectOption('All Markup');
  await expect(page.getByRole('article', { name: 'Suggestion' })).toHaveCount(1);
});

test('[DOCS-COMMENT-002] a card follows its word onto another page and survives its deletion', async ({
  page,
  context,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('word');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  const other = await context.newPage();
  await other.goto(page.url());
  await other
    .getByRole('tab', { name: 'Document1', exact: true })
    .click({ position: { x: 8, y: 8 } });
  await expect(paragraphs(other)).toHaveText(['word']);
  await text(other).press('End');
  await other.keyboard.press('ControlOrMeta+Alt+m');
  const draft = other.getByRole('textbox', { name: 'Comment', exact: true });
  await draft.fill('Discuss');
  await draft.press('ControlOrMeta+Enter');
  const card = page.getByRole('dialog', { name: 'Comment', exact: true });
  await expect(card).toContainText('Discuss');
  const relativeY = () =>
    card.evaluate((el) => {
      const anchor =
        document.querySelector('[aria-label="Document"]')?.getBoundingClientRect().top ?? 0;
      return el.getBoundingClientRect().top - anchor;
    });
  const initial = await relativeY();
  await text(other).press('Control+Home');
  await other.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(relativeY).toBeGreaterThan(initial + 900);
  await text(other).press('ControlOrMeta+a');
  await other.keyboard.press('Backspace');
  await expect(card).toContainText('The text this comment was on was deleted');
  await other.close();
});

test('[DOCS-SUGGEST-004] start an empty header in Suggesting and reject its text', async ({
  page,
}) => {
  await newDocument(page);
  await choose(page, 'Editing', 'Suggesting');
  await page.getByRole('tab', { name: 'Insert' }).click();
  await button(page, 'Header & Footer').click();
  const header = page.getByRole('textbox', { name: 'Header, page 1' });
  await expect(header).toBeFocused();
  await page.keyboard.insertText('Draft header');
  await page
    .getByRole('article', { name: 'Suggestion' })
    .getByRole('button', { name: 'Reject' })
    .click();
  await expect(header).toHaveText('');
});

test('[DOCS-SUGGEST-005] Simple Markup repaginates a deletion spanning many paragraphs', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  const long = Array.from({ length: 55 }, () => 'word').join('\n');
  await page.evaluate((value) => navigator.clipboard.writeText(value), long);
  await text(page).press('ControlOrMeta+v');
  const status = page.getByRole('group', { name: 'Document status' });
  await expect(status).toContainText('Page 2 of 2');
  await choose(page, 'Editing', 'Suggesting');
  await text(page).press('ControlOrMeta+a');
  await page.keyboard.insertText('short');
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('combobox', { name: 'Markup view' }).selectOption('Simple Markup');
  await expect(status).toContainText('Page 1 of 1');
  await expect(text(page)).toHaveText('short', { useInnerText: true });
});

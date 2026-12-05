import { selectIn } from '../../apps/web/e2e/ribbon.ts';
import { expect, type Page, test } from '@playwright/test';
import { newDocument, paragraphs, text } from './doc-fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function choose(page: Page, menu: string, name: string) {
  await button(page, menu).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}
async function showMarkup(page: Page, name: string) {
  await page.getByRole('combobox', { name: 'Markup view' }).click();
  await page.getByRole('option', { name, exact: true }).click();
}
test('[DOCS-COMMENT-002/003] reply, resolve, reopen and delete comment threads in the pane', async ({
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
  await expect(threads.getByRole('textbox', { name: 'Reply' })).toBeFocused();
  await threads.getByRole('button', { name: 'Resolve thread' }).click();
  await expect(threads.getByRole('button', { name: 'Reopen' })).toBeVisible();
  const filter = page.getByRole('combobox', { name: 'Filter comments' });
  await selectIn(filter, 'Active');
  await expect(threads).toHaveCount(0);
  await selectIn(filter, 'Resolved');
  await threads.getByRole('button', { name: 'Reopen' }).click();
  await selectIn(filter, 'Active');
  await expect(threads).toContainText('Yes');
  await threads.getByRole('button', { name: 'Resolve thread' }).click();
  await selectIn(filter, 'All');
  await button(page, 'Delete options').click();
  await page.getByRole('menuitem', { name: 'Delete All Resolved', exact: true }).click();
  await expect(threads).toHaveCount(0);
  await text(page).press('ControlOrMeta+z');
  await expect(threads.getByRole('button', { name: 'Reopen' })).toBeVisible();
  await button(page, 'Delete options').click();
  await page.getByRole('menuitem', { name: 'Delete All Comments', exact: true }).click();
  await expect(threads).toHaveCount(0);
});

test('[DOCS-SUGGEST-004] Viewing preserves text and undo while Reviewing tracks typing', async ({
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
  await choose(page, 'Viewing', 'Reviewing');
  await text(page).press('End');
  await page.keyboard.insertText(' draft');
  await expect(page.getByText('Inserted: draft', { exact: true })).toBeVisible();
});

test('[DOCS-SUGGEST-005] markup and review of deleted text, including undo', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.insertText('two');
  await choose(page, 'Editing', 'Reviewing');
  await text(page).press('End');
  await page.keyboard.press('Backspace');
  await expect(paragraphs(page)).toHaveText(['two']);
  await expect(page.getByText('Deleted: o', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Review' }).click();
  await showMarkup(page, 'Simple Markup');
  await expect(paragraphs(page)).toHaveText(['tw'], { useInnerText: true });
  await showMarkup(page, 'All Markup');
  const tracking = page.getByRole('group', { name: 'Tracking', exact: true });
  await tracking.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('o');
  await tracking.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(paragraphs(page)).toHaveText(['tw']);
  await text(page).press('ControlOrMeta+z');
  await expect(page.getByText('Deleted: o', { exact: true })).toBeVisible();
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
    await choose(page, 'Editing', 'Reviewing');
    await page.keyboard.insertText(' edited');
    const change = page.getByRole('article', { name: 'Suggestion' });
    await expect(change).toContainText('Inserted: edited');
    await change.getByRole('button', { name: 'Accept' }).click();
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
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
  await choose(page, 'Editing', 'Reviewing');
  await text(page).press('ControlOrMeta+h');
  const dialog = page.getByRole('dialog', { name: 'Find and Replace' });
  await dialog.getByRole('textbox', { name: 'Find what' }).fill('blue');
  await dialog.getByRole('textbox', { name: 'Replace with' }).fill('green');
  await dialog.getByRole('button', { name: 'Replace All' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 replacements');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await showMarkup(page, 'No Markup');
  await expect(paragraphs(page)).toHaveText(['green red green'], { useInnerText: true });
  await button(page, 'Reject options').click();
  await page.getByRole('menuitem', { name: 'Reject All Changes', exact: true }).click();
  await expect(paragraphs(page)).toHaveText(['blue red blue']);
  await text(page).press('ControlOrMeta+z');
  await showMarkup(page, 'All Markup');
  await expect(page.getByRole('article', { name: 'Suggestion' })).toHaveCount(1);
});

test('[DOCS-COMMENT-002] a card follows its word onto another page and survives its deletion', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('word');
  await expect(page.getByRole('status').first()).toHaveText('Saved to this device');
  await expect(paragraphs(page)).toHaveText(['word']);
  await text(page).press('End');
  await page.keyboard.press('ControlOrMeta+Alt+m');
  const draft = page.getByRole('textbox', { name: 'Comment', exact: true });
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
  await text(page).press('Control+Home');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(relativeY).toBeGreaterThan(initial + 900);
  await text(page).press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await expect(card).toContainText('The text this comment was on was deleted');
});

test('[DOCS-SUGGEST-004] start an empty header in Reviewing and reject its text', async ({
  page,
}) => {
  await newDocument(page);
  await choose(page, 'Editing', 'Reviewing');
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
  await choose(page, 'Editing', 'Reviewing');
  await text(page).press('ControlOrMeta+a');
  await page.keyboard.insertText('short');
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await showMarkup(page, 'Simple Markup');
  await expect(status).toContainText('Page 1 of 1');
  await expect(text(page)).toHaveText('short', { useInnerText: true });
});

test('[DOCS-SUGGEST-008/010] local author, grouped typing, word replacement and formatting review', async ({
  page,
}) => {
  await newDocument(page);
  await button(page, 'File').click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your name', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByLabel('Your name').fill('Morgan Lee');
  await options.getByRole('button', { name: 'OK' }).click();
  await text(page).press('End');
  await page.keyboard.insertText('Alpha');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Bravo');
  await text(page).press('Control+Shift+e');
  await expect(button(page, 'Reviewing')).toBeVisible();
  await paragraphs(page).first().getByText('Alpha').dblclick();
  await page.keyboard.type('New word');
  const cards = page.getByRole('article', { name: 'Suggestion' });
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Morgan Lee');
  await expect(cards).toContainText('Inserted: New word');
  await expect(cards).not.toContainText('¶');
  await paragraphs(page).last().getByText('Bravo').dblclick();
  await page.keyboard.press('ControlOrMeta+b');
  await expect(cards.filter({ hasText: 'Formatted: Bold' })).toHaveCount(1);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await showMarkup(page, 'Original');
  await expect(paragraphs(page)).toHaveText(['Alpha', 'Bravo'], { useInnerText: true });
  await button(page, 'Reject options').click();
  await page
    .getByRole('menuitem', { name: 'Reject All Changes and Stop Tracking', exact: true })
    .click();
  await expect(button(page, 'Editing')).toBeVisible();
  await expect(paragraphs(page)).toHaveText(['Alpha', 'Bravo']);
});

test('[DOCS-COMMENT-003] a cut thread moves to its pasted word and undo restores its anchor', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  await page.keyboard.insertText('Alpha');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Bravo ');
  await paragraphs(page).first().getByText('Alpha').dblclick();
  await page.keyboard.press('ControlOrMeta+Alt+m');
  const draft = page.getByRole('textbox', { name: 'Comment', exact: true });
  await draft.fill('Move this thread');
  await draft.press('ControlOrMeta+Enter');
  await paragraphs(page).first().getByText('Alpha').dblclick();
  await page.keyboard.press('ControlOrMeta+x');
  await text(page).press('Control+End');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(paragraphs(page).last()).toContainText('Alpha');
  const card = page.getByRole('dialog', { name: 'Comment' });
  await expect(card).not.toContainText('was deleted');
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await button(page, 'Show Comments').click();
  await expect(page.getByRole('list', { name: 'Comment threads' })).toContainText('Alpha');
  await text(page).press('ControlOrMeta+z');
  await expect(page.getByRole('list', { name: 'Comment threads' })).toContainText('was deleted');
  await text(page).press('Control+End');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByRole('list', { name: 'Comment threads' })).not.toContainText(
    'was deleted',
  );
  await text(page).press('ControlOrMeta+z');
  await text(page).press('ControlOrMeta+z');
  await expect(paragraphs(page).first()).toHaveText('Alpha');
});

test('[DOCS-SUGGEST-009] table row insertion and deletion are reviewable at the ribbon', async ({
  page,
}) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(page, 'Table').click();
  await page.getByRole('gridcell', { name: '2 x 2 Table', exact: true }).click();
  await page.keyboard.type('First');
  await page.keyboard.press('Control+Shift+e');
  await page.getByRole('tab', { name: 'Table Layout', exact: true }).click();
  await button(page, 'Insert').click();
  await page.getByRole('menuitem', { name: 'Insert Below', exact: true }).click();
  const table = text(page).getByRole('table', { name: 'Document table' });
  await expect(table.getByRole('row')).toHaveCount(3);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await button(page, 'Reject options').click();
  await page.getByRole('menuitem', { name: 'Reject All Changes', exact: true }).click();
  await expect(table.getByRole('row')).toHaveCount(2);
  await table.getByRole('cell').first().click();
  await page.getByRole('tab', { name: 'Table Layout', exact: true }).click();
  await button(page, 'Delete').click();
  await page.getByRole('menuitem', { name: 'Delete Rows', exact: true }).click();
  await expect(table.getByRole('row')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await button(page, 'Reject options').click();
  await page.getByRole('menuitem', { name: 'Reject All Changes', exact: true }).click();
  await expect(table.getByRole('cell').first()).toContainText('First');
});

test('[DOCS-SUGGEST-010] repeated Delete shares a revision and Accept All Changes Shown honors Show Markup', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('Alpha Bravo');
  await text(page).press('Home');
  await page.keyboard.press('Control+Shift+e');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Delete');
  const cards = page.getByRole('article', { name: 'Suggestion' });
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Deleted: Alpha');
  await paragraphs(page).getByText('Bravo', { exact: false }).dblclick();
  await page.keyboard.press('ControlOrMeta+i');
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await button(page, 'Show Markup').click();
  await page.getByRole('menuitemradio', { name: 'Formatting', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await button(page, 'Accept options').click();
  await page.getByRole('menuitem', { name: 'Accept All Changes Shown', exact: true }).click();
  await button(page, 'Show Markup').click();
  await page.getByRole('menuitemradio', { name: 'Formatting', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Formatted: Italic');
  await expect(paragraphs(page)).toHaveText(' Bravo');
});

test('[DOCS-SUGGEST-009] reject a selected row deletion and a nested row insertion', async ({
  page,
}) => {
  await newDocument(page);
  async function insert(size: string) {
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
    await button(page, 'Table').click();
    await page.getByRole('gridcell', { name: size + ' Table', exact: true }).click();
  }
  const outer = text(page).getByRole('table').first();
  await insert('2 x 2');
  await outer.hover();
  await button(page, 'Select row 2').click();
  await page.keyboard.press('Control+Shift+e');
  await page.keyboard.press('Backspace');
  await expect(outer.getByRole('row')).toHaveCount(1);
  async function rejectAll() {
    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    await button(page, 'Reject options').click();
    await page.getByRole('menuitem', { name: 'Reject All Changes', exact: true }).click();
  }
  await rejectAll();
  await expect(outer.getByRole('row')).toHaveCount(2);
  await text(page).press('Control+Shift+e');
  await outer.getByRole('cell').first().click();
  await insert('2 x 1');
  const inner = outer.getByRole('table');
  await inner.getByRole('cell').first().click();
  await page.keyboard.press('Control+Shift+e');
  await page.getByRole('tab', { name: 'Table Layout', exact: true }).click();
  await button(page, 'Insert').click();
  await page.getByRole('menuitem', { name: 'Insert Below', exact: true }).click();
  await expect(inner.getByRole('row')).toHaveCount(2);
  await rejectAll();
  await expect(inner.getByRole('row')).toHaveCount(1);
});

test('[DOCS-SUGGEST-008] reject a numbering restart and set value from the ribbon', async ({
  page,
}) => {
  await newDocument(page);
  await button(page, 'Numbering options').click();
  await page.getByRole('menuitem', { name: '1. / 1.1. / 1.1.1.' }).click();
  await page.keyboard.type('First');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second');
  const second = paragraphs(page).nth(1);
  await expect(second).toHaveAttribute('data-label', '2.');
  await text(page).press('Control+Shift+e');
  await second.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Restart at 1' }).click();
  await expect(second).toHaveAttribute('data-label', '1.');
  await button(page, 'Numbering options').click();
  await page.getByRole('menuitem', { name: 'Set Numbering Value…' }).click();
  await page.getByRole('spinbutton', { name: 'Set value to' }).fill('7');
  await button(page, 'OK').click();
  await expect(second).toHaveAttribute('data-label', '7.');
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await button(page, 'Reject options').click();
  await page.getByRole('menuitem', { name: 'Reject All Changes', exact: true }).click();
  await expect(second).toHaveAttribute('data-label', '2.');
});

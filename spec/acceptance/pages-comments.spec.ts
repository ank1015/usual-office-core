// The acceptance tests of spec/pages/data.md's comments (PAGES-REVIEW-001 and 002): threads on a
// page's elements, started from Review or the selected element's label, marked on the page in and
// out of Edit mode, and listed in the Comments pane, with the element each is on.

import { expect, type Locator, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const ribbon = (page: Page) => page.getByRole('tablist', { name: 'Workbook commands' });
const panel = (page: Page) => page.getByRole('tabpanel');
const button = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
const shown = (page: Page) => page.frameLocator('iframe[title="Page1"]');
const pane = (page: Page) => page.getByRole('complementary', { name: 'Comments' });
const threads = (page: Page) => pane(page).getByRole('list', { name: 'Comment threads' });
const thread = (page: Page, on: string) =>
  threads(page).getByRole('listitem').filter({ hasText: on });
/** The comment mark of an element with an open thread, in the page. */
const mark = (page: Page, on: string) =>
  shown(page).getByRole('button', { name: `Comment on ${on}`, exact: true });

/** A new page, with `html` applied from its code, then the code closed. */
async function pageWith(page: Page, html: string) {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();
  await page
    .getByRole('region', { name: 'Page Page1' })
    .getByRole('button', { name: 'Edit HTML' })
    .click();
  const code = page.getByRole('complementary', { name: 'Code' });
  await code.getByRole('textbox', { name: 'Page HTML' }).fill(html);
  await code.getByRole('button', { name: 'Apply' }).click();
  await code.getByRole('button', { name: 'Close code' }).click();
  await expect(code).toHaveCount(0);
}

async function editMode(page: Page, on: boolean) {
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  const edit = button(page, 'Edit Page');
  if ((await edit.getAttribute('aria-pressed')) !== String(on)) await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', String(on));
}

/** Selects an element in Edit mode, by clicking it. */
async function select(page: Page, element: Locator) {
  await editMode(page, true);
  await element.click();
  await expect(button(page, 'Delete Element')).toBeEnabled();
}

/** Writes the new thread the pane is open for. */
async function post(page: Page, text: string) {
  const box = pane(page).getByRole('textbox', { name: 'Comment', exact: true });
  await expect(box).toBeFocused();
  await page.keyboard.type(text);
  await pane(page).getByRole('button', { name: 'Comment', exact: true }).click();
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

test('[PAGES-REVIEW-001] New Comment, and the selected element’s Comment, start a thread on it; replying, editing, resolving and deleting are each one change', async ({
  page,
}) => {
  await pageWith(page, '<h1>Title</h1><p>Body</p>');
  const heading = shown(page).getByRole('heading', { name: 'Title' });
  await expect(heading).toBeVisible();

  // Nothing selected: nothing to comment on.
  await ribbon(page).getByRole('tab', { name: 'Review' }).click();
  await expect(button(page, 'New Comment')).toBeDisabled();

  await select(page, heading);
  await ribbon(page).getByRole('tab', { name: 'Review' }).click();
  await button(page, 'New Comment').click();
  await expect(pane(page).getByText('On the heading “Title”')).toBeVisible();
  await post(page, 'Check the title');
  await expect(thread(page, 'On the heading “Title”').getByRole('article')).toHaveText([
    /You.*Check the title/,
  ]);

  // A reply, one change: undone as one.
  const first = thread(page, 'On the heading “Title”');
  await first.getByRole('textbox', { name: 'Reply' }).fill('Fixed');
  await first.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(first.getByRole('article')).toHaveCount(2);
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await button(page, 'Undo').click();
  await expect(first.getByRole('article')).toHaveCount(1);
  await button(page, 'Redo').click();
  await expect(first.getByRole('article')).toHaveCount(2);

  // Edited, from its menu.
  const reply = first.getByRole('article').nth(1);
  await reply.getByRole('button', { name: 'More options' }).click();
  await first.getByRole('menuitem', { name: 'Edit comment' }).click();
  await first.getByRole('textbox', { name: 'Edit comment' }).fill('Fixed it');
  await first.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(reply).toContainText('Fixed it');

  // The element's own Comment, in its selection label, on another one.
  await select(page, shown(page).getByText('Body'));
  await shown(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(pane(page).getByText('On the paragraph “Body”')).toBeVisible();
  await post(page, 'Shorter, please');
  await expect(thread(page, 'On the paragraph “Body”')).toContainText('Shorter, please');
  await expect(threads(page).getByRole('listitem')).toHaveCount(2);

  // Resolved: it leaves the list; undone, it is back.
  await first.getByRole('button', { name: 'Resolve thread' }).click();
  await expect(threads(page).getByRole('listitem')).toHaveCount(1);
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await button(page, 'Undo').click();
  await expect(threads(page).getByRole('listitem')).toHaveCount(2);

  // Deleted, the thread whole, once asked.
  const body = thread(page, 'On the paragraph “Body”');
  await body.getByRole('button', { name: 'More options' }).click();
  await body.getByRole('menuitem', { name: 'Delete thread' }).click();
  await page
    .getByRole('dialog', { name: 'Delete comment thread' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(threads(page).getByRole('listitem')).toHaveCount(1);

  // Kept with the workbook.
  await saved(page);
  await page.reload();
  await page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name: 'Page1' }).click();
  await ribbon(page).getByRole('tab', { name: 'Review' }).click();
  await button(page, 'Show Comments').click();
  await expect(thread(page, 'On the heading “Title”').getByRole('article')).toHaveCount(2);
});

test('[PAGES-REVIEW-002] an element with an open thread is marked, in Edit mode and out of it; the mark opens the thread, and Show Comments lists them all', async ({
  page,
}) => {
  await pageWith(
    page,
    '<h1>Title</h1><p>Body</p><div style="height: 2000px"></div><p>Far below</p>',
  );
  const heading = shown(page).getByRole('heading', { name: 'Title' });
  await select(page, heading);
  await ribbon(page).getByRole('tab', { name: 'Review' }).click();
  await button(page, 'New Comment').click();
  await post(page, 'Check the title');

  // At its top right, in Edit mode.
  await expect(mark(page, 'the heading “Title”')).toBeVisible();
  const box = await heading.boundingBox();
  const at = await mark(page, 'the heading “Title”').boundingBox();
  if (box === null || at === null) throw new Error('Not drawn');
  expect(Math.abs(at.x + at.width / 2 - (box.x + box.width))).toBeLessThan(at.width);
  expect(Math.abs(at.y + at.height / 2 - box.y)).toBeLessThan(at.height);
  await expect(mark(page, 'the paragraph “Body”')).toHaveCount(0);

  // Out of it, too: clicking the mark opens the thread, its reply box ready.
  await page
    .getByRole('complementary', { name: 'Comments' })
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(pane(page)).toHaveCount(0);
  await editMode(page, false);
  await expect(mark(page, 'the heading “Title”')).toBeVisible();
  await mark(page, 'the heading “Title”').click();
  const opened = thread(page, 'On the heading “Title”');
  await expect(opened).toHaveAttribute('aria-current', 'true');
  await expect(opened.getByRole('textbox', { name: 'Reply' })).toBeFocused();

  // It follows its element as the page scrolls.
  const far = shown(page).getByText('Far below');
  await select(page, far);
  await shown(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await post(page, 'Move this up');
  await expect(mark(page, 'the paragraph “Far below”')).toBeInViewport();
  await heading.scrollIntoViewIfNeeded();
  await expect(mark(page, 'the paragraph “Far below”')).not.toBeInViewport();
  await expect(mark(page, 'the heading “Title”')).toBeInViewport();

  // Show Comments lists the page's threads, each with its element.
  await page
    .getByRole('complementary', { name: 'Comments' })
    .getByRole('button', { name: 'Close' })
    .click();
  await ribbon(page).getByRole('tab', { name: 'Review' }).click();
  await button(page, 'Show Comments').click();
  await expect(threads(page).getByRole('listitem')).toHaveCount(2);
  await expect(thread(page, 'On the heading “Title”')).toContainText('Check the title');
  await expect(thread(page, 'On the paragraph “Far below”')).toContainText('Move this up');

  // Its element taken out: the thread stays, saying so, and its mark goes.
  await select(page, heading);
  await button(page, 'Delete Element').click();
  await expect(heading).toHaveCount(0);
  await expect(thread(page, 'On an element taken out')).toContainText('Check the title');
  await expect(threads(page).getByRole('listitem')).toHaveCount(2);
  // Until it is resolved.
  await thread(page, 'On an element taken out')
    .getByRole('button', { name: 'Resolve thread' })
    .click();
  await expect(threads(page).getByRole('listitem')).toHaveCount(1);

  // A resolved thread's element is no longer marked.
  await thread(page, 'On the paragraph “Far below”')
    .getByRole('button', { name: 'Resolve thread' })
    .click();
  await expect(mark(page, 'the paragraph “Far below”')).toHaveCount(0);
  await expect(pane(page).getByText('There are no comments on this page.')).toBeVisible();
});

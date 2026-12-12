// An editor as a host embeds it (docs/vision.md, layer 4): `chrome` hides the parts a host
// does without, and Google Fonts are asked for only when the host offers them.
import { expect, type Locator, type Page, test } from '@playwright/test';

/** A new workbook from the workspace: its ID. */
async function newWorkbook(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  const book = /#\/book\/([^/]+)/.exec(page.url())?.[1];
  if (!book) throw new Error(`No workbook in ${page.url()}`);
  return decodeURIComponent(book);
}

/**
 * A new workbook shown at a new tab of `kind`: the harness's `book` and `tab` for it. The tab is
 * named, not left for the harness to find as the last shown: the editor tells the backend which
 * tab was last shown after it paints, which a slow browser may not have done before the test
 * goes to the harness.
 */
async function newWorkbookAt(page: Page, kind: 'Sheet' | 'Presentation'): Promise<string> {
  const book = await newWorkbook(page);
  const previous = page.url();
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: `New ${kind}`, exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(previous);
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  const tab = /#\/book\/[^/]+\/([^/?]+)/.exec(page.url())?.[1];
  if (!tab) throw new Error(`No tab in ${page.url()}`);
  return `${book}&tab=${tab}`;
}

const document = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });

/**
 * Right-clicks `target` until the editor's menu shows `item`. A right-click that comes before
 * the editor listens for it (a slow browser, just after the page loads) gets the browser's own
 * menu instead.
 */
async function openMenu(target: Locator, item: Locator) {
  await expect(async () => {
    await target.click({ button: 'right' });
    await expect(item).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

test('chrome hides the header, ribbon, tab bar and status bar', async ({ page }) => {
  const book = await newWorkbook(page);
  await page.goto(`/harness/embed.html?book=${book}&bare`);
  await expect(document(page)).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Document commands' })).toBeHidden();
  await expect(page.getByRole('tablist', { name: 'Documents' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'File', exact: true })).toBeHidden();
  await expect(page.locator('.uo-editor .editor-header')).toBeHidden();
  await expect(page.getByRole('group', { name: 'Document status' })).toBeHidden();

  // The document is still edited, and the page's address stays the host's.
  const address = page.url();
  await document(page).click();
  await page.keyboard.insertText('Embedded');
  await expect(document(page).getByRole('paragraph')).toHaveText(['Embedded']);
  expect(page.url()).toBe(address);
});

test('Google Fonts are offered only by a host that passes them', async ({ page }) => {
  const google: string[] = [];
  page.on('request', (request) => {
    if (/fonts\.(googleapis|gstatic)\.com/.test(request.url())) google.push(request.url());
  });
  const book = await newWorkbook(page);
  const options = async () => {
    await expect(document(page)).toBeVisible();
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
    return page.getByRole('menuitemcheckbox', { name: 'Download Google Fonts when used' });
  };

  await page.goto(`/harness/embed.html?book=${book}`);
  await expect(page.getByRole('menuitem', { name: 'Your name', exact: true })).toBeHidden();
  await expect(await options()).toBeHidden();
  await expect(page.getByRole('menuitem', { name: 'Your name', exact: true })).toBeVisible();

  await page.goto(`/harness/embed.html?book=${book}&fonts`);
  await expect(await options()).toBeVisible();
  expect(google).toEqual([]);
});

test('a host that lets people view keeps the document as it is', async ({ page }) => {
  const book = await newWorkbook(page);
  await page.goto(`/harness/embed.html?book=${book}`);
  await document(page).click();
  await page.keyboard.insertText('Kept');
  await expect(document(page).getByRole('paragraph')).toHaveText(['Kept']);

  await page.goto(`/harness/embed.html?book=${book}&mode=view`);
  await expect(document(page).getByRole('paragraph')).toHaveText(['Kept']);
  await document(page).click();
  await page.keyboard.insertText('Changed');
  await page.keyboard.press('Backspace');
  await expect(document(page).getByRole('paragraph')).toHaveText(['Kept']);
  // Viewing is the one mode offered.
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Viewing', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Viewing/ })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: /^(Editing|Reviewing)/ })).toHaveCount(0);
});

test('a host that lets people comment keeps the text and takes their comments', async ({
  page,
}) => {
  const book = await newWorkbook(page);
  await page.goto(`/harness/embed.html?book=${book}`);
  await document(page).click();
  await page.keyboard.insertText('Kept words');
  await expect(document(page).getByRole('paragraph')).toHaveText(['Kept words']);

  await page.goto(`/harness/embed.html?book=${book}&mode=comment`);
  const text = document(page).getByRole('paragraph');
  await expect(text).toHaveText(['Kept words']);
  // The text is as it was, whatever is typed, pasted or formatted.
  await document(page).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('Changed');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.press('ControlOrMeta+x');
  await expect(text).toHaveText(['Kept words']);
  await expect(document(page).locator('strong, b')).toHaveCount(0);
  // Commenting and Viewing are the modes offered.
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Commenting', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Commenting/ })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: /^Viewing/ })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: /^(Editing|Reviewing)/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // A comment on the word at the caret, from the keys.
  await text.getByText('Kept words').click();
  await page.keyboard.press('End');
  await page.keyboard.press('ControlOrMeta+Alt+m');
  const card = page.getByRole('dialog', { name: 'Comment' });
  await card.getByRole('textbox', { name: 'Comment' }).fill('Which words?');
  await card.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(card).toContainText('Which words?');
  // Replied to and resolved in the pane.
  await page.getByRole('button', { name: 'Show Comments', exact: true }).click();
  const threads = page.getByRole('list', { name: 'Comment threads' });
  await expect(threads).toContainText('words');
  await threads.getByRole('textbox', { name: 'Reply' }).fill('These');
  await threads.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(threads).toContainText('These');
  await threads.getByRole('button', { name: 'Resolve thread' }).click();
  await expect(threads.getByRole('button', { name: 'Reopen' })).toBeVisible();
  // The right-click menu offers a comment and no change to the text.
  await openMenu(
    text.getByText('Kept words'),
    page.getByRole('menuitem', { name: 'New Comment', exact: true }),
  );
  await expect(page.getByRole('menuitem', { name: 'New Comment', exact: true })).toBeEnabled();
  await expect(page.getByRole('menuitem', { name: 'Cut', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(text).toHaveText(['Kept words']);
  await expect(page.getByRole('status').filter({ hasText: 'Saved to this device' })).toBeVisible();

  // Kept: a viewer sees the thread, and can neither reopen nor add one.
  await page.goto(`/harness/embed.html?book=${book}&mode=view`);
  await expect(text).toHaveText(['Kept words']);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Show Comments', exact: true }).click();
  await expect(threads).toContainText('Which words?');
  await expect(threads.getByRole('button', { name: 'Reopen' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'New Comment', exact: true })).toBeDisabled();
});

test('a host that lets people view keeps a sheet and a presentation as they are', async ({
  page,
}) => {
  const sheet = await newWorkbookAt(page, 'Sheet');
  await page.goto(`/harness/embed.html?book=${sheet}`);
  const a1 = page.getByRole('gridcell', { name: 'A1', exact: true });
  await a1.click();
  await page.keyboard.type('Kept\n');
  await expect(a1).toHaveText('Kept');

  await page.goto(`/harness/embed.html?book=${sheet}&mode=view`);
  await expect(a1).toHaveText('Kept');
  await expect(page.getByRole('button', { name: 'Viewing', exact: true })).toBeVisible();
  await a1.click();
  await page.keyboard.type('Changed\n');
  await page.keyboard.press('Delete');
  await expect(a1).toHaveText('Kept');
  await page.getByRole('button', { name: 'Viewing', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Viewing/ })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: /^Editing/ })).toHaveCount(0);

  const deck = await newWorkbookAt(page, 'Presentation');
  await page.goto(`/harness/embed.html?book=${deck}&mode=view`);
  await expect(page.getByRole('button', { name: 'Viewing', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Viewing', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Viewing/ })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: /^Editing/ })).toHaveCount(0);
});

test('a host replaces the built-in comments with its own extension', async ({ page }) => {
  const calls = page.getByRole('status', { name: 'Host calls' });
  const book = await newWorkbook(page);
  await page.goto(`/harness/embed.html?book=${book}&stub-comments`);
  await expect(document(page)).toBeVisible();
  // The editor's comments are gone: their button, their ribbon group and their menu item.
  await expect(page.getByRole('button', { name: 'Comments', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await expect(page.getByRole('button', { name: 'New Comment', exact: true })).toHaveCount(0);
  // The host's are there in their place, on the ribbon and in the text's menu.
  await page.getByRole('button', { name: 'Comment in Host', exact: true }).click();
  await expect(calls).toContainText('comment doc');
  await openMenu(
    document(page),
    page.getByRole('menuitem', { name: 'Comment in Host', exact: true }),
  );
  await expect(page.getByRole('menuitem', { name: 'New Comment', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Comment in Host', exact: true }).click();
  await expect(calls).toHaveText(/comment doc\ncomment doc/);

  // A sheet's too.
  const sheet = await newWorkbookAt(page, 'Sheet');
  await page.goto(`/harness/embed.html?book=${sheet}&stub-comments`);
  const a1 = page.getByRole('gridcell', { name: 'A1', exact: true });
  await openMenu(a1, page.getByRole('menuitem', { name: 'Comment in Host', exact: true }));
  await expect(page.getByRole('menuitem', { name: 'New Comment', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Comment in Host', exact: true }).click();
  await expect(calls).toContainText('comment sheet');
  await expect(page.getByRole('button', { name: 'Comments', exact: true })).toHaveCount(0);
});

test('a host replaces Find, links, version history and Show Changes', async ({ page }) => {
  // A document, a sheet and a presentation, each twice: about 27 s on CI's runners.
  test.slow();
  // Wide enough that no ribbon group is folded into More options.
  await page.setViewportSize({ width: 2200, height: 900 });
  const REPLACE = '&replace=find,links,version-history,changes';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const item = (name: string | RegExp) =>
    page.getByRole('menuitem', { name, ...(typeof name === 'string' && { exact: true }) });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click();
  const navigation = page.getByRole('complementary', { name: 'Navigation' });
  const findDialog = page.getByRole('dialog', { name: 'Find and Replace' });

  // A document's, as the editor has them.
  const book = await newWorkbook(page);
  await page.goto(`/harness/embed.html?book=${book}`);
  await document(page).click();
  await page.keyboard.insertText('Some words');
  await expect(button('Find')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(navigation).toBeVisible();
  await document(page).click();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Insert Link' })).toBeVisible();
  await page.keyboard.press('Escape');
  await tab('Insert');
  await expect(button('Link')).toBeVisible();
  await tab('Review');
  await expect(button('Show Changes')).toBeVisible();
  await openMenu(document(page), item('Link'));
  await page.keyboard.press('Escape');

  // Replaced: the ribbon's, the menu's and the keys' are gone.
  await page.goto(`/harness/embed.html?book=${book}${REPLACE}`);
  await expect(document(page)).toBeVisible();
  await expect(button('Select')).toBeVisible();
  await expect(button('Find')).toHaveCount(0);
  await tab('Insert');
  await expect(button('Table of Contents')).toBeVisible();
  await expect(button('Link')).toHaveCount(0);
  await tab('Review');
  await expect(button('Word Count')).toBeVisible();
  await expect(button('Show Changes')).toHaveCount(0);
  await openMenu(document(page), item('Paragraph Options…'));
  await expect(item('Link')).toHaveCount(0);
  await expect(item(/^Search/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await document(page).click();
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.press('ControlOrMeta+h');
  await page.keyboard.press('ControlOrMeta+k');
  // The keys went past: the text still has the keyboard.
  await page.keyboard.insertText('More');
  await expect(document(page).getByRole('paragraph')).toHaveText(['Some wordsMore']);
  await expect(navigation).toHaveCount(0);
  await expect(findDialog).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Insert Link' })).toHaveCount(0);

  // A sheet's, as the editor has them.
  const sheet = await newWorkbookAt(page, 'Sheet');
  await page.goto(`/harness/embed.html?book=${sheet}`);
  const a1 = page.getByRole('gridcell', { name: 'A1', exact: true });
  await openMenu(a1, item('Insert link'));
  await expect(item('Show Changes')).toBeVisible();
  await page.keyboard.press('Escape');
  await a1.click();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(findDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button('Find & Select')).toBeVisible();
  await tab('Insert');
  await expect(button('Link')).toBeVisible();
  await tab('Review');
  await expect(button('Show Changes')).toBeVisible();
  await expect(button('Version History')).toBeVisible();
  await button('File').click();
  await expect(item('Version History')).toBeVisible();
  await page.keyboard.press('Escape');

  // Replaced.
  await page.goto(`/harness/embed.html?book=${sheet}${REPLACE}`);
  await expect(button('Sort & Filter')).toBeVisible();
  await expect(button('Find & Select')).toHaveCount(0);
  await tab('Insert');
  await expect(button('Slicer')).toBeVisible();
  await expect(button('Link')).toHaveCount(0);
  await tab('Review');
  await expect(button('Spelling')).toBeVisible();
  await expect(button('Show Changes')).toHaveCount(0);
  await expect(button('Version History')).toHaveCount(0);
  await button('File').click();
  await expect(item('Print')).toBeVisible();
  await expect(item('Version History')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await openMenu(a1, item('Copy Link'));
  await expect(item('Insert link')).toHaveCount(0);
  await expect(item('Show Changes')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await a1.click();
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.press('ControlOrMeta+g');
  await page.keyboard.type('Typed\n');
  await expect(a1).toHaveText('Typed');
  await expect(findDialog).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test("a host replaces a presentation's Find, links and version history", async ({ page }) => {
  await page.setViewportSize({ width: 2200, height: 900 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click();
  const deck = await newWorkbookAt(page, 'Presentation');
  for (const replaced of [false, true]) {
    await page.goto(
      `/harness/embed.html?book=${deck}${replaced ? '&replace=find,links,version-history' : ''}`,
    );
    const shown = (control: ReturnType<typeof button>) =>
      replaced ? expect(control).toHaveCount(0) : expect(control).toBeVisible();
    await tab('Home');
    await expect(button('Shapes')).toBeVisible();
    await shown(button('Find'));
    await tab('Insert');
    await expect(button('Header & Footer')).toBeVisible();
    await shown(button('Link'));
    await button('File').click();
    await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible();
    await shown(page.getByRole('menuitem', { name: 'Version History', exact: true }));
    await page.keyboard.press('Escape');
  }
});

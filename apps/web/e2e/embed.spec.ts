// An editor as a host embeds it (docs/vision.md, layer 4): `chrome` hides the parts a host
// does without, and Google Fonts are asked for only when the host offers them.
import { expect, type Page, test } from '@playwright/test';

/** A new workbook from the workspace: its ID. */
async function newWorkbook(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  const book = /#\/book\/([^/]+)/.exec(page.url())?.[1];
  if (!book) throw new Error(`No workbook in ${page.url()}`);
  return decodeURIComponent(book);
}

/** A new workbook shown at a new tab of `kind`: its ID. */
async function newWorkbookAt(page: Page, kind: 'Sheet' | 'Presentation'): Promise<string> {
  const book = await newWorkbook(page);
  const previous = page.url();
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: `New ${kind}`, exact: true }).click();
  await expect.poll(() => page.url()).not.toBe(previous);
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  return book;
}

const document = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });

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
  await document(page).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'New Comment', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Comment in Host', exact: true }).click();
  await expect(calls).toHaveText(/comment doc\ncomment doc/);

  // A sheet's too.
  const sheet = await newWorkbookAt(page, 'Sheet');
  await page.goto(`/harness/embed.html?book=${sheet}&stub-comments`);
  const a1 = page.getByRole('gridcell', { name: 'A1', exact: true });
  await a1.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'New Comment', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Comment in Host', exact: true }).click();
  await expect(calls).toContainText('comment sheet');
  await expect(page.getByRole('button', { name: 'Comments', exact: true })).toHaveCount(0);
});

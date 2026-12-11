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

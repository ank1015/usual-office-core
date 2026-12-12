// Two workbooks' editors on one page share nothing (docs/vision.md, layer 4): each types into
// its own document, undoes its own changes, keeps its shortcuts inside it, goes to its own tabs
// without moving the other or the page's address, and marks its own misspellings.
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

const text = (editor: Locator) => editor.getByRole('textbox', { name: 'Document', exact: true });
const paragraphs = (editor: Locator) => text(editor).getByRole('paragraph');
const documents = (editor: Locator) =>
  editor.getByRole('tablist', { name: 'Documents' }).getByRole('tab');

test('two editors on one page do not interfere', async ({ page }) => {
  const a = await newWorkbook(page);
  const b = await newWorkbook(page);
  // Wide enough that each editor's ribbon shows its formatting buttons.
  await page.setViewportSize({ width: 2800, height: 900 });
  await page.goto(`/harness/two-editors.html?a=${a}&b=${b}`);
  const one = page.getByRole('region', { name: 'Editor A' });
  const two = page.getByRole('region', { name: 'Editor B' });
  await expect(text(one)).toBeVisible();
  await expect(text(two)).toBeVisible();
  const address = page.url();

  // Each types into its own document.
  await text(one).click();
  await page.keyboard.insertText('Alpha');
  await text(two).click();
  await page.keyboard.insertText('Beta');
  await expect(paragraphs(one)).toHaveText(['Alpha']);
  await expect(paragraphs(two)).toHaveText(['Beta']);

  // A shortcut acts in the editor the keyboard is in: Bold here, nothing there.
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(two.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await text(one).click();
  await expect(one.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  // Undo takes back the editor's own changes only.
  await text(two).click();
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(two)).toHaveText(['']);
  await expect(paragraphs(one)).toHaveText(['Alpha']);

  // A new tab in one editor shows there; the other stays, and the page's address too.
  await one.getByRole('button', { name: 'Add Document', exact: true }).click();
  await one.getByRole('menuitem', { name: 'New Document', exact: true }).click();
  await expect(one.getByRole('tab', { name: 'Document 2' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(two.getByRole('tab', { name: 'Document 2' })).toHaveCount(0);
  await expect(paragraphs(two)).toHaveText(['']);
  expect(page.url()).toBe(address);

  // Each keeps what it showed when opened again.
  await page.reload();
  await expect(documents(one)).toHaveCount(2);
  await expect(documents(two)).toHaveCount(1);

  // Each marks its own misspellings: the page's highlight holds both editors' words.
  await text(one).click();
  await page.keyboard.insertText('A mispelled word');
  await text(two).click();
  await page.keyboard.insertText('Anothr one');
  const marked = () =>
    page.evaluate(() =>
      [...(CSS.highlights.get('doc-spelling') ?? [])].map(
        (range) =>
          range.startContainer.parentElement?.closest('section')?.getAttribute('aria-label') ?? '',
      ),
    );
  await expect.poll(async () => (await marked()).toSorted()).toEqual(['Editor A', 'Editor B']);
});

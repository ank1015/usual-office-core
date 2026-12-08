import { expect, test, type Page } from '@playwright/test';
import {
  newDocument,
  newTab,
  openFixture,
  paragraphs,
  text,
} from '../../../spec/acceptance/doc-fixtures.ts';
import type { StoredDocument } from '../src/storage.ts';

const tabs = (p: Page) => p.getByRole('tablist', { name: 'Documents' });
const tab = (p: Page, name: string) => tabs(p).getByRole('tab', { name, exact: true });
const item = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true });
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const title = (p: Page) => p.getByRole('textbox', { name: 'File name' });
const home = (p: Page) => p.getByRole('link', { name: 'Back to the workspace' }).click();
const bookUrl = (p: Page) => p.url().split('/').slice(0, -1).join('/');

async function fileMenu(p: Page, ...path: string[]) {
  await button(p, 'File').click();
  for (const name of path) await item(p, name).click();
}
async function records(p: Page) {
  return p.evaluate(
    () =>
      new Promise<StoredDocument[]>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction('documents').objectStore('documents').getAll();
          req.onsuccess = () => {
            // The tabs' and grids' records: not the workbooks' books and logs (CHANGE-LOG-008).
            resolve((req.result as StoredDocument[]).filter((r) => typeof r.book === 'string'));
            db.close();
          };
          req.addEventListener('error', () => reject(req.error));
        };
        open.addEventListener('error', () => reject(open.error));
      }),
  );
}
async function renameTab(p: Page, old: string, name: string) {
  await tab(p, old).click({ button: 'right' });
  await item(p, 'Rename').click();
  const input = p.getByRole('textbox', { name: 'Document name' });
  await input.fill(name);
  await input.press('Enter');
}
async function command(p: Page, doc: string, action: string) {
  await tab(p, doc).click({ button: 'right' });
  await item(p, action).click();
}
async function selectTab(p: Page, name: string) {
  await tab(p, name).click();
  await expect(tab(p, name)).toHaveAttribute('aria-selected', 'true');
  await expect(text(p)).toBeVisible();
}

test('[DOCS-BOOK-001] unique document names and the smallest available number', async ({
  page,
}) => {
  await newDocument(page);
  await expect(title(page)).toHaveValue('Untitled workbook');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1']);
  await expect(paragraphs(page)).toHaveText('');
  await newTab(page);
  await renameTab(page, 'Document 2', 'Notes');
  await newTab(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Notes', 'Document 2']);
  await renameTab(page, 'Document 2', 'nOtEs');
  await expect(page.getByRole('alert')).toHaveText('There is already a document named nOtEs.');
  await renameTab(page, 'Document 2', '   ');
  await expect(tab(page, 'Document 2')).toHaveAttribute('aria-selected', 'true');
});

test('[DOCS-BOOK-002] workbook addresses reopen the last tab and reject unknown or pre-workbook records', async ({
  page,
}) => {
  await newDocument(page);
  const book = bookUrl(page);
  await newTab(page);
  const second = page.url();
  await home(page);
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(page).toHaveURL(second);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.onsuccess = () => {
          const tx = open.result.transaction('documents', 'readwrite');
          tx.objectStore('documents').put({ id: 'legacy', name: 'Legacy document', content: '{}' });
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.addEventListener('abort', () => reject(tx.error));
        };
      }),
  );
  for (const url of [book + '/legacy', book + '/unknown', '/#/book/unknown', '/#/doc/legacy']) {
    await page.goto(url);
    await expect(button(page, 'New workbook')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Legacy document' })).toHaveCount(0);
  }
});

test('[DOCS-BOOK-003] tab switching saves only the edited document and keeps its undo', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('First draft');
  await newTab(page);
  const first = (await records(page)).find((d) => d.tab === 0);
  expect(first).toBeDefined();
  await page.keyboard.insertText('Second draft');
  await expect(page.getByRole('status').first()).toHaveText('Saved to this device');
  expect((await records(page)).find((d) => d.tab === 0)).toEqual(first);
  await selectTab(page, 'Document 1');
  await expect(paragraphs(page)).toHaveText('First draft');
  await text(page).press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText('');
  await selectTab(page, 'Document 2');
  await expect(paragraphs(page)).toHaveText('Second draft');
  await text(page).press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText('');
});

test('[DOCS-BOOK-003] other windows follow membership, order, names and deletion', async ({
  page,
  context,
}) => {
  await newDocument(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await newTab(other);
  await renameTab(other, 'Document 2', 'Notes');
  await command(other, 'Notes', 'Move Left');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Notes', 'Document 1']);
  await command(other, 'Document 1', 'Delete');
  await other.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(tab(page, 'Notes')).toHaveAttribute('aria-selected', 'true');
  await fileMenu(other, 'Delete');
  await other.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(button(page, 'New workbook')).toBeVisible();
});

test('[DOCS-BOOK-004] Add Document, keyboard selection and the scrolling tab strip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await newDocument(page);
  await button(page, 'Add Document').click();
  await item(page, 'New Document').click();
  await expect(tab(page, 'Document 2')).toHaveAttribute('aria-selected', 'true');
  await newTab(page);
  await tab(page, 'Document 3').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tab(page, 'Document 2')).toBeFocused();
  await expect(tab(page, 'Document 3')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await expect(tab(page, 'Document 2')).toHaveAttribute('aria-selected', 'true');
  for (let i = 0; i < 5; i++) await newTab(page);
  expect(await tabs(page).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});

test('[DOCS-BOOK-004] Ctrl+Option+arrows show the next and previous document', async ({ page }) => {
  await newDocument(page);
  await newTab(page);
  await text(page).pressSequentially('one two');
  await page.keyboard.press('Control+Alt+ArrowLeft');
  await expect(tab(page, 'Document 1')).toHaveAttribute('aria-selected', 'true');
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Control+Alt+ArrowLeft');
  await expect(tab(page, 'Document 1')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Alt+ArrowRight');
  await expect(tab(page, 'Document 2')).toHaveAttribute('aria-selected', 'true');
  await expect(paragraphs(page)).toHaveText('One two');
});

test('[DOCS-BOOK-004] the list button hides the tabs, and All Documents shows them again', async ({
  page,
}) => {
  await newDocument(page);
  await newTab(page);
  await button(page, 'Hide Document Tabs').click();
  await expect(tabs(page)).toBeHidden();
  await expect(button(page, 'Add Document')).toHaveCount(0);
  await button(page, 'All Documents').click();
  await item(page, 'New').hover();
  await item(page, 'New Document').click();
  await expect(page.getByRole('menuitemradio')).toHaveCount(0);
  await button(page, 'All Documents').click();
  await expect(page.getByRole('menuitemradio', { name: 'Document 3' })).toBeChecked();
  await page.keyboard.press('Escape');
  await button(page, 'All Documents').click();
  await expect(page.getByRole('menuitemradio', { name: 'Document 3' })).toBeChecked();
  await page.getByRole('menuitemradio', { name: 'Document 1', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Document 1' })).toHaveCount(0);
  await expect(tabs(page)).toBeHidden();
  await button(page, 'All Documents').click();
  await expect(page.getByRole('menuitemradio', { name: 'Document 1' })).toBeChecked();
  await item(page, 'Expand Tabs').click();
  await expect(tab(page, 'Document 1')).toHaveAttribute('aria-selected', 'true');
  await expect(button(page, 'Hide Document Tabs')).toBeVisible();
  await expect(button(page, 'Add Document')).toBeVisible();
});

test('[DOCS-BOOK-004] switching keeps the frame, zoom and Styles pane', async ({ page }) => {
  await newDocument(page);
  await newTab(page);
  await button(page, 'Styles list').click();
  await item(page, 'See More Styles').click();
  const styles = page.getByRole('complementary', { name: 'Styles' });
  const heading = styles.getByRole('button', { name: 'Heading 1', exact: true });
  await heading.click();
  await expect(heading).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Zoom In').click();
  const insert = page.getByRole('tab', { name: 'Insert', exact: true });
  await insert.click();
  const monitor = await page.evaluateHandle(() => {
    for (const element of document.querySelectorAll('.editor-header, .x-ribbon, .doc-status'))
      Object.assign(element, { stayedMounted: true });
    const frames = { count: 0, blank: false, request: 0 };
    function sample() {
      frames.count++;
      if (!document.querySelector('.editor .doc-body [contenteditable=true]')) frames.blank = true;
      frames.request = requestAnimationFrame(sample);
    }
    frames.request = requestAnimationFrame(sample);
    return () => {
      cancelAnimationFrame(frames.request);
      return frames;
    };
  });
  await selectTab(page, 'Document 1');
  const frames = await monitor.evaluate((stop) => stop());
  await monitor.dispose();
  expect(frames.count).toBeGreaterThan(0);
  expect(frames.blank).toBe(false);
  expect(
    await page
      .locator('.editor-header, .x-ribbon, .doc-status')
      .evaluateAll((nodes) => nodes.map((node) => 'stayedMounted' in node)),
  ).toEqual([true, true, true]);
  await expect(insert).toHaveAttribute('aria-selected', 'true');
  await expect(button(page, 'Zoom')).toHaveText('110%');
  await expect(styles.getByRole('button', { name: 'Normal', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await home(page);
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(page.getByRole('tab', { name: 'Home', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(button(page, 'Zoom')).toHaveText('100%');
  await expect(styles).toHaveCount(0);
});

test('[DOCS-BOOK-004] switching clears the selection and Find query', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.insertText('First document');
  await newTab(page);
  await page.keyboard.insertText('Second document');
  await text(page).press('ControlOrMeta+a');
  await expect(page.getByText('2 of 2 words', { exact: true })).toBeVisible();
  await text(page).press('ControlOrMeta+f');
  const search = page.getByRole('searchbox', { name: 'Search document' });
  await expect(search).toHaveValue('Second document');
  await selectTab(page, 'Document 1');
  await expect(search).toHaveCount(0);
  await expect(page.getByText('2 words', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => getSelection()?.isCollapsed)).toBe(true);
  await text(page).press('ControlOrMeta+f');
  await expect(search).toHaveValue('');
});

test('[DOCS-BOOK-003] immediate switches keep the last keystroke in each document', async ({
  page,
}) => {
  await newDocument(page);
  await newTab(page);
  await selectTab(page, 'Document 1');
  for (const [value, next] of [
    ['First draft', 'Document 2'],
    ['Second draft', 'Document 1'],
  ] as const) {
    await text(page).pressSequentially(value);
    // Keyboard activation switches immediately, without the tab's double-click rename delay.
    await tab(page, next).press('Enter');
    await expect(tab(page, next)).toHaveAttribute('aria-selected', 'true');
  }
  await expect(paragraphs(page)).toHaveText('First draft');
  await selectTab(page, 'Document 2');
  await expect(paragraphs(page)).toHaveText('Second draft');
});

test('[DOCS-BOOK-005] rename, duplicate, move, drag and confirm deletion', async ({ page }) => {
  await newDocument(page);
  await tab(page, 'Document 1').click({ button: 'right' });
  await expect(item(page, 'Delete')).toHaveCount(0);
  await item(page, 'Rename').click();
  const name = page.getByRole('textbox', { name: 'Document name' });
  await name.fill('Discarded');
  await name.press('Escape');
  await renameTab(page, 'Document 1', 'Plan');
  await text(page).pressSequentially('Draft');
  await command(page, 'Plan', 'Duplicate');
  await expect(tab(page, 'Plan (2)')).toHaveAttribute('aria-selected', 'true');
  await expect(paragraphs(page)).toHaveText('Draft');
  await command(page, 'Plan', 'Duplicate');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Plan', 'Plan (3)', 'Plan (2)']);
  await command(page, 'Plan (3)', 'Move Right');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Plan', 'Plan (2)', 'Plan (3)']);
  await tab(page, 'Plan (3)').dragTo(tab(page, 'Plan'));
  await expect(tabs(page).getByRole('tab')).toHaveText(['Plan (3)', 'Plan', 'Plan (2)']);
  await command(page, 'Plan', 'Delete');
  await page
    .getByRole('dialog', { name: 'Delete Plan?' })
    .getByRole('button', { name: 'Cancel' })
    .click();
  await expect(tab(page, 'Plan')).toBeVisible();
});

test('[DOCS-BOOK-005] Tab Color washes a document tab, kept after reload, and No Color clears it', async ({
  page,
}) => {
  await newDocument(page);
  await newTab(page);
  await command(page, 'Document 1', 'Tab Color');
  await page.getByRole('menuitemradio', { name: 'Blue', exact: true }).click();
  const coloured = tab(page, 'Document 1');
  // Not chosen, the tab is a light wash of its colour with dark text, as a chosen one.
  await expect(tab(page, 'Document 2')).toHaveAttribute('aria-selected', 'true');
  await expect(coloured).toHaveCSS('background-image', /linear-gradient/);
  await expect(coloured).toHaveCSS('color', 'rgb(32, 32, 32)');
  await expect
    .poll(async () => (await records(page)).find((r) => r.name === 'Document 1')?.color)
    .toBe('#0070c0');
  await page.reload();
  await expect(coloured).toHaveCSS('background-image', /linear-gradient/);
  await selectTab(page, 'Document 1');
  await expect(coloured).toHaveCSS('background-image', /linear-gradient/);
  await command(page, 'Document 1', 'Tab Color');
  await page.getByRole('menuitem', { name: 'No Color', exact: true }).click();
  await expect(coloured).toHaveCSS('background-image', 'none');
});

test('[DOCS-BOOK-006] add a Word file, report loss and deduplicate its tab name', async ({
  page,
}) => {
  await newDocument(page);
  const book = bookUrl(page);
  for (const name of ['unresolved-link', 'unresolved-link (2)']) {
    await button(page, 'Add Document').click();
    const picker = page.waitForEvent('filechooser');
    await item(page, 'Upload From Device…').click();
    await (await picker).setFiles('crates/core/tests/fixtures/unresolved-link.docx');
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('alert')).toHaveText('Kept as text: 1 link.');
    expect(bookUrl(page)).toBe(book);
  }
});

test('[DOCS-BOOK-007] workbook facts, Home download submenu, File New and recent workbooks', async ({
  page,
}) => {
  await newDocument(page);
  await newTab(page);
  await title(page).fill('Annual review');
  await title(page).press('Enter');
  await fileMenu(page, 'Info');
  const info = page.getByLabel('File info');
  await expect(info).toContainText('Annual review');
  await expect(
    info.locator('div').filter({ has: page.getByText('Documents', { exact: true }) }),
  ).toHaveText('Documents2');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await fileMenu(page, 'New', 'Blank workbook');
  await expect(title(page)).toHaveValue('Untitled workbook');
  await fileMenu(page, 'Open', 'Annual review');
  await expect(tab(page, 'Document 2')).toHaveAttribute('aria-selected', 'true');
  await home(page);
  const more = button(page, 'More actions for Annual review');
  await more.click();
  const download = page.waitForEvent('download');
  await item(page, 'Download').click();
  expect((await download).suggestedFilename()).toBe('Annual review.uoffice');
  await more.click();
  await item(page, 'Delete').click();
  await expect(page.getByRole('dialog')).toContainText('2 documents');
});

test('[LINK-REF-001] [LINK-REF-002] [LINK-REF-003] [LINK-RESOLVE-001] [LINK-UI-003] [LINK-UI-004] typed references and Open Source follow a copied workbook', async ({
  page,
}) => {
  const name = "Q3's report";
  await openFixture(
    page,
    name,
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
        blocks: [
          { kind: 'paragraph', id: 'p1', style: 'Heading 1', runs: [{ text: 'Revenue summary' }] },
        ],
      },
    }),
  );
  const original = bookUrl(page);
  await newTab(page);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(page, 'Link options').click();
  await item(page, 'Linked Content…').click();
  const dialog = page.getByRole('dialog', { name: 'Linked Content' });
  await dialog.getByLabel('Address').fill("'Unknown doc'#Intro");
  await expect(dialog.getByLabel('Preview')).toHaveText('Unknown doc is not in this workbook.');
  await dialog.getByLabel('Address').fill("'Q3''s report'#Revenue summary");
  await expect(dialog.getByLabel('Preview')).toHaveText('Revenue summary');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const link = text(page).locator('[data-doc-object=link]');
  await expect(link).toHaveText('Revenue summary');
  await renameTab(page, name, 'Notes');
  await command(page, 'Notes', 'Move Right');
  await expect
    .poll(async () => (await records(page)).find((d) => d.name === 'Document 1')?.content)
    .toContain('Notes#Revenue summary');
  await fileMenu(page, 'Create a Copy', 'Create a copy on this device');
  await expect(title(page)).toHaveValue("Copy of Q3's report");
  expect(bookUrl(page)).not.toBe(original);
  const book = page.url().split('/').at(-2);
  const copy = (await records(page)).filter((d) => d.book === book);
  expect(copy).toHaveLength(2);
  const copied = JSON.parse(copy.find((d) => d.name !== 'Notes')?.content ?? '{}').doc.blocks[0]
    .runs[0].object.link;
  expect(copied).toMatchObject({ file: book, part: copy.find((d) => d.name === 'Notes')?.id });
  await fileMenu(page, 'Info', 'Edit Links to Files');
  await button(page, 'Open Source').click();
  await expect(page).toHaveURL(new RegExp(copied.part + '\\?at=p1$'));
  await expect(tab(page, 'Notes')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('Revenue summary');
});

test('[LINK-UI-001] [LINK-UI-002] [LINK-ERROR-001] [LINK-ERROR-002] foreign links keep their cache and paste as copies', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  await text(page).pressSequentially('Quarterly sales');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ContextMenu');
  await item(page, 'Copy Link').click();
  const hash = new URL(page.url()).hash;
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(new RegExp('^' + hash + '\\?at='));
  const other = await context.newPage();
  const ref = {
    file: page.url().split('/').at(-2),
    part: page.url().split('/').at(-1),
    at: { anchor: 'p1' },
    shown: "'Document 1'#Intro",
  };
  await openFixture(
    other,
    'Elsewhere',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
        blocks: [
          {
            kind: 'paragraph',
            id: 'p1',
            style: 'Normal',
            runs: [
              {
                text: '\uFFFC',
                object: {
                  kind: 'link',
                  link: ref,
                  checked: 1,
                  cached: { type: 'text', paragraphs: [{ text: 'Cached' }] },
                },
              },
            ],
          },
        ],
      },
    }),
  );
  const broken = text(other).locator('[data-doc-object=link]');
  await expect(broken).toHaveAttribute('data-error', 'missingFile');
  await expect(broken).toContainText('Cached');
  await expect(broken).toHaveAttribute('title', 'Document 1 is not in this workbook.');
  await text(other).focus();
  await other.keyboard.press('End');
  await other.keyboard.press('ControlOrMeta+Alt+v');
  await other.getByRole('combobox', { name: 'Paste as' }).click();
  await expect(other.getByRole('option', { name: 'Paste Link' })).toHaveCount(0);
  await other.keyboard.press('Escape');
  await other.getByRole('dialog').getByRole('button', { name: 'Paste', exact: true }).click();
  await expect(text(other)).toContainText('Quarterly sales');
  await expect(broken).toHaveCount(1);
});

/** The tab order with each document's group: "Group 1/Document 2". */
async function order(p: Page) {
  return (await records(p))
    .toSorted((a, b) => a.tab - b.tab)
    .map((r) => (r.group ? `${r.group.name}/${r.name}` : r.name));
}
const dialog = (p: Page, name: string) => p.getByRole('dialog', { name });

test('[DOCS-BOOK-008] New Group, the group tab and its menu, renaming and ungrouping', async ({
  page,
}) => {
  await newDocument(page);
  await newTab(page);
  await newTab(page);
  await button(page, 'Add Document').click();
  await item(page, 'New Group…').click();
  const make = dialog(page, 'New Group');
  await expect(make.getByRole('textbox', { name: 'Name' })).toHaveValue('Group 1');
  await expect(make.getByRole('button', { name: 'OK' })).toBeDisabled();
  await make.getByRole('checkbox', { name: 'Document 1' }).check();
  await make.getByRole('checkbox', { name: 'Document 3' }).check();
  await make.getByRole('button', { name: 'OK' }).click();
  await expect(tab(page, 'Group 1: Document 1')).toHaveAttribute('aria-selected', 'true');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Document 2']);
  expect(await order(page)).toEqual(['Group 1/Document 1', 'Group 1/Document 3', 'Document 2']);

  await tab(page, 'Group 1: Document 1').click();
  await expect(page.getByRole('menuitemradio', { name: 'Document 1' })).toBeChecked();
  await page.getByRole('menuitemradio', { name: 'Document 3' }).click();
  await expect(tab(page, 'Group 1: Document 3')).toHaveAttribute('aria-selected', 'true');
  await selectTab(page, 'Document 2');
  await expect(tab(page, 'Group 1')).toHaveAttribute('aria-selected', 'false');
  await text(page).focus();
  await page.keyboard.press('Control+Alt+ArrowLeft');
  await expect(tab(page, 'Group 1: Document 3')).toHaveAttribute('aria-selected', 'true');

  await tab(page, 'Document 2').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tab(page, 'Group 1: Document 3')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'Document 3' })).toBeChecked();
  await page.keyboard.press('Escape');

  await tab(page, 'Group 1: Document 3').click({ button: 'right' });
  await item(page, 'Rename Group…').click();
  await dialog(page, 'Rename Group').getByRole('textbox', { name: 'Name' }).fill('Drafts');
  await page.keyboard.press('Enter');
  await expect(tab(page, 'Drafts: Document 3')).toBeVisible();
  await tab(page, 'Drafts: Document 3').click({ button: 'right' });
  await item(page, 'Rename').click();
  await dialog(page, 'Rename Document').getByRole('textbox', { name: 'Name' }).fill('Notes');
  await page.keyboard.press('Enter');
  await expect(tab(page, 'Drafts: Notes')).toBeVisible();

  await button(page, 'Add Document').click();
  await item(page, 'New Group…').click();
  await make.getByRole('textbox', { name: 'Name' }).fill('drafts');
  await make.getByRole('checkbox', { name: 'Document 2' }).check();
  await make.getByRole('button', { name: 'OK' }).click();
  await expect(make.getByRole('alert')).toHaveText('There is already a group named drafts.');
  await make.getByRole('button', { name: 'Cancel' }).click();

  await button(page, 'Hide Document Tabs').click();
  await button(page, 'All Documents').click();
  await page.getByRole('menuitemradio', { name: 'Drafts' }).hover();
  await page.getByRole('menuitemradio', { name: 'Document 1' }).click();
  await button(page, 'All Documents').click();
  await item(page, 'Expand Tabs').click();
  await expect(tab(page, 'Drafts: Document 1')).toHaveAttribute('aria-selected', 'true');

  await tab(page, 'Drafts: Document 1').click();
  await item(page, 'Ungroup').click();
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Notes', 'Document 2']);
  expect(await order(page)).toEqual(['Document 1', 'Notes', 'Document 2']);
});

test('[DOCS-BOOK-008] Move to Group, Remove from Group, Move Left and Right, and dragging', async ({
  page,
}) => {
  await newDocument(page);
  for (let i = 0; i < 3; i++) await newTab(page);
  await tab(page, 'Document 2').click({ button: 'right' });
  await item(page, 'Move to Group').hover();
  await item(page, 'New Group…').click();
  const make = dialog(page, 'New Group');
  await expect(make.getByRole('checkbox', { name: 'Document 2' })).toBeChecked();
  await make.getByRole('button', { name: 'OK' }).click();
  await expect(tab(page, 'Group 1: Document 2')).toHaveAttribute('aria-selected', 'true');

  await tab(page, 'Document 4').click({ button: 'right' });
  await item(page, 'Move to Group').hover();
  await item(page, 'Group 1').click();
  await expect
    .poll(() => order(page))
    .toEqual(['Document 1', 'Group 1/Document 2', 'Group 1/Document 4', 'Document 3']);

  await command(page, 'Document 1', 'Move Right');
  await expect
    .poll(() => order(page))
    .toEqual(['Group 1/Document 2', 'Group 1/Document 4', 'Document 1', 'Document 3']);
  await command(page, 'Document 1', 'Move Left');
  await expect
    .poll(() => order(page))
    .toEqual(['Document 1', 'Group 1/Document 2', 'Group 1/Document 4', 'Document 3']);

  await tab(page, 'Group 1: Document 2').click();
  await page.getByRole('menuitemradio', { name: 'Document 4' }).click();
  await tab(page, 'Group 1: Document 4').click({ button: 'right' });
  await item(page, 'Move Left').click();
  await expect
    .poll(() => order(page))
    .toEqual(['Document 1', 'Group 1/Document 4', 'Group 1/Document 2', 'Document 3']);
  await tab(page, 'Group 1: Document 4').click({ button: 'right' });
  await item(page, 'Remove from Group').click();
  await expect
    .poll(() => order(page))
    .toEqual(['Document 1', 'Group 1/Document 2', 'Document 4', 'Document 3']);

  await tab(page, 'Document 3').dragTo(tab(page, 'Group 1'));
  await expect
    .poll(() => order(page))
    .toEqual(['Document 1', 'Group 1/Document 2', 'Group 1/Document 3', 'Document 4']);
  await tab(page, 'Group 1').dragTo(tab(page, 'Document 4'));
  await expect
    .poll(() => order(page))
    .toEqual(['Document 1', 'Document 4', 'Group 1/Document 2', 'Group 1/Document 3']);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Document 4', 'Group 1']);
});

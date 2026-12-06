import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { newTab, openFixture, text } from '../../../spec/acceptance/doc-fixtures.ts';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
// One after another: on a Mac every browser shares the system clipboard.
test.describe.configure({ mode: 'default' });

const cell = (p: Page, address: string) => p.getByRole('gridcell', { name: address, exact: true });
const input = (p: Page) => p.getByRole('textbox', { name: 'Cell input' });
const tab = (p: Page, name: string) =>
  p.getByRole('tablist', { name: 'Documents' }).getByRole('tab', { name, exact: true });
const item = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true });
const docLink = (p: Page) => text(p).locator('[data-doc-object="link"]');

async function shot(p: Page, name: string) {
  const dir = process.env['SHEETLINK_SHOTS'];
  if (dir) await p.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
}

/** Types each entry into its cell, as a person would. */
async function fill(p: Page, entries: Record<string, string>) {
  for (const [address, value] of Object.entries(entries)) {
    await cell(p, address).click();
    await p.keyboard.type(value);
    await p.keyboard.press('Enter');
  }
}

async function select(p: Page, from: string, to?: string) {
  await cell(p, from).click();
  if (to) await cell(p, to).click({ modifiers: ['Shift'] });
}

/** The cells' right-click menu: Copy Link › To Range. */
async function copyLinkToRange(p: Page, at: string) {
  await cell(p, at).click({ button: 'right' });
  const menu = p.getByRole('menu', { name: 'Cell actions' });
  await menu.getByRole('menuitem', { name: 'Copy Link', exact: true }).click();
  await p
    .getByRole('menu', { name: 'Copy Link', exact: true })
    .getByRole('menuitem', {
      name: 'To Range',
    })
    .click();
  await expect.poll(() => p.evaluate(() => navigator.clipboard.readText())).toContain('?at=');
}

/** A document's Paste Special › Paste Link (Ctrl+Alt+V). */
async function docPasteLink(p: Page) {
  await text(p).focus();
  await p.keyboard.press('ControlOrMeta+Alt+v');
  const dialog = p.getByRole('dialog', { name: 'Paste Special' });
  await dialog.getByRole('combobox', { name: 'Paste as' }).click();
  await p.getByRole('option', { name: 'Paste Link', exact: true }).click();
  await dialog.getByRole('button', { name: 'Paste', exact: true }).click();
}

/** Home › Paste options › Paste Link in a sheet. */
async function sheetPasteLink(p: Page) {
  await p.getByRole('button', { name: 'Paste options', exact: true }).click();
  const choice = p
    .getByRole('menu', { name: 'Paste', exact: true })
    .getByRole('menuitem', { name: 'Paste Link' });
  await expect(choice).toBeEnabled();
  await choice.click();
}

/** A document's text, all of it selected, then its right-click Copy Link. */
async function docCopyLink(p: Page) {
  await text(p).focus();
  await p.keyboard.press('ControlOrMeta+Home');
  await p.keyboard.press('Shift+End');
  await p.keyboard.press('ContextMenu');
  await item(p, 'Copy Link').click();
  await expect.poll(() => p.evaluate(() => navigator.clipboard.readText())).toContain('?at=');
}

/**
 * Types into the document's first paragraph before its last character: inside the anchor that
 * Copy Link made over it, which replacing all of it would leave empty, as Word's bookmarks.
 */
async function insertBeforeLast(p: Page, value: string) {
  await text(p).focus();
  await p.keyboard.press('ControlOrMeta+Home');
  await p.keyboard.press('End');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.type(value);
}

async function openDataEditLinks(p: Page) {
  await p.getByRole('tab', { name: 'Data', exact: true }).click();
  await p
    .getByRole('toolbar', { name: 'Data tools' })
    .getByRole('button', { name: 'More options' })
    .click();
  await item(p, 'Edit Links').click();
  return p.getByRole('dialog', { name: 'Edit Links' });
}

/** The workbook's sheets as last saved. */
function savedSheets(p: Page) {
  return p.evaluate(async () => {
    const book = location.hash.split('/')[2] ?? '';
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('usual-office-documents');
      open.addEventListener('success', () => resolve(open.result));
      open.addEventListener('error', () => reject(open.error));
    });
    const record = await new Promise<{ content: string } | undefined>((resolve, reject) => {
      const get = db
        .transaction('documents')
        .objectStore('documents')
        .get(book + '/sheets');
      get.addEventListener('success', () => resolve(get.result));
      get.addEventListener('error', () => reject(get.error));
    });
    db.close();
    return record?.content ?? '';
  });
}

/** When the workbook's one link was last resolved, as saved. */
async function checked(p: Page) {
  return Number(/"checked":\s*([\d.e+]+)/.exec(await savedSheets(p))?.[1] ?? 0);
}

/** A workbook with "Document 1" holding `value`, linked from Sheet1's A1 (LINK-SHEET-004). */
async function linkedFromDocument(p: Page, value: string) {
  await newSheetWorkbook(p);
  await tab(p, 'Document 1').click();
  await text(p).focus();
  await p.keyboard.type(value);
  await docCopyLink(p);
  await tab(p, 'Sheet1').click();
  await select(p, 'A1');
  await sheetPasteLink(p);
  await expect(cell(p, 'A1')).toHaveText(value);
}

test('[LINK-SHEET-001, LINK-SHEET-005, LINK-ANCHOR-001, LINK-RESOLVE-001, LINK-RESOLVE-002, LINK-VALUE-002] Copy Link on a range pastes in a document as a linked table that follows the sheet', async ({
  page: a,
  context,
}) => {
  // Wide enough for the Home tab's Insert button.
  await a.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(a);
  await fill(a, { A1: 'Region', B1: 'Sales', A2: 'East', B2: '120', A3: 'West', B3: '80' });
  await select(a, 'A1', 'B3');
  await copyLinkToRange(a, 'A1');
  const b = await context.newPage();
  await b.goto(a.url());
  await tab(b, 'Document 1').click();
  await docPasteLink(b);
  const table = b.getByRole('table', { name: 'Linked table' });
  await expect(table.getByRole('cell', { name: '120', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: 'West', exact: true })).toBeVisible();
  // A plain range is its rows: no header row of made-up names (LINK-VALUE-001).
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(table.getByRole('columnheader')).toHaveCount(0);
  await expect(table).not.toContainText('Column 1');
  await shot(b, 'doc-linked-table');
  await a.bringToFront();
  await fill(a, { B2: '150' });
  await b.bringToFront();
  await expect(table.getByRole('cell', { name: '150', exact: true })).toBeVisible({
    timeout: 1000,
  });
  // The anchor moves with rows inserted above it, as Excel's names do.
  await a.bringToFront();
  await select(a, 'A1');
  await a.getByRole('button', { name: 'Insert options' }).click();
  await item(a, 'Insert Rows Above').click();
  await expect(cell(a, 'B3')).toHaveText('150');
  await fill(a, { B3: '175' });
  await b.bringToFront();
  await expect(table.getByRole('cell', { name: '175', exact: true })).toBeVisible();
});

test('[LINK-SHEET-001, LINK-SHEET-005, LINK-VALUE-001] one cell pastes inline in a document, as the cell shows it', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await fill(page, { B5: '$1,234.50' });
  await expect(cell(page, 'B5')).toHaveText('$1,234.50');
  await copyLinkToRange(page, 'B5');
  await tab(page, 'Document 1').click();
  await docPasteLink(page);
  await expect(docLink(page)).toHaveText('$1,234.50');
  await shot(page, 'doc-inline-cell');
  await tab(page, 'Sheet1').click();
  await fill(page, { B5: '99' });
  await tab(page, 'Document 1').click();
  await expect(docLink(page)).toHaveText('$99.00');
});

test('[LINK-SHEET-001, LINK-UI-002] ordinary Copy of cells pastes as a link in a document', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await fill(page, { A1: 'Item', B1: 'Cost', A2: 'Paper', B2: '12' });
  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+c');
  await tab(page, 'Document 1').click();
  await docPasteLink(page);
  const table = page.getByRole('table', { name: 'Linked table' });
  await expect(table.getByRole('cell', { name: '12', exact: true })).toBeVisible();
  await tab(page, 'Sheet1').click();
  await fill(page, { B2: '14' });
  await tab(page, 'Document 1').click();
  await expect(table.getByRole('cell', { name: '14', exact: true })).toBeVisible();
  // Ordinary paste of the same copy is a copy, with no link.
  await text(page).focus();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByRole('table', { name: 'Linked table' })).toHaveCount(1);
});

test('[LINK-SHEET-001, LINK-SHEET-005, LINK-VALUE-001, LINK-DOC-002] a Sheet Table links with its header row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
  await fill(page, { A1: 'Region', B1: 'Sales', A2: 'East', B2: '120', A3: 'West', B3: '80' });
  await select(page, 'B2');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Insert tools' })
    .getByRole('button', { name: 'Table', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Create Table' })
    .getByRole('button', { name: 'OK' })
    .click();
  await select(page, 'A1', 'B3');
  await copyLinkToRange(page, 'A1');
  await tab(page, 'Document 1').click();
  await docPasteLink(page);
  const table = page.getByRole('table', { name: 'Linked table' });
  await expect(table.getByRole('columnheader', { name: 'Region', exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Sales', exact: true })).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(3);
  await shot(page, 'doc-linked-sheet-table');
});

test('[LINK-SHEET-002, LINK-SHEET-004, LINK-REF-002, LINK-VALUE-002] a document link pastes in a cell; a table spills; dependents follow', async ({
  page,
}) => {
  await openFixture(
    page,
    'Sales ledger',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
        blocks: [
          { kind: 'paragraph', id: 'p0', style: 'Normal', runs: [{ text: '120' }] },
          {
            kind: 'table',
            id: 't1',
            title: 'Sales by region',
            columns: [130, 130],
            rows: [
              ['Region', 'Sales'],
              ['East', '40'],
            ].map((cells, i) => ({
              id: 'r' + i,
              header: i === 0,
              cells: cells.map((v, j) => ({
                id: 'c' + i + j,
                paragraphs: [{ id: 'p' + i + j, style: 'Normal', runs: [{ text: v }] }],
              })),
            })),
          },
          { kind: 'paragraph', id: 'p9', style: 'Normal' },
          {
            kind: 'table',
            id: 't2',
            title: 'Costs',
            columns: [130, 130],
            rows: [
              ['Paper', '12'],
              ['Ink', '30'],
            ].map((cells, i) => ({
              id: 's' + i,
              cells: cells.map((v, j) => ({
                id: 'd' + i + j,
                paragraphs: [{ id: 'q' + i + j, style: 'Normal', runs: [{ text: v }] }],
              })),
            })),
          },
        ],
      },
    }),
  );
  await addGrid(page);
  const sheetTab = await page
    .getByRole('tablist', { name: 'Documents' })
    .getByRole('tab', { selected: true })
    .textContent();
  await tab(page, 'Sales ledger').click();
  await docCopyLink(page);
  await tab(page, sheetTab ?? '').click();
  await select(page, 'B2');
  await sheetPasteLink(page);
  await expect(cell(page, 'B2')).toHaveText('120');
  await expect(input(page)).toHaveValue("='Sales ledger'#_Ref1");
  await fill(page, { C2: '=B2*2' });
  await expect(cell(page, 'C2')).toHaveText('240');
  // Typed by name: the table spills, its header row first.
  await fill(page, { B4: "='Sales ledger'#Sales by region" });
  await expect(cell(page, 'B4')).toHaveText('Region');
  await expect(cell(page, 'C4')).toHaveText('Sales');
  await expect(cell(page, 'B5')).toHaveText('East');
  await expect(cell(page, 'C5')).toHaveText('40');
  await fill(page, { D5: '=C5+1' });
  await expect(cell(page, 'D5')).toHaveText('41');
  // A table without a header row spills only its rows.
  await fill(page, { B8: "='Sales ledger'#Costs" });
  await expect(cell(page, 'B8')).toHaveText('Paper');
  await expect(cell(page, 'C9')).toHaveText('30');
  await expect(cell(page, 'B10')).toHaveText('');
  await select(page, 'B4');
  await expect(input(page)).toHaveValue("='Sales ledger'#Sales by region");
  await shot(page, 'sheet-linked-cells');
  // A sheet's name is refused.
  await fill(page, { F1: `='${sheetTab}'#Totals` });
  await expect(page.getByRole('alert').or(page.getByRole('alertdialog'))).toContainText(
    'is a sheet',
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await tab(page, 'Sales ledger').click();
  await insertBeforeLast(page, '5');
  await text(page).getByRole('paragraph').filter({ hasText: /^40$/ }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('0');
  await tab(page, sheetTab ?? '').click();
  await expect(cell(page, 'B2')).toHaveText('1250');
  await expect(cell(page, 'C2')).toHaveText('2500');
  await expect(cell(page, 'C5')).toHaveText('400');
  await expect(cell(page, 'D5')).toHaveText('401');
});

test('[LINK-SHEET-004] Paste Link between sheets writes formulas, as Excel does', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await fill(page, { A1: '7', A2: '8', B2: '9' });
  await select(page, 'A1');
  await page.keyboard.press('ControlOrMeta+c');
  await addGrid(page);
  await select(page, 'A1');
  await sheetPasteLink(page);
  await expect(cell(page, 'A1')).toHaveText('7');
  await expect(input(page)).toHaveValue('=Sheet1!$A$1');
  await tab(page, 'Sheet1').click();
  await select(page, 'A1', 'B2');
  await page.keyboard.press('ControlOrMeta+c');
  await tab(page, 'Sheet2').click();
  await select(page, 'C1');
  await sheetPasteLink(page);
  await expect(input(page)).toHaveValue('=Sheet1!A1');
  await expect(cell(page, 'D1')).toHaveText('0');
  await select(page, 'D2');
  await expect(input(page)).toHaveValue('=Sheet1!B2');
  await expect(cell(page, 'D2')).toHaveText('9');
});

test('[LINK-SHEET-003, LINK-RESOLVE-004, LINK-UI-004] Update Link, and Edit Links: Update Now, Open Source and Break Link', async ({
  page,
}) => {
  await linkedFromDocument(page, 'Alpha');
  // Update Link is one undoable step: undoing it leaves the pasted link.
  await expect.poll(() => checked(page)).toBeGreaterThan(0);
  const pasted = await checked(page);
  await cell(page, 'A1').click({ button: 'right' });
  await item(page, 'Update Link').click();
  await expect.poll(() => checked(page)).toBeGreaterThan(pasted);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => checked(page)).toBe(pasted);
  await expect(cell(page, 'A1')).toHaveText('Alpha');
  await expect(input(page)).toHaveValue("='Document 1'#_Ref1");
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A1')).toHaveText('');
  await page.keyboard.press('ControlOrMeta+y');
  await expect(cell(page, 'A1')).toHaveText('Alpha');
  // Changed while no sheet that names it is shown, the link is out of date.
  await addGrid(page);
  await tab(page, 'Document 1').click();
  await insertBeforeLast(page, 'Bet');
  await tab(page, 'Sheet2').click();
  let dialog = await openDataEditLinks(page);
  // One line, the readable hidden anchor's name, and chosen when it opens.
  const row = dialog.getByRole('option', { name: /^'Document 1'#_Ref1 Text/ });
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(row).toContainText('Out of date');
  await shot(page, 'sheet-edit-links');
  await dialog.getByRole('button', { name: 'Update Now' }).click();
  await expect(dialog).toContainText('Up to date');
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.keyboard.press('ControlOrMeta+z');
  dialog = await openDataEditLinks(page);
  await expect(dialog).toContainText('Out of date');
  await dialog.getByRole('button', { name: 'Update Now' }).click();
  await expect(dialog).toContainText('Up to date');
  await dialog.getByRole('button', { name: 'Open Source' }).click();
  await expect(tab(page, 'Document 1')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('AlphBeta');
  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'A1')).toHaveText('AlphBeta');
  dialog = await openDataEditLinks(page);
  await dialog.getByRole('button', { name: 'Break Link' }).click();
  await expect(dialog.getByRole('option')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await select(page, 'A1');
  await expect(input(page)).toHaveValue('AlphBeta');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(input(page)).toHaveValue(/^='Document 1'#/);
});

test('[LINK-SHEET-003, LINK-RESOLVE-003] a link updates in Viewing, shown but not saved', async ({
  page: a,
  context,
}) => {
  await linkedFromDocument(a, 'Alpha');
  await a.getByRole('button', { name: 'Editing', exact: true }).click();
  await a.getByRole('menuitemradio', { name: 'Viewing', exact: true }).click();
  const b = await context.newPage();
  await b.goto(a.url());
  await tab(b, 'Document 1').click();
  await insertBeforeLast(b, 'Gamm');
  await expect(b.getByText('Saved to this device', { exact: true }).first()).toBeVisible();
  await a.bringToFront();
  await expect(cell(a, 'A1')).toHaveText('AlphGamma', { timeout: 1000 });
  await shot(a, 'viewing-refresh');
  await b.close();
  // Not saved in Viewing: the cache read again is the one last saved, until resolved.
  const saved = await savedSheets(a);
  expect(saved).toContain('Alpha');
  expect(saved).not.toContain('AlphGamma');
});

test('[LINK-SHEET-002, LINK-ERROR-001, LINK-ERROR-002] reload keeps the cache; a deleted source gives the error state', async ({
  page,
}) => {
  await linkedFromDocument(page, 'Alpha');
  await fill(page, { B1: '=LEN(A1)' });
  // The hidden anchor's name, typed, is the same link (LINK-ANCHOR-001, LINK-REF-002).
  await fill(page, { C1: "='Document 1'#_Ref1" });
  await expect(cell(page, 'C1')).toHaveText('Alpha');
  await page.reload();
  await expect(cell(page, 'A1')).toHaveText('Alpha');
  await expect(cell(page, 'B1')).toHaveText('5');
  await tab(page, 'Document 1').click({ button: 'right' });
  await item(page, 'Delete').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(tab(page, 'Document 1')).toHaveCount(0);
  await tab(page, 'Sheet1').click();
  await page.reload();
  await expect(cell(page, 'A1')).toHaveText('Alpha');
  await expect(cell(page, 'B1')).toHaveText('5');
  await select(page, 'A1');
  const mark = cell(page, 'A1').getByRole('button', { name: 'Error checking' });
  await mark.click();
  await expect(cell(page, 'A1').getByRole('status')).toHaveText(
    'Document 1 is not in this workbook.',
  );
  await shot(page, 'link-error');
});

test('[LINK-SHEET-006] .xlsx keeps the link formula and its cache', async ({ page }, info) => {
  await linkedFromDocument(page, 'Alpha');
  await fill(page, { B1: '=LEN(A1)' });
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'This Sheet', exact: true }).hover();
  const downloading = page.waitForEvent('download');
  await item(page, 'Download as Excel Workbook (.xlsx)').click();
  const saved = info.outputPath('linked.xlsx');
  await (await downloading).saveAs(saved);
  // Opened again in this workbook, the formula names the document again and follows it.
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  const picker = page.waitForEvent('filechooser');
  await item(page, 'Upload From Device…').click();
  await (await picker).setFiles(saved);
  await expect(tab(page, 'Sheet1 (2)')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'A1')).toHaveText('Alpha');
  await expect(cell(page, 'B1')).toHaveText('5');
  await select(page, 'A1');
  await expect(input(page)).toHaveValue(/^='Document 1'#/);
  await tab(page, 'Document 1').click();
  await insertBeforeLast(page, 'Delt');
  await tab(page, 'Sheet1 (2)').click();
  await expect(cell(page, 'A1')).toHaveText('AlphDelta');
  // In another workbook it keeps its cache, with the source missing.
  const other = await page.context().newPage();
  await other.goto('/');
  await other.getByLabel('Import Word document or Excel workbook').setInputFiles(saved);
  await expect(cell(other, 'A1')).toHaveText('Alpha');
  await select(other, 'A1');
  await expect(input(other)).toHaveValue(/^='Document 1'#/);
  await expect(cell(other, 'A1').getByRole('button', { name: 'Error checking' })).toBeVisible();
});

test('[LINK-UI-004, LINK-SHEET-003, LINK-SHEET-005, LINK-ANCHOR-001] Edit Links lists each link on one line, chosen as in a list box', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newSheetWorkbook(page);
  await fill(page, { A1: 'Region', B1: 'Sales', A2: 'East', B2: '120', D1: '$1,234.50' });
  await copyLinkToRange(page, 'D1');
  await tab(page, 'Document 1').click();
  await docPasteLink(page);
  await expect(docLink(page)).toHaveText('$1,234.50');
  await tab(page, 'Sheet1').click();
  await select(page, 'A1', 'B2');
  await copyLinkToRange(page, 'A1');
  await tab(page, 'Document 1').click();
  await text(page).focus();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Enter');
  await docPasteLink(page);
  await expect(page.getByRole('table', { name: 'Linked table' })).toBeVisible();
  // Text from two more documents, one of them deleted after.
  for (const [name, value] of [
    ['Document 2', 'Quarterly notes'],
    ['Document 3', 'Draft figures'],
  ] as const) {
    await newTab(page);
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.type(value);
    await docCopyLink(page);
    await tab(page, 'Document 1').click();
    await text(page).focus();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('Enter');
    await docPasteLink(page);
    await expect(text(page)).toContainText(value);
  }
  await tab(page, 'Document 3').click({ button: 'right' });
  await item(page, 'Delete').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(tab(page, 'Document 3')).toHaveCount(0);
  await tab(page, 'Document 1').click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await item(page, 'Info').click();
  await item(page, 'Edit Links to Files').click();
  const dialog = page.getByRole('dialog', { name: 'Edit Links to Files' });
  const rows = dialog.getByRole('option');
  await expect(rows).toHaveCount(4);
  const row = (name: RegExp) => dialog.getByRole('option', { name });
  // Source, type, when it was updated and the status, each link on one line.
  await expect(row(/^Sheet1!D1 Value .+ Up to date$/)).toHaveCount(1);
  await expect(row(/^Sheet1!A1:B2 Table .+ Up to date$/)).toHaveCount(1);
  await expect(row(/^'Document 2'#_Ref1 Text .+ Up to date$/)).toHaveCount(1);
  await expect(
    row(/^'Document 3'#_Ref1 Text .+ Document 3 is not in this workbook\.$/),
  ).toHaveCount(1);
  // In the document's order.
  await expect(rows.nth(0)).toContainText('Sheet1!D1');
  await expect(rows.nth(1)).toContainText('Sheet1!A1:B2');
  // The first is chosen when it opens, and the list has the keyboard.
  await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('listbox', { name: 'Links' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Update Now' })).toBeEnabled();
  await shot(page, 'edit-links');
  const chosen = async () =>
    rows.evaluateAll((all) => all.map((r) => r.getAttribute('aria-selected') === 'true'));
  await page.keyboard.press('ArrowDown');
  expect(await chosen()).toEqual([false, true, false, false]);
  await page.keyboard.press('Shift+ArrowDown');
  expect(await chosen()).toEqual([false, true, true, false]);
  await rows.nth(3).click({ modifiers: ['ControlOrMeta'] });
  expect(await chosen()).toEqual([false, true, true, true]);
  await rows.nth(0).click();
  expect(await chosen()).toEqual([true, false, false, false]);
  await rows.nth(2).click({ modifiers: ['Shift'] });
  expect(await chosen()).toEqual([true, true, true, false]);
  await page.keyboard.press('ControlOrMeta+a');
  expect(await chosen()).toEqual([true, true, true, true]);
  await rows.nth(0).click();
  await rows.nth(0).click({ modifiers: ['ControlOrMeta'] });
  expect(await chosen()).toEqual([false, false, false, false]);
  for (const name of ['Update Now', 'Open Source', 'Change Source', 'Break Link'])
    await expect(dialog.getByRole('button', { name, exact: true })).toBeDisabled();
  await page.keyboard.press('Space');
  expect(await chosen()).toEqual([true, false, false, false]);
  await expect(dialog.getByRole('button', { name: 'Open Source' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(dialog).toHaveCount(0);
});

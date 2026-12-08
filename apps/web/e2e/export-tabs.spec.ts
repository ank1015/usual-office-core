import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { newDocument, newTab, text } from '../../../spec/acceptance/doc-fixtures.ts';
import type { StoredDocument } from '../src/storage.ts';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
// One after another: on a Mac every browser shares the system clipboard.
test.describe.configure({ mode: 'default' });

const tabs = (p: Page) => p.getByRole('tablist', { name: 'Documents' });
const tab = (p: Page, name: string) => tabs(p).getByRole('tab', { name, exact: true });
const item = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true });
const cell = (p: Page, address: string) => p.getByRole('gridcell', { name: address, exact: true });
const exportDialog = (p: Page) => p.getByRole('dialog', { name: 'Export' });
const saveAs = (p: Page) => exportDialog(p).getByRole('combobox', { name: 'Save as' });
const box = (p: Page, name: string) => exportDialog(p).getByRole('checkbox', { name, exact: true });

async function fileMenu(p: Page, ...path: string[]) {
  await p.getByRole('button', { name: 'File', exact: true }).click();
  for (const name of path) await item(p, name).click();
}

async function fill(p: Page, entries: Record<string, string>) {
  for (const [address, value] of Object.entries(entries)) {
    await cell(p, address).click();
    await p.keyboard.type(value);
    await p.keyboard.press('Enter');
  }
}

async function newSheet(p: Page, name: string) {
  await fileMenu(p, 'New', 'New Sheet');
  await expect(tab(p, name)).toHaveAttribute('aria-selected', 'true');
  await expect(p.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
}

async function records(p: Page) {
  return p.evaluate(
    () =>
      new Promise<StoredDocument[]>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.onsuccess = () => {
          const req = open.result.transaction('documents').objectStore('documents').getAll();
          req.onsuccess = () => {
            // The tabs' and grids' records: not the workbooks' books and logs (CHANGE-LOG-008).
            resolve((req.result as StoredDocument[]).filter((r) => typeof r.book === 'string'));
            open.result.close();
          };
          req.addEventListener('error', () => reject(req.error));
        };
        open.addEventListener('error', () => reject(open.error));
      }),
  );
}

async function formats(p: Page) {
  await saveAs(p).click();
  const options = await p.getByRole('option').allTextContents();
  await p.keyboard.press('Escape');
  return options;
}

test('[DOCS-BOOK-007] File › New adds a document or a sheet to this workbook', async ({ page }) => {
  await newDocument(page);
  const book = page.url().split('/').slice(0, -1).join('/');
  await fileMenu(page, 'New', 'New Document');
  await expect(tab(page, 'Document 2')).toHaveAttribute('aria-selected', 'true');
  await newSheet(page, 'Sheet1');
  expect(page.url().split('/').slice(0, -1).join('/')).toBe(book);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Document 2', 'Sheet1']);
  // Export is the tab's formats, then Choose Tabs….
  await fileMenu(page, 'Export');
  await expect(page.getByRole('menu', { name: 'Export' }).getByRole('menuitem')).toHaveText([
    'This Sheet',
    'Choose Tabs…',
  ]);
  await item(page, 'This Sheet').click();
  await expect(page.getByRole('menu', { name: 'This Sheet' }).getByRole('menuitem')).toHaveText([
    'Download as Excel Workbook (.xlsx)',
    'Download as CSV UTF-8 (.csv)',
    'Download as PDF (.pdf)',
    'Download as Usual Office Workbook (.uoffice)',
  ]);
});

test('[DOCS-BOOK-009] the formats offered hold every ticked tab; documents as one Markdown file', async ({
  page,
}) => {
  await newDocument(page);
  await text(page).pressSequentially('Alpha');
  await newTab(page);
  await text(page).pressSequentially('Beta');
  await newSheet(page, 'Sheet1');
  await tab(page, 'Document 2').click();
  await expect(text(page)).toContainText('Beta');
  await fileMenu(page, 'Export', 'Choose Tabs…');
  await expect(box(page, 'Document 2')).toBeChecked();
  await expect(box(page, 'Document 1')).not.toBeChecked();
  await expect(box(page, 'Sheet1')).not.toBeChecked();
  await expect(saveAs(page)).toHaveText('Word Document (.docx)');
  expect(await formats(page)).toEqual([
    'Word Document (.docx)',
    'PDF (.pdf)',
    'Markdown (.md)',
    'Plain Text (.txt)',
    'Usual Office Workbook (.uoffice)',
  ]);
  await box(page, 'Sheet1').check();
  expect(await formats(page)).toEqual(['PDF (.pdf)', 'Usual Office Workbook (.uoffice)']);
  await box(page, 'Sheet1').uncheck();
  await box(page, 'Document 1').check();
  expect(await formats(page)).toEqual([
    'PDF (.pdf)',
    'Markdown (.md)',
    'Plain Text (.txt)',
    'Usual Office Workbook (.uoffice)',
  ]);
  await saveAs(page).click();
  await page.getByRole('option', { name: 'Markdown (.md)' }).click();
  const downloading = page.waitForEvent('download');
  await exportDialog(page).getByRole('button', { name: 'Export', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Untitled workbook.md');
  expect(readFileSync(await download.path(), 'utf8')).toBe(
    '# Document 1\n\nAlpha\n\n# Document 2\n\nBeta\n',
  );
  // Nothing ticked: no format, and Export is unavailable.
  await fileMenu(page, 'Export', 'Choose Tabs…');
  await box(page, 'Document 2').uncheck();
  await expect(
    exportDialog(page).getByRole('button', { name: 'Export', exact: true }),
  ).toBeDisabled();
});

test('[DOCS-BOOK-009] Excel of the ticked sheets saves formulas reading sheets left out as values', async ({
  page,
}) => {
  await newDocument(page);
  await newSheet(page, 'Sheet1');
  await fill(page, { A1: '5' });
  await newSheet(page, 'Sheet2');
  await fill(page, { A1: '=Sheet1!A1*2', A2: '=A1+1' });
  await expect(cell(page, 'A2')).toHaveText('11');
  await fileMenu(page, 'Export', 'Choose Tabs…');
  await expect(box(page, 'Sheet2')).toBeChecked();
  await expect(saveAs(page)).toHaveText('Excel Workbook (.xlsx)');
  expect(await formats(page)).toEqual([
    'Excel Workbook (.xlsx)',
    'PDF (.pdf)',
    'CSV UTF-8 (.csv)',
    'Usual Office Workbook (.uoffice)',
  ]);
  await expect(exportDialog(page)).toContainText(
    '1 cell uses sheets left out and is saved as its value.',
  );
  await box(page, 'Sheet1').check();
  await expect(exportDialog(page)).not.toContainText('saved as');
  await box(page, 'Sheet1').uncheck();
  const downloading = page.waitForEvent('download');
  await exportDialog(page).getByRole('button', { name: 'Export', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Sheet2.xlsx');
  // Opened again, the sheet left out is gone, A1 is its value and A2 keeps its formula.
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Sheet2.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: readFileSync(await download.path()),
  });
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet2']);
  await cell(page, 'A1').click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('10');
  await cell(page, 'A2').click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('=A1+1');
});

test('[DOCS-BOOK-009] one PDF of a document and a sheet: each laid out, one print', async ({
  page,
}) => {
  await newDocument(page);
  await text(page).pressSequentially('Alpha report');
  await newSheet(page, 'Sheet1');
  await fill(page, { A1: 'Region', B1: 'Sales' });
  const sheetUrl = page.url();
  await fileMenu(page, 'Export', 'Choose Tabs…');
  await box(page, 'Document 1').check();
  await expect(saveAs(page)).toHaveText('PDF (.pdf)');
  await exportDialog(page).getByRole('button', { name: 'Export', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview).toBeVisible();
  // The sheet that was showing comes back under the preview.
  expect(page.url()).toBe(sheetUrl);
  const pages = preview.getByRole('region', { name: 'Preview pages' });
  await expect(pages.locator('.doc-print-page')).toHaveCount(1);
  await expect(pages.locator('.doc-print-page')).toContainText('Alpha report');
  await expect(pages.locator('.print-page')).toHaveCount(1);
  await expect(pages.locator('.print-page')).toContainText('Region');
  // In print, only the pages show: the document's first, then the sheet's.
  await page.emulateMedia({ media: 'print' });
  const root = page.locator('body > .workbook-print-root');
  await expect(root).toBeVisible();
  await expect(root.locator(':is(.doc-print-page, .print-page)')).toHaveCount(2);
  await expect(root.locator(':is(.doc-print-page, .print-page)').first()).toContainText('Alpha');
  await expect(tabs(page)).toBeHidden();
  await expect(page.locator('body > .doc-print')).toHaveCount(0);
  await page.emulateMedia({ media: 'screen' });
  await preview.getByRole('button', { name: 'Close' }).click();
  await expect(preview).toBeHidden();
  await expect(root).toHaveCount(0);
});

test('[DOCS-BOOK-010] Download a copy writes the workbook file, and it opens as a new workbook', async ({
  page,
}) => {
  await newDocument(page);
  await text(page).pressSequentially('First words');
  await newSheet(page, 'Sheet1');
  await fill(page, { A1: '42' });
  await tab(page, 'Sheet1').click({ button: 'right' });
  await item(page, 'Tab Color').click();
  await page.getByRole('menuitemradio', { name: 'Blue', exact: true }).click();
  await page.getByRole('textbox', { name: 'File name' }).fill('Field book');
  await page.getByRole('textbox', { name: 'File name' }).press('Enter');
  const downloading = page.waitForEvent('download');
  await fileMenu(page, 'Create a Copy', 'Download a copy');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Field book.uoffice');
  const file = JSON.parse(readFileSync(await download.path(), 'utf8')) as {
    format: string;
    version: number;
    name: string;
    tabs: { kind: string; name: string; color?: string }[];
    sheets: string | null;
  };
  expect(file.format).toBe('usual-office-workbook');
  expect(file.version).toBe(1);
  expect(file.tabs.map((t) => [t.kind, t.name, t.color])).toEqual([
    ['document', 'Document 1', undefined],
    ['sheet', 'Sheet1', '#0070c0'],
  ]);
  const before = new Set((await records(page)).map((r) => r.book));
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Field book.uoffice',
    mimeType: 'application/json',
    buffer: readFileSync(await download.path()),
  });
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Field book');
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Sheet1']);
  await expect(text(page)).toContainText('First words');
  const opened = (await records(page)).filter((r) => !before.has(r.book));
  expect(new Set(opened.map((r) => r.book)).size).toBe(1);
  expect(opened.find((r) => r.name === 'Sheet1')?.color).toBe('#0070c0');
  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'A1')).toHaveText('42');
  // A file that is not a workbook is refused and makes nothing.
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Broken.uoffice',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"other"}'),
  });
  await expect(page.getByRole('alert')).toHaveText("This file isn't a Usual Office workbook.");
});

test('[DOCS-BOOK-010] links between tabs keep working in the opened workbook', async ({ page }) => {
  await newDocument(page);
  await newSheet(page, 'Sheet1');
  await fill(page, { A1: 'Linked words' });
  await cell(page, 'A1').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: 'Copy Link', exact: true })
    .click();
  await page
    .getByRole('menu', { name: 'Copy Link', exact: true })
    .getByRole('menuitem', { name: 'To Range' })
    .click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('?at=');
  await tab(page, 'Document 1').click();
  await text(page).focus();
  await page.keyboard.press('ControlOrMeta+Alt+v');
  const paste = page.getByRole('dialog', { name: 'Paste Special' });
  await paste.getByRole('combobox', { name: 'Paste as' }).click();
  await page.getByRole('option', { name: 'Paste Link', exact: true }).click();
  await paste.getByRole('button', { name: 'Paste', exact: true }).click();
  await expect(text(page)).toContainText('Linked words');
  const downloading = page.waitForEvent('download');
  await fileMenu(page, 'Create a Copy', 'Download a copy');
  const download = await downloading;
  const before = new Set((await records(page)).map((r) => r.book));
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Linked.uoffice',
    mimeType: 'application/json',
    buffer: readFileSync(await download.path()),
  });
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Sheet1']);
  const opened = (await records(page)).filter((r) => !before.has(r.book));
  const book = opened[0]?.book ?? '';
  const doc = opened.find((r) => r.name === 'Document 1');
  const sheet = opened.find((r) => r.name === 'Sheet1');
  // The link names the new workbook, and its source is found there.
  expect(doc?.content).toContain(`"file":"${book}"`);
  expect(doc?.content).not.toMatch(new RegExp([...before].filter(Boolean).join('|')));
  await tab(page, 'Sheet1').click();
  await fill(page, { A1: 'Changed words' });
  await tab(page, 'Document 1').click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await item(page, 'Info').click();
  await item(page, 'Edit Links to Files').click();
  const links = page.getByRole('dialog', { name: 'Edit Links to Files' });
  await links.getByRole('button', { name: 'Update Now' }).click();
  await links.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(text(page)).toContainText('Changed words');
  expect(sheet?.sheet).toBeTruthy();
});

test('[DOCS-BOOK-010] some tabs as a workbook file: chosen in Export, or the tab showing', async ({
  page,
}) => {
  await newDocument(page);
  await text(page).pressSequentially('Kept words');
  await newTab(page);
  await text(page).pressSequentially('Left out');
  await newSheet(page, 'Sheet1');
  await fill(page, { A1: '5' });
  await newSheet(page, 'Sheet2');
  await fill(page, { A1: '=Sheet1!A1*2', A2: '=A1+1' });
  await fileMenu(page, 'Export', 'Choose Tabs…');
  await box(page, 'Document 1').check();
  await saveAs(page).click();
  await page.getByRole('option', { name: 'Usual Office Workbook (.uoffice)' }).click();
  await expect(exportDialog(page)).toContainText(
    '1 cell uses sheets left out and is saved as its value.',
  );
  let downloading = page.waitForEvent('download');
  await exportDialog(page).getByRole('button', { name: 'Export', exact: true }).click();
  const some = await downloading;
  expect(some.suggestedFilename()).toBe('Untitled workbook.uoffice');
  // The tab showing alone, from Export › This Sheet.
  downloading = page.waitForEvent('download');
  await fileMenu(page, 'Export', 'This Sheet', 'Download as Usual Office Workbook (.uoffice)');
  const one = await downloading;
  expect(one.suggestedFilename()).toBe('Sheet2.uoffice');
  const single = JSON.parse(readFileSync(await one.path(), 'utf8')) as {
    name: string;
    tabs: { name: string }[];
  };
  expect(single.name).toBe('Sheet2');
  expect(single.tabs.map((t) => t.name)).toEqual(['Sheet2']);

  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Untitled workbook.uoffice',
    mimeType: 'application/json',
    buffer: readFileSync(await some.path()),
  });
  await expect(tabs(page).getByRole('tab')).toHaveText(['Document 1', 'Sheet2']);
  await expect(text(page)).toContainText('Kept words');
  await tab(page, 'Sheet2').click();
  await cell(page, 'A1').click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('10');
  await cell(page, 'A2').click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue('=A1+1');
});

// The acceptance tests of spec/docs/files.md in the app: a document downloaded as a .docx, and
// a .docx opened as a workbook. The file's own parts are tested on the engine, in
// docs-files.test.ts.

import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

import { chooseImport, newSheet } from './workbooks.ts';

const WORD = readFileSync(new URL('../../crates/core/tests/fixtures/word.docx', import.meta.url));
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const LEFT_OUT = /^Left out: 1 break\. Kept as text: 1 text box, 1 paragraph style\.$/;

const tab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name, exact: true });
const paragraphs = (page: Page) =>
  page.getByRole('textbox', { name: 'Document' }).getByRole('paragraph');

async function openFile(page: Page, ...path: string[]) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  let menu = page.getByRole('menu', { name: 'File', exact: true });
  for (const [i, name] of path.entries()) {
    await menu.getByRole('menuitem', { name, exact: true }).click();
    if (i < path.length - 1) menu = page.getByRole('menu', { name, exact: true });
  }
}

/** The fixture's document, open: its title, first heading and first paragraph. */
async function expectReport(page: Page, name: string) {
  await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
  await expect(paragraphs(page).nth(0)).toHaveText('Project plan');
  await expect(paragraphs(page).nth(1)).toHaveText('Goals');
  await expect(paragraphs(page).nth(2)).toContainText('We ship on time and well.');
}

test('[WORKSPACE-HOME-103] [DOCS-FILE-011] a .docx imported is a workbook of its document, saying what was left out', async ({
  page,
}) => {
  await page.goto('/');
  const chooser = await chooseImport(page);
  await chooser.setFiles({ name: 'Report.docx', mimeType: DOCX, buffer: WORD });
  await expect(page.getByRole('dialog', { name: 'Import' }).getByText(LEFT_OUT)).toBeVisible();
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expectReport(page, 'Report');
});

test('[DOCS-FILE-010] [DOCS-FILE-011] a document downloads as <tab name>.docx, and opens again', async ({
  page,
}) => {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();

  // File › Open › "Open from this device…": the file opens, and says what was left out.
  const choosing = page.waitForEvent('filechooser');
  await openFile(page, 'Open', 'Open from this device…');
  await (await choosing).setFiles({ name: 'Q3: report.docx', mimeType: DOCX, buffer: WORD });
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Q3: report');
  await expectReport(page, 'Q3  report');
  await expect(page.getByRole('alert')).toHaveText(LEFT_OUT);

  // Export has the Word file while a document's tab is open, after the workbook's own.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page
    .getByRole('menu', { name: 'File', exact: true })
    .getByRole('menuitem', { name: 'Export', exact: true })
    .click();
  const exports = page.getByRole('menu', { name: 'Export', exact: true });
  await expect(exports.getByRole('menuitem')).toHaveText([
    'Download as Workbook (.usheet)',
    'Download as Word Document (.docx)',
    'Download as CSV UTF-8 (.csv)',
    'Download as PDF (.pdf)',
  ]);
  const downloading = page.waitForEvent('download');
  await exports.getByRole('menuitem', { name: 'Download as Word Document (.docx)' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Q3  report.docx');
  await expect(page.getByRole('alert')).toHaveText('Downloading Q3  report.docx…');
  const saved = readFileSync(await download.path());
  expect(saved.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004');

  // Opened again, it is the same document, with nothing left out to say.
  const again = page.waitForEvent('filechooser');
  await openFile(page, 'Open', 'Open from this device…');
  await (await again).setFiles({ name: 'Again.docx', mimeType: DOCX, buffer: saved });
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Again');
  await expectReport(page, 'Again');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

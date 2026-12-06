// The acceptance tests of spec/docs/files.md in the app: a document downloaded as a .docx, and
// a .docx opened as a model. The file's own parts are tested on the engine, in
// docs-files.test.ts.

import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

import { newDocument } from './doc-fixtures.ts';

const WORD = readFileSync(new URL('../../crates/core/tests/fixtures/word.docx', import.meta.url));
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const LEFT_OUT = /^Kept as text: 1 link\.$/;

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
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue(name);
  await expect(paragraphs(page).nth(0)).toHaveText('Project plan');
  await expect(paragraphs(page).nth(1)).toHaveText('Goals');
  await expect(paragraphs(page).nth(2)).toContainText('We ship on time and well.');
}

test('[DOCS-FILE-011, DOCS-FILE-029] a Word import opens its document, saying what was left out', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByLabel('Import Word document')
    .setInputFiles('crates/core/tests/fixtures/unresolved-link.docx');
  await expect(page.getByRole('alert')).toHaveText(LEFT_OUT);
  await expect(paragraphs(page).first()).toHaveText('Unresolved link');
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText(LEFT_OUT);
  await page.getByRole('button', { name: 'Dismiss import information' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(paragraphs(page).first()).toHaveText('Unresolved link');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('[DOCS-FILE-010] [DOCS-FILE-011] a document downloads as <file name>.docx, and opens again', async ({
  page,
}) => {
  await page.goto('/');
  await newDocument(page);
  await openFile(page, 'Open', 'View all files');
  await page
    .getByLabel('Import Word document')
    .setInputFiles({ name: 'Q3 report.docx', mimeType: DOCX, buffer: WORD });
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Q3 report');
  await expectReport(page, 'Q3 report');
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Export has the Word file while a document's tab is open, after the model's own.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page
    .getByRole('menu', { name: 'File', exact: true })
    .getByRole('menuitem', { name: 'Export', exact: true })
    .click();
  const exports = page.getByRole('menu', { name: 'Export', exact: true });
  await expect(exports.getByRole('menuitem')).toHaveText(['This Document', 'Choose Tabs…']);
  await exports.getByRole('menuitem', { name: 'This Document', exact: true }).click();
  const formats = page.getByRole('menu', { name: 'This Document', exact: true });
  await expect(formats.getByRole('menuitem')).toHaveText([
    'Download as Word Document (.docx)',
    'Download as PDF (.pdf)',
    'Download as Markdown (.md)',
    'Download as Plain Text (.txt)',
    'Download as Usual Office Workbook (.uoffice)',
  ]);
  const downloading = page.waitForEvent('download');
  await formats.getByRole('menuitem', { name: 'Download as Word Document (.docx)' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Q3 report.docx');
  const saved = readFileSync(await download.path());
  expect(saved.subarray(0, 4).toString('latin1')).toBe('PK\u0003\u0004');

  // Opened again, it is the same document, with nothing left out to say.
  await openFile(page, 'Open', 'View all files');
  await page
    .getByLabel('Import Word document')
    .setInputFiles({ name: 'Again.docx', mimeType: DOCX, buffer: saved });
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Again');
  await expectReport(page, 'Again');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

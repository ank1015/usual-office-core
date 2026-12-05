// The acceptance tests of spec/workspace/files.md.

import { readFileSync } from 'node:fs';

import { type Download, expect, type Page, test } from '@playwright/test';

import { chooseImport, legacyUpload, newSheet } from './workbooks.ts';

test.use({ locale: 'en-US', timezoneId: 'UTC' });

type Given = { name: string; mimeType: string; buffer: Buffer };

function given(name: string, content: string | Buffer): Given {
  return {
    name,
    mimeType: 'application/octet-stream',
    buffer: typeof content === 'string' ? Buffer.from(content) : content,
  };
}

function link(page: Page, name: string) {
  return page.getByRole('link', { name, exact: true });
}

async function bytesOf(download: Download): Promise<Buffer> {
  return readFileSync(await download.path());
}

async function makeSpreadsheet(page: Page, name: string, a1: string) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('textbox', { name: 'File name' }).fill(name);
  await page.getByRole('textbox', { name: 'File name' }).press('Enter');
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  await page.keyboard.type(`${a1}\n`);
  await expect(page.getByRole('status')).toHaveText('All changes saved');
  await page.goto('/');
}

test('[WORKSPACE-FILES-005] [WORKSPACE-FILES-007] [WORKSPACE-HOME-103] a spreadsheet downloads as .usheet, and uploads back', async ({
  page,
}) => {
  await makeSpreadsheet(page, 'Budget', 'hello');
  await page.getByRole('button', { name: 'More actions for Budget', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page
    .getByRole('menu', { name: 'Actions for Budget' })
    .getByRole('menuitem', { name: 'Download' })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Budget.usheet');
  const bytes = await bytesOf(download);
  expect(JSON.parse(bytes.toString('utf8'))).toMatchObject({ format: 'usual-office/workbook' });

  // The same file, uploaded under another name, is a spreadsheet named without .usheet.
  await (await chooseImport(page)).setFiles(given('Imported.usheet', bytes));
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Imported');
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('hello');
});

test('[WORKSPACE-FILES-005] an unreadable .usheet is refused', async ({ page }) => {
  await page.goto('/');
  await (await chooseImport(page)).setFiles(given('broken.usheet', 'this is not a workbook'));
  await expect(page.getByRole('alert')).toHaveText("broken.usheet can't be read.");
  await expect(
    page
      .getByRole('dialog', { name: 'Import' })
      .getByRole('button', { name: 'Import', exact: true }),
  ).toBeDisabled();
});

test("[WORKSPACE-FILES-006] [WORKSPACE-FILES-007] a file that can't be opened yet downloads as it was", async ({
  page,
}) => {
  const bytes = Buffer.from([0, 1, 2, 3, 250, 251, 252, 253]);
  await legacyUpload(page, 'Offer letter.docx', bytes);

  await link(page, 'Offer letter.docx').click();
  await expect(page.getByText("Offer letter.docx can't be opened yet")).toBeVisible();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Offer letter.docx');
  expect((await bytesOf(download)).equals(bytes)).toBe(true);

  await page.getByRole('link', { name: 'Back to files' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search workbooks' })).toBeVisible();
});

test('[WORKSPACE-FILES-008] a legacy upload persists and copies with its bytes', async ({
  page,
}) => {
  const bytes = Buffer.alloc(3000, 7);
  await legacyUpload(page, 'notes.txt', bytes);
  await expect(page.getByRole('row').filter({ has: link(page, 'notes.txt') })).toContainText(
    'Owned',
  );
  await page.getByRole('button', { name: 'More actions for notes.txt', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Actions for notes.txt' })
    .getByRole('menuitem', { name: 'Make a copy' })
    .click();
  await expect(link(page, 'Copy of notes.txt')).toBeVisible();

  await page.reload();
  await page
    .getByRole('button', { name: 'More actions for Copy of notes.txt', exact: true })
    .click();
  const downloading = page.waitForEvent('download');
  await page
    .getByRole('menu', { name: 'Actions for Copy of notes.txt' })
    .getByRole('menuitem', { name: 'Download' })
    .click();
  expect((await bytesOf(await downloading)).equals(bytes)).toBe(true);
});

test('[WORKSPACE-HOME-103] dropping files chooses the first and refuses an unsupported extension', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByText('No workbooks yet')).toBeVisible();
  await page.evaluate(() => {
    const data = new DataTransfer();
    for (const name of ['Sales.xlsx', 'Valid.csv']) data.items.add(new File(['test'], name));
    document.body.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }),
    );
  });
  const dialog = page.getByRole('dialog', { name: 'Import' });
  await expect(dialog.getByRole('alert')).toHaveText(
    "Sales.xlsx can't be imported. Choose a .usheet, .docx or .csv file.",
  );
  await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('No workbooks yet')).toBeVisible();
});

test('[WORKSPACE-HOME-103] CSV fields are typed into cells and existing tabs gain numbered names', async ({
  page,
}) => {
  await page.goto('/');
  const csv = given('Ledger.csv', '2,=A1*3\r\n"a,b","say ""hi"""\r\n"two\nlines",end\r\n');
  const dialog = page.getByRole('dialog', { name: 'Import' });
  const submit = dialog.getByRole('button', { name: 'Import', exact: true });
  await (await chooseImport(page)).setFiles(csv);
  await expect(dialog.getByRole('radio', { name: 'New workbook' })).toBeChecked();
  await submit.click();
  await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue('Ledger');
  for (const [name, value] of [
    ['B1', '6'],
    ['A2', 'a,b'],
    ['B2', 'say "hi"'],
    ['A3', 'two\nlines'],
  ] as const)
    await expect(page.getByRole('gridcell', { name, exact: true })).toHaveText(value);
  for (const suffix of [2, 3]) {
    await page.getByRole('link', { name: 'Back to the workspace' }).click();
    await (await chooseImport(page)).setFiles(csv);
    await dialog.getByRole('radio', { name: 'An existing workbook' }).check();
    await expect(dialog.getByRole('option', { name: 'Ledger' })).toHaveJSProperty('selected', true);
    await submit.click();
    const tabs = page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab');
    await expect(tabs).toHaveCount(suffix);
    await expect(tabs.last()).toHaveText(`Sheet1 (${suffix})`);
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('gridcell', { name: 'B1', exact: true })).toHaveText('6');
    await expect(page.getByRole('status')).toHaveText('All changes saved');
  }
  await page.reload();
  await expect(page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab')).toHaveCount(3);
});

import { test, expect } from '@playwright/test';
import { loadCoreNode } from '../../../packages/core/src/node.ts';
import { Workbook } from '../../../packages/core/src/sheets.ts';

test('SHEETS-XLSX-005 opens, uploads and downloads a multi-sheet Excel workbook', async ({
  page,
}, info) => {
  await loadCoreNode();
  using model = Workbook.create();
  model.apply([
    { type: 'renameSheet', sheet: 'sheet-1', name: 'Prices' },
    { type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '7' },
    {
      type: 'setFormat',
      sheet: 'sheet-1',
      range: { startRow: 0, endRow: 0, startCol: 0, endCol: 0 },
      format: { bold: true },
    },
    { type: 'addSheet', id: 'total', name: 'Total' },
    { type: 'setCell', sheet: 'total', row: 0, col: 0, input: '=Prices!A1*3' },
  ]);
  const file = {
    name: 'Quarter.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(model.toXlsx().bytes),
  };
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles(file);
  const tab = (name: string) =>
    page.getByRole('tablist', { name: 'Documents' }).getByRole('tab', { name, exact: true });
  const cell = page.getByRole('gridcell', { name: 'A1', exact: true });
  await expect(tab('Prices')).toHaveAttribute('aria-selected', 'true');
  await expect(cell).toHaveText('7');
  await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await tab('Total').click();
  await expect(cell).toHaveText('21');
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Upload From Device…' }).click();
  await (await picker).setFiles(file);
  await expect(tab('Prices (2)')).toHaveAttribute('aria-selected', 'true');
  await tab('Total (2)').click();
  await expect(cell).toHaveText('21');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue(/Prices \(2\)/);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).hover();
  const downloading = page.waitForEvent('download');
  await page
    .getByRole('menuitem', { name: 'Download as Excel Workbook (.xlsx)', exact: true })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Quarter.xlsx');
  const saved = info.outputPath('reopened.xlsx');
  await download.saveAs(saved);
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles(saved);
  await tab('Total (2)').click();
  await expect(cell).toHaveText('21');
});

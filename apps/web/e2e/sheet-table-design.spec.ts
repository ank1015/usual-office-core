// SHEETS-RIBBON-008, SHEETS-FORMULA-009
import { expect, type Page, test } from '@playwright/test';
import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { convertToTable } from './ribbon.ts';

const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const tab = (page: Page) => page.getByRole('tab', { name: 'Table Design', exact: true });
const design = (page: Page) => page.getByRole('toolbar', { name: 'Table Design tools' });

async function makeTable(page: Page) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await newSheetWorkbook(page);
  await expect(tab(page)).toHaveCount(0);
  for (const [region, units] of [
    ['Region', 'Units'],
    ['East', '2'],
    ['West', '6'],
  ] as const) {
    await page.keyboard.type(region);
    await page.keyboard.press('Tab');
    await page.keyboard.type(units);
    await page.keyboard.press('Enter');
  }
  await expect(cell(page, 'B3')).toHaveText('6');
  await cell(page, 'B2').click({ position: { x: 3, y: 3 } });
  await convertToTable(page);
  await tab(page).click();
}

test('Table Design follows the selected table and keeps its properties, styles and alt text', async ({
  page,
}) => {
  await makeTable(page);
  const tools = design(page);
  const name = tools.getByRole('textbox', { name: 'Table Name' });
  await name.fill('Sales');
  await name.press('Enter');
  await expect(page.getByRole('button', { name: 'Sales', exact: true })).toBeVisible();
  await tools.getByRole('button', { name: 'Alt Text' }).click();
  let dialog = page.getByRole('dialog', { name: 'Alt Text' });
  await dialog.getByLabel('Title').fill('Quarterly sales');
  await dialog.getByLabel('Description').fill('Units by region');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await tools.getByRole('checkbox', { name: 'First Column' }).check();
  await tools.getByRole('checkbox', { name: 'Banded Rows' }).uncheck();
  await tools.getByRole('checkbox', { name: 'Banded Columns' }).check();
  await tools.getByRole('button', { name: 'Table Styles', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'None', exact: true })).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('table-styles.png'),
  });
  await page.getByRole('menuitem', { name: 'Table Style Dark 11', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(112, 173, 71)');
  await expect(cell(page, 'A2')).toHaveCSS('font-weight', '700');
  await tools.getByRole('checkbox', { name: 'Filter Button' }).uncheck();
  await expect(page.getByRole('button', { name: 'Filter column A', exact: true })).toHaveCount(0);
  await tools.getByRole('button', { name: 'Resize Table' }).click();
  dialog = page.getByRole('dialog', { name: 'Resize Table' });
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('resize-table.png'),
  });
  await dialog.getByRole('textbox').fill('A2:B6');
  await expect(dialog.getByRole('button', { name: 'OK' })).toBeDisabled();
  await dialog.getByRole('textbox').fill('A1:C5');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await cell(page, 'F8').click();
  await expect(tab(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Home', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  await page.reload();
  await cell(page, 'C5').click();
  await tab(page).click();
  await expect(name).toHaveValue('Sales');
  await expect(tools.getByRole('checkbox', { name: 'Banded Columns' })).toBeChecked();
  await tools.getByRole('button', { name: 'Alt Text' }).click();
  await expect(page.getByRole('textbox', { name: 'Description' })).toHaveValue('Units by region');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await tools.getByRole('button', { name: 'Table Styles', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Clear', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await tools.getByRole('button', { name: 'Table Style Medium 3', exact: true }).click();
  await tools.getByRole('button', { name: 'Convert to Range' }).click();
  await page
    .getByRole('dialog', { name: 'Convert to Range' })
    .getByRole('button', { name: 'OK' })
    .click();
  await expect(tab(page)).toHaveCount(0);
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(237, 125, 49)');
});

test('Total Row writes editable column subtotals, follows filters, and restores choices', async ({
  page,
}) => {
  await makeTable(page);
  const total = design(page).getByRole('checkbox', { name: 'Total Row' });
  await total.check();
  await expect(cell(page, 'A4')).toHaveText('Total');
  await expect(cell(page, 'B4')).toContainText('8');
  await cell(page, 'B4').click({ position: { x: 3, y: 3 } });
  await page.getByRole('button', { name: 'Total for Units' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Average', exact: true })).toBeVisible();
  await page.screenshot({ animations: 'disabled', path: test.info().outputPath('total-menu.png') });
  await page.getByRole('menuitemradio', { name: 'Average', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue(
    '=SUBTOTAL(101,B2:B3)',
  );
  await expect(cell(page, 'B4')).toContainText('4');
  await page.getByRole('button', { name: 'Filter column A', exact: true }).click();
  await page.getByRole('checkbox', { name: 'West', exact: true }).uncheck();
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(cell(page, 'B4')).toContainText('2');
  await expect(cell(page, 'A3')).toHaveCount(0);
  await total.uncheck();
  await expect(cell(page, 'B4')).toHaveText('');
  await total.check();
  await expect(cell(page, 'B4')).toContainText('2');
  await cell(page, 'B4').click({ position: { x: 3, y: 3 } });
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue(
    '=SUBTOTAL(101,B2:B3)',
  );
});

test('Remove Duplicates keeps the total at the end of the table and undoes in one step', async ({
  page,
}) => {
  await makeTable(page);
  await cell(page, 'A3').dblclick();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  await input.fill('East');
  await input.press('Enter');
  await cell(page, 'B2').click();
  await tab(page).click();
  await design(page).getByRole('checkbox', { name: 'Total Row' }).check();
  await design(page).getByRole('button', { name: 'Remove Duplicates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Duplicates' });
  await dialog.getByRole('checkbox', { name: 'Units' }).uncheck();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toContainText('1 duplicate values found and removed');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'A3')).toHaveText('Total');
  await expect(cell(page, 'B3')).toContainText('2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A4')).toHaveText('Total');
  await expect(cell(page, 'B4')).toContainText('8');
});

test('the single-line ribbon overflows the table options and keeps them live', async ({ page }) => {
  await makeTable(page);
  const tools = design(page);
  const checks = tools.getByRole('checkbox');
  const tops = await checks.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().top),
  );
  expect(tops).toHaveLength(7);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
  await page.setViewportSize({ width: 850, height: 780 });
  await tools.getByRole('button', { name: 'More options' }).click();
  const menu = page.getByRole('menu', { name: 'More options' });
  await menu.getByRole('checkbox', { name: 'Header Row' }).uncheck();
  await expect(page.getByRole('button', { name: 'Filter column A', exact: true })).toHaveCount(0);
  await menu.getByRole('checkbox', { name: 'Last Column' }).check();
  await expect(cell(page, 'B3')).toHaveCSS('font-weight', '700');
  await menu.getByRole('checkbox', { name: 'Header Row' }).check();
  await expect(page.getByRole('button', { name: 'Filter column A', exact: true })).toBeVisible();
});

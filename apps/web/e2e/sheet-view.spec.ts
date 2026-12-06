import { expect, test, type Page } from '@playwright/test';
import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

const view = (page: Page) => page.getByRole('tabpanel', { name: 'View', exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Documents' }).getByRole('tab', { name, exact: true });

test('View shows and remembers each grid setting independently per sheet', async ({ page }) => {
  await newSheetWorkbook(page);
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  const bar = view(page);
  const headings = bar.getByRole('button', { name: 'Headings' });
  const formulaBar = bar.getByRole('button', { name: 'Formula Bar' });
  await expect(headings).toHaveAttribute('aria-pressed', 'true');
  const width = (await headings.boundingBox())?.width;
  await headings.click();
  expect((await headings.boundingBox())?.width).toEqual(width);
  await formulaBar.click();
  await expect(page.getByRole('columnheader')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Name box' })).toBeHidden();
  await page.keyboard.type('5\n');
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('5');
  await addGrid(page);
  await expect(page.getByRole('columnheader', { name: 'A', exact: true })).toBeVisible();
  await tab(page, 'Sheet1').click();
  await expect(page.getByRole('columnheader')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('5');
  await expect(page.getByRole('columnheader')).toHaveCount(0);
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await expect(headings).toHaveAttribute('aria-pressed', 'false');
  await expect(formulaBar).toHaveAttribute('aria-pressed', 'false');
});

test('View freezes with a thin divider and finds its controls through search', async ({ page }) => {
  await newSheetWorkbook(page);
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await view(page).getByRole('button', { name: 'Freeze Panes' }).click();
  await page.getByRole('menuitemradio', { name: /Top Row/ }).click();
  await expect(page.locator('.grid-divider-row')).toHaveCSS('height', '2px');
  await view(page).getByRole('button', { name: 'Freeze Panes' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Top Row', exact: true })).toBeChecked();
  await page.getByRole('menuitem', { name: 'Unfreeze Panes' }).click();
  await expect(page.locator('.grid-divider-row')).toHaveCount(0);
  const search = page.getByRole('combobox', { name: /Search for tools/ });
  await search.fill('headings');
  await expect(page.getByRole('option', { name: /Headings/ })).toBeVisible();
});

test('Zoom to Selection brings both corners of an off-origin range into view', async ({ page }) => {
  await newSheetWorkbook(page);
  const name = page.getByRole('textbox', { name: 'Name box' });
  await name.fill('H10:I11');
  await name.press('Enter');
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await view(page).getByRole('button', { name: 'Zoom to Selection' }).click();
  await expect(page.getByRole('gridcell', { name: 'H10', exact: true })).toBeInViewport();
  await expect(page.getByRole('gridcell', { name: 'I11', exact: true })).toBeInViewport();
  await expect(name).toHaveValue('H10');
  await expect(name).toHaveAttribute('title', 'H10:I11');
});

import { expect, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { selectIn } from './ribbon.ts';

test('applying a validation rule returns typing to the grid', async ({ page }) => {
  await page.goto('/');
  await newSheet(page);
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  await page.getByRole('button', { name: 'Data Validation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Data Validation', exact: true });
  await selectIn(dialog.getByRole('combobox', { name: 'Allow', exact: true }), 'Whole number');
  await dialog.getByRole('textbox', { name: 'Minimum', exact: true }).fill('1');
  await dialog.getByRole('textbox', { name: 'Maximum', exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  const entry = page.getByRole('gridcell', { name: 'A1', exact: true });
  await expect(entry).toHaveText('5');
  await entry.click();
  await page.keyboard.type('15');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(entry).toHaveText('5');
});

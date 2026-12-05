import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';

test('[DOCS-INSERT-009] insert, preview and edit an equation', async ({ page }) => {
  await newDocument(page);
  await page.getByRole('tab', { name: 'Insert' }).click();
  await page.getByRole('button', { name: 'Equation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Equation' });
  await dialog.getByRole('textbox').fill('x=(-b±√(b^2-4ac))/2a');
  await expect(dialog.locator('math mfrac msqrt msup')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const equation = page.locator('[data-doc-object="equation"]');
  await equation.dblclick();
  await dialog.getByRole('textbox').fill('a^2+b^2=c^2');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(equation.locator('msup')).toHaveCount(3);
});

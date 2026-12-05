import { expect, test } from '@playwright/test';
import { newDocument } from '../../../spec/acceptance/doc-fixtures.ts';
test('[DOCS-TAB-007] Home keeps common paragraph and font commands in the row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 950, height: 806 });
  await newDocument(page);
  const toolbar = page.getByRole('toolbar', { name: 'Document formatting' });
  for (const name of ['Format Painter', 'Change Case', 'Paragraph Shading', 'Border Options']) {
    await expect(toolbar.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.setViewportSize({ width: 760, height: 806 });
  await toolbar.getByRole('button', { name: 'More options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Border Options', exact: true })).toBeVisible();
});

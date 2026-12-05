import { expect, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

test('[DOCS-INSERT-010] a linked range updates from another tab and converts to an editable table', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await newSheet(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Document' }).click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Sheet Table', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert Sheet Table' });
  await expect(dialog.getByRole('checkbox', { name: "Use the sheet's formatting" })).toBeChecked();
  await dialog.getByRole('textbox', { name: 'Range' }).fill('Sheet1!B2:C3');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const live = page.getByRole('table', { name: 'Sheet Table Sheet1!B2:C3' });
  await expect(live.getByRole('cell')).toHaveCount(4);
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  const peer = await context.newPage();
  await peer.goto(page.url());
  await peer.getByRole('tab', { name: 'Sheet1', exact: true }).click();
  await peer.getByRole('gridcell', { name: 'B2', exact: true }).click();
  const input = peer.getByRole('textbox', { name: 'Cell input' });
  await input.fill('=6*7');
  await input.press('Enter');
  await expect(live.getByRole('cell').first()).toHaveText('42');
  await live.getByRole('cell').first().click();
  await page.keyboard.type('x');
  await expect(live.getByRole('cell').first()).toHaveText('42');
  await page.getByRole('button', { name: 'Edit in Sheet' }).click();
  await expect(page.getByRole('tab', { name: 'Sheet1', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('gridcell', { name: 'B2', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('gridcell', { name: 'C3', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('tab', { name: 'Document1', exact: true }).click();
  await expect(live).toBeFocused();
  await page.getByRole('tab', { name: 'Table Design' }).click();
  await page.getByRole('button', { name: 'Convert to Table' }).click();
  await expect(live).toHaveCount(0);
  await expect(page.getByRole('cell').first()).toHaveText('42');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(live.getByRole('cell').first()).toHaveText('42');
});

test('[DOCS-INSERT-010] an unformatted range takes a table style and prints all its rows across pages', async ({
  page,
}) => {
  await page.goto('/');
  await newSheet(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Document' }).click();
  await page.getByRole('tab', { name: 'Layout', exact: true }).click();
  await page.getByRole('button', { name: 'Columns', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Two', exact: true }).click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Sheet Table', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert Sheet Table' });
  await dialog
    .getByRole('combobox', { name: 'Sheet', exact: true })
    .selectOption({ label: 'Sheet1' });
  await dialog.getByRole('textbox', { name: 'Range', exact: true }).fill('Sheet1!A1:D210');
  await dialog.getByRole('checkbox').uncheck();
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const tables = page.getByRole('table', { name: 'Sheet Table Sheet1!A1:D210' });
  await expect(tables.getByRole('row')).toHaveCount(210);
  await expect(tables.nth(1)).toBeVisible();
  await tables.first().getByRole('cell').first().click();
  await page.getByRole('radio', { name: 'Grid Table 4 - Accent 1' }).click();
  await expect(tables.first().getByRole('cell').first()).toHaveCSS(
    'background-color',
    'rgb(68, 114, 196)',
  );
  await page.emulateMedia({ media: 'print' });
  const printed = page.getByRole('region', { name: 'Printable document' });
  await expect(printed.getByRole('row')).toHaveCount(210);
  const pages = printed.getByRole('group', { name: /^Page / });
  await expect(pages.first().getByRole('table')).toHaveCount(2);
  await expect(pages.nth(1).getByRole('table').first()).toBeVisible();
});

import { expect, type Page, test } from '@playwright/test';

import { newTab } from '../../../spec/acceptance/doc-fixtures.ts';
import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

test.use({ viewport: { width: 1512, height: 806 } });

const cell = (page: Page, name: string) => page.getByRole('gridcell', { name, exact: true });
const pane = (page: Page) => page.getByRole('complementary', { name: 'Spelling', exact: true });

async function select(page: Page, address: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
}

async function write(page: Page, address: string, input: string) {
  await select(page, address);
  await page.keyboard.type(input + '\n');
}

test('[SHEETS-REVIEW-010] F7 starts at the active cell and checks occurrences in order', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await write(page, 'A1', 'wrold wrold');
  await write(page, 'A2', 'recieve recieve');
  await write(page, 'A3', '="recieve"');
  await select(page, 'A2');

  await page.keyboard.press('F7');
  const spelling = pane(page);
  const context = spelling.getByRole('group', { name: 'Not in Dictionary' });
  const suggestions = spelling.getByRole('combobox', { name: 'Suggestions' });
  const button = (name: string) => spelling.getByRole('button', { name, exact: true });
  await expect(context).toHaveText('recieve recieve');
  await expect(context.locator('mark')).toHaveText('recieve');
  await suggestions.click();
  await page.getByRole('option', { name: 'receive', exact: true }).click();
  await button('Ignore').click();
  await expect(context).toHaveText('recieve recieve');
  await suggestions.click();
  await page.getByRole('option', { name: 'receive', exact: true }).click();
  await button('Change').click();
  await expect(cell(page, 'A2')).toHaveText('recieve receive');

  await expect(context).toHaveText('wrold wrold');
  await button('Ignore All').click();
  await expect(spelling.getByRole('status')).toContainText('All spellings are perfect.');
  await expect(spelling.getByRole('status')).toContainText(
    'Spell Check complete. You are good to go!',
  );
  await expect(cell(page, 'A1')).toHaveText('wrold wrold');
  await expect(cell(page, 'A3')).toHaveText('recieve');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'A2')).toHaveText('recieve recieve');
});

test('[SHEETS-REVIEW-010] Review checks only the selection and changes all in one edit', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await write(page, 'A1', 'recieve');
  await write(page, 'B1', 'Recieve');
  await write(page, 'B2', "'recieve, recieve");
  await write(page, 'B3', '="recieve"');
  await select(page, 'B1:B3');

  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Review tools' })
    .getByRole('button', { name: 'Spelling', exact: true })
    .click();
  const spelling = pane(page);
  await expect(spelling.getByRole('group', { name: 'Not in Dictionary' })).toHaveText('Recieve');
  await spelling.getByRole('combobox', { name: 'Suggestions' }).click();
  await page.getByRole('option', { name: 'Receive', exact: true }).click();
  await spelling.getByRole('button', { name: 'Change All', exact: true }).click();
  await expect(spelling.getByRole('status')).toContainText('Spell Check complete.');
  await expect(cell(page, 'A1')).toHaveText('recieve');
  await expect(cell(page, 'B1')).toHaveText('Receive');
  await expect(cell(page, 'B2')).toHaveText('receive, receive');
  await expect(cell(page, 'B3')).toHaveText('recieve');
  await select(page, 'B2');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue("'receive, receive");

  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'B1')).toHaveText('Recieve');
  await expect(cell(page, 'B2')).toHaveText('recieve, recieve');
});

test('[SHEETS-REVIEW-010] Add to Dictionary persists and is shared with documents', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await write(page, 'A1', 'usuellexeme usuellexeme');
  await select(page, 'A1');
  await page.keyboard.press('F7');
  const spelling = pane(page);
  await expect(
    spelling.getByRole('group', { name: 'Not in Dictionary' }).locator('mark'),
  ).toHaveText('usuellexeme');
  await spelling.getByRole('button', { name: 'Add to Dictionary', exact: true }).click();
  await expect(spelling.getByRole('status')).toContainText('Spell Check complete.');
  await expect(page.getByRole('status').filter({ hasText: 'Saved to this device' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  await page.keyboard.press('F7');
  await expect(spelling.getByRole('status')).toContainText('All spellings are perfect.');
  await expect(cell(page, 'A1')).toHaveText('usuellexeme usuellexeme');

  await newTab(page);
  await page.keyboard.insertText('usuellexeme');
  await page.keyboard.press('F7');
  await expect(page.getByText('Spelling check complete.', { exact: true })).toBeVisible();
});

test('[SHEETS-REVIEW-010] correcting a misspelled date leaves the cell as text', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await write(page, 'A1', 'Juen 5');
  await select(page, 'A1');
  await page.keyboard.press('F7');

  const spelling = pane(page);
  await spelling.getByRole('combobox', { name: 'Suggestions' }).click();
  await page.getByRole('option', { name: 'June', exact: true }).click();
  await spelling.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('June 5');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toHaveValue("'June 5");
});

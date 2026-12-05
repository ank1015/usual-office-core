import { expect, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

const documentText = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });
const paragraphs = (page: Page) => documentText(page).getByRole('paragraph');
const status = (page: Page) => page.getByRole('group', { name: 'Document status' });
const tab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name, exact: true });
const insert = (page: Page, name: string) =>
  page.getByRole('tabpanel', { name: 'Insert' }).getByRole('button', { name, exact: true });

async function newWorkbook(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

async function addDocument(page: Page) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menu', { name: 'Add' }).getByRole('menuitem', { name: 'Document' }).click();
  await expect(documentText(page)).toBeFocused();
}

async function showInsert(page: Page) {
  await page
    .getByRole('tablist', { name: 'Workbook commands' })
    .getByRole('tab', { name: 'Insert' })
    .click();
}

test('[DOCS-INSERT-001] Page Break splits at the caret, and the shortcut does the same', async ({
  page,
}) => {
  await newWorkbook(page);
  await addDocument(page);
  await page.keyboard.type('leftright');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await showInsert(page);
  await insert(page, 'Page Break').click();
  await expect(status(page)).toContainText('Page 2 of 2');
  await expect(paragraphs(page)).toHaveText(['left', 'right']);
  await expect(paragraphs(page).nth(1)).toBeInViewport();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['leftright']);
  await expect(status(page)).toContainText('Page 1 of 1');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(status(page)).toContainText('Page 2 of 2');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('still on page two');
  await expect(status(page)).toContainText('Page 2 of 2');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.type('page three');
  await expect(status(page)).toContainText('Page 3 of 3');
  await expect(paragraphs(page)).toHaveText(['left', 'right', 'still on page two', 'page three']);
});

test('[DOCS-INSERT-005] insert, follow, edit and remove a link, and link a typed URL', async ({
  page,
  context,
}) => {
  await context.route('https://example.com/**', (route) => route.fulfill({ body: 'Destination' }));
  await newWorkbook(page);
  await addDocument(page);
  await page.keyboard.type('Example');
  await page.keyboard.press('Shift+Home');
  await showInsert(page);
  await insert(page, 'Link').click();
  const dialog = page.getByRole('dialog', { name: 'Insert Link', exact: true });
  await expect(dialog.getByRole('textbox', { name: 'Text to display' })).toHaveValue('Example');
  const address = dialog.getByRole('textbox', { name: 'Address' });
  await address.fill('javascript:alert(1)');
  await expect(dialog.getByRole('button', { name: 'Insert', exact: true })).toBeDisabled();
  await address.fill('https://example.com/');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();

  const link = documentText(page).getByRole('link', { name: 'Example', exact: true });
  await expect(link).toHaveCSS('color', 'rgb(5, 99, 193)');
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
  await expect(documentText(page)).toBeFocused();
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ControlOrMeta+u');
  await expect(link).toHaveCSS('text-decoration-line', 'none');
  await page.keyboard.press('ControlOrMeta+u');
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    link.click({ modifiers: ['ControlOrMeta'] }),
  ]);
  await expect(popup.getByText('Destination')).toBeVisible();
  await popup.close();

  await link.click();
  await page.keyboard.press('ControlOrMeta+k');
  const edit = page.getByRole('dialog', { name: 'Edit Link', exact: true });
  await expect(edit.getByRole('textbox', { name: 'Address' })).toHaveValue('https://example.com/');
  expect(context.pages()).toHaveLength(1);
  await edit.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(edit).toBeHidden();
  await page.keyboard.press('ControlOrMeta+k');
  await edit.getByRole('textbox', { name: 'Address' }).fill('mailto:writer@example.com');
  await edit.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(link).toHaveAttribute('href', 'mailto:writer@example.com');
  await link.click();
  await page.keyboard.press('ControlOrMeta+k');
  await edit.getByRole('button', { name: 'Remove Link' }).click();
  await expect(link).toHaveCount(0);
  await expect(paragraphs(page)).toHaveText(['Example']);

  await page.keyboard.press('End');
  await page.keyboard.type(' https://example.com/path next');
  await expect(documentText(page).getByRole('link')).toHaveText('https://example.com/path');
  await expect(paragraphs(page)).toHaveText(['Example https://example.com/path next']);
});

test('[DOCS-INSERT-008] choose a symbol and search the grouped emoji picker', async ({ page }) => {
  await newWorkbook(page);
  await addDocument(page);
  await page.keyboard.type('A');
  await showInsert(page);
  await insert(page, 'Symbol').click();
  const symbols = page.getByRole('menu', { name: 'Symbol', exact: true });
  await expect(symbols.getByRole('menuitem')).toHaveCount(22);
  await symbols.getByRole('menuitem', { name: '©', exact: true }).click();
  await expect(documentText(page)).toBeFocused();
  await insert(page, 'Emoji').click();
  const emoji = page.getByRole('menu', { name: 'Emoji', exact: true });
  await expect(emoji.getByRole('group', { name: 'Animals & Nature' })).toBeVisible();
  const search = emoji.getByRole('searchbox', { name: 'Search emoji' });
  await expect(search).toBeFocused();
  await search.fill('cat');
  await emoji.getByRole('menuitem', { name: 'Cat face', exact: true }).click();
  await expect(paragraphs(page)).toHaveText(['A©🐱']);
});

test('[DOCS-INSERT-009] a cell field shows its formatted value live and deletes in one step', async ({
  page,
  context,
}) => {
  await newWorkbook(page);
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  await input.fill('=1/4');
  await input.press('Enter');
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  const format = page.getByRole('combobox', { name: 'Number Format', exact: true });
  await format.fill('Percentage');
  await format.press('Enter');
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('25.00%');
  await addDocument(page);
  await page.keyboard.type('Value: ');
  await showInsert(page);
  await insert(page, 'Cell Value').click();
  const dialog = page.getByRole('dialog', { name: 'Insert Cell Value' });
  const cell = dialog.getByRole('textbox', { name: 'Cell', exact: true });
  await cell.fill('Missing!A1');
  await expect(dialog.getByRole('button', { name: 'Insert', exact: true })).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Sheet' }).selectOption({ label: 'Sheet1' });
  await expect(cell).toHaveValue('Sheet1!A1');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  const field = documentText(page).getByRole('group', { name: 'Cell value Sheet1!A1' });
  await expect(field).toHaveText('25.00%');
  await expect(field).toHaveCSS('background-color', 'rgb(230, 230, 230)');
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');

  const sheet = await context.newPage();
  await sheet.goto(page.url());
  await tab(sheet, 'Sheet1').click();
  await sheet.getByRole('gridcell', { name: 'A1', exact: true }).click();
  const otherInput = sheet.getByRole('textbox', { name: 'Cell input' });
  await otherInput.fill('=1/2');
  await otherInput.press('Enter');
  await expect(field).toHaveText('50.00%');
  await sheet.close();

  await documentText(page).press('End');
  await page.keyboard.type('!');
  await expect(paragraphs(page)).toHaveText(['Value: 50.00%!']);
  await expect(field).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Backspace');
  await expect(paragraphs(page)).toHaveText(['Value: !']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(field).toHaveText('50.00%');
  await page.keyboard.press('Home');
  for (let i = 0; i < 'Value: '.length; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  await expect(paragraphs(page)).toHaveText(['Value: !']);
});

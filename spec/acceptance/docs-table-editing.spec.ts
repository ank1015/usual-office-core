import { expect, type Locator, type Page, test } from '@playwright/test';
import { chooseImport } from './workbooks.ts';
import { newDocument, paragraphs, tab, text } from './doc-fixtures.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const table = (page: Page) => text(page).getByRole('table');
const cells = (page: Page) => table(page).getByRole('cell');

async function insert(page: Page, size = '2 x 2') {
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(page, 'Table').click();
  await page.getByRole('gridcell', { name: size + ' Table', exact: true }).click();
}
async function setup(page: Page) {
  await newDocument(page);
  await page.keyboard.type('Before');
  await insert(page);
}
async function select(page: Page, name: string) {
  await table(page).hover();
  await button(page, name).click();
}

test('[DOCS-TABLE-101] table splits the paragraph and leaves writable text below', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('abcdef');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await insert(page, '1 x 1');
  await page.keyboard.type('inside');
  await expect(paragraphs(page)).toHaveText(['abc', 'inside', 'def']);
  await page.keyboard.press('Control+End');
  await insert(page, '1 x 1');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('below');
  await expect(paragraphs(page).last()).toHaveText('below');
  await expect(cells(page).last()).toHaveText('');
});

test('[DOCS-TABLE-101] Enter before the first cell makes a body paragraph', async ({ page }) => {
  await newDocument(page);
  await page.keyboard.type('After');
  await page.keyboard.press('Home');
  await insert(page, '1 x 1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Before');
  await expect(paragraphs(page)).toHaveText(['Before', '', 'After']);
});

test('[DOCS-TABLE-102] outer arrows exit from either column and Tab replaces cell text', async ({
  page,
}) => {
  await setup(page);
  await page.keyboard.press('Tab');
  await page.keyboard.type('old');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.type('new');
  await expect(cells(page).nth(1)).toHaveText('new');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.type('!');
  await expect(paragraphs(page).first()).toHaveText('Before!');
  await cells(page).nth(2).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('After');
  await expect(paragraphs(page).last()).toHaveText('After');
});

test('[DOCS-TABLE-103] row, column and whole-table selections target their cells', async ({
  page,
}) => {
  await setup(page);
  await select(page, 'Select row 2');
  await expect(cells(page).nth(2)).toHaveAttribute('data-selected', 'true');
  await expect(cells(page).first()).not.toHaveAttribute('data-selected');
  await select(page, 'Select column 2');
  await expect(cells(page).nth(1)).toHaveAttribute('data-selected', 'true');
  await expect(cells(page).nth(2)).not.toHaveAttribute('data-selected');
  await select(page, 'Select table');
  await page.keyboard.press('Backspace');
  await expect(table(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cells(page)).toHaveCount(4);
  await cells(page)
    .nth(1)
    .click({ position: { x: 1, y: 6 } });
  await page.keyboard.type('x');
  await expect(cells(page).nth(1)).toHaveText('x');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await expect(cells(page)).toHaveText(['', '', '', '']);
  await expect(paragraphs(page).first()).toHaveText('Before');
});

test('[DOCS-TABLE-104] mouse and keyboard menus edit the targeted cell', async ({ page }) => {
  await setup(page);
  await page.keyboard.type('keep');
  await cells(page).last().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Rows', exact: true }).click();
  await expect(cells(page)).toHaveText(['keep', '']);
  await cells(page).first().click();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Delete Table', exact: true }).click();
  await expect(table(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cells(page)).toHaveText(['keep', '']);
});

async function box(target: Locator) {
  const rect = await target.boundingBox();
  if (!rect) throw new Error('Missing table geometry');
  return rect;
}
async function drag(page: Page, handle: Locator, dx: number, dy: number) {
  const rect = await box(handle);
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

test('[DOCS-TABLE-105] resize a row and the complete table, then undo', async ({ page }) => {
  await setup(page);
  const initial = await box(cells(page).first());
  await drag(page, cells(page).first().getByRole('separator', { name: 'Resize row 1' }), 0, 36);
  await expect
    .poll(async () => (await box(cells(page).first())).height)
    .toBeGreaterThan(initial.height + 33);
  const before = await box(table(page));
  await drag(page, table(page).getByRole('separator', { name: 'Resize table' }), -72, 40);
  await expect.poll(async () => (await box(table(page))).width).toBeLessThan(before.width - 68);
  await expect
    .poll(async () => (await box(table(page))).height)
    .toBeGreaterThan(before.height + 36);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await box(table(page))).width).toBe(before.width);
});

test('[DOCS-TABLE-106] copy a row into cells and cut a whole table into body text', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await setup(page);
  await page.keyboard.type('A');
  await page.keyboard.press('Tab');
  await page.keyboard.type('B');
  await select(page, 'Select row 1');
  await page.keyboard.press('ControlOrMeta+c');
  await cells(page).nth(2).click();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cells(page)).toHaveText(['A', 'B', 'A', 'B']);
  await select(page, 'Select table');
  await page.keyboard.press('ControlOrMeta+x');
  await expect(table(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cells(page)).toHaveText(['A', 'B', 'A', 'B']);
});

test('[DOCS-TABLE-107] insert, revisit, cut, paste and step past a live table', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newDocument(page);
  await page.keyboard.type('Before');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(page, 'Sheet Table').click();
  const dialog = page.getByRole('dialog', { name: 'Insert Sheet Table' });
  await dialog.getByRole('textbox', { name: 'Range' }).fill('Sheet1!B2:C3');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(table(page)).toBeFocused();
  await button(page, 'Edit in Sheet').click();
  await tab(page, 'Document1').click();
  await expect(table(page)).toHaveAttribute('data-linked-selected', 'true');
  await page.keyboard.press('ControlOrMeta+x');
  await expect(table(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(table(page)).toHaveAccessibleName('Sheet Table Sheet1!B2:C3');
  await table(page).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('After');
  await expect(paragraphs(page).last()).toHaveText('After');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(table(page)).toHaveCount(0);
});

test('[DOCS-TABLE-101] an older file ending in a table accepts a click and text below it', async ({
  page,
}) => {
  const { Workbook, loadCoreNode } = await import('../../packages/core/src/node.ts');
  loadCoreNode();
  using book = Workbook.fromDoc('memo', 'Memo', {
    page: { width: 612, height: 792, margins: { left: 72, right: 72, top: 72, bottom: 72 } },
    blocks: [
      {
        kind: 'table',
        id: 't',
        columns: [100],
        rows: [
          {
            id: 'row',
            cells: [
              { id: 'cell', paragraphs: [{ id: 'p', style: 'Normal', runs: [{ text: 'Cell' }] }] },
            ],
          },
        ],
      },
    ],
  });
  await page.goto('/');
  const chooser = await chooseImport(page);
  await chooser.setFiles({
    name: 'Terminal.usheet',
    mimeType: 'application/json',
    buffer: Buffer.from(book.toJson()),
  });
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(cells(page)).toHaveText('Cell');
  const rect = await box(table(page));
  await page.mouse.click(rect.x + 15, rect.y + rect.height + 65);
  await page.keyboard.type('Below');
  await expect(paragraphs(page)).toHaveText(['Cell', 'Below']);
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
  await page.reload();
  await expect(paragraphs(page)).toHaveText(['Cell', 'Below']);
});

test('[DOCS-TABLE-106] cutting across prose preserves the enclosed table and both text fragments', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await setup(page);
  await page.keyboard.type('grid');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('After');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+x');
  await expect(table(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(paragraphs(page)).toHaveText(['Before', 'grid', '', '', '', 'After']);
  await expect(cells(page)).toHaveText(['grid', '', '', '']);
});

test('[DOCS-TABLE-103] Backspace removes an empty one-cell table selected by its handle', async ({
  page,
}) => {
  await newDocument(page);
  await insert(page, '1 x 1');
  await select(page, 'Select table');
  await page.keyboard.press('Backspace');
  await expect(table(page)).toHaveCount(0);
});

test('[DOCS-TABLE-102] horizontal arrows cross into and out of both ends', async ({ page }) => {
  await setup(page);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('!');
  await expect(paragraphs(page).first()).toHaveText('Before!');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('first');
  await expect(cells(page).first()).toHaveText('first');
  await cells(page).last().click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('After');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('last');
  await expect(cells(page).last()).toHaveText('last');
  await expect(paragraphs(page).last()).toHaveText('After');
});

test('[DOCS-TABLE-107] a linked table participates in document navigation and deletion', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('Before');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(page, 'Sheet Table').click();
  const dialog = page.getByRole('dialog', { name: 'Insert Sheet Table' });
  await dialog.getByRole('textbox', { name: 'Range' }).fill('Sheet1!A1:B2');
  await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(table(page)).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('After');
  await expect(paragraphs(page).last()).toHaveText('After');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await expect(table(page)).toBeFocused();
  await page.keyboard.press('Delete');
  await expect(table(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(table(page)).toHaveCount(1);
  await paragraphs(page).first().click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await expect(table(page)).toHaveCount(0);
  await expect(paragraphs(page)).toHaveText(['']);
});

test('[DOCS-TABLE-103] Select All twice from a leading table includes the following prose', async ({
  page,
}) => {
  await newDocument(page);
  await page.keyboard.type('After');
  await page.keyboard.press('Home');
  await insert(page);
  await page.keyboard.type('cell');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('New document');
  await expect(table(page)).toHaveCount(0);
  await expect(paragraphs(page)).toHaveText(['New document']);
});

import { expect, type Page, test } from '@playwright/test';

import { newDocument, openFixture } from './doc-fixtures.ts';

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const body = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });

async function openPicker(page: Page) {
  await newDocument(page);
  await page.keyboard.type('Before');
  await tab(page, 'Insert').click();
  await button(page, 'Table').click();
}

test('[DOCS-INSERT-002] grid insertion, cell editing and Tab at the last cell', async ({
  page,
}) => {
  await openPicker(page);
  const grid = page.getByRole('grid', { name: 'Insert Table' });
  await expect(grid.getByRole('gridcell')).toHaveCount(80);
  const size = grid.getByRole('gridcell', { name: '2 x 1 Table', exact: true });
  await size.hover();
  await expect(page.getByText('2 x 1 Table', { exact: true })).toBeVisible();
  await size.click();
  const cells = body(page).getByRole('cell');
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Two');
  await expect(cells.first().getByRole('paragraph')).toHaveText(['One', 'Two']);
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(cells.first()).toHaveText('OneTwo');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Next');
  await page.keyboard.press('Tab');
  await expect(cells).toHaveCount(4);
  await page.keyboard.type('Last');
  await expect(cells.nth(2)).toHaveText('Last');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cells.nth(2)).toHaveText('');
});

async function pick(page: Page, cols: number, rows: number) {
  await openPicker(page);
  await page.getByRole('gridcell', { name: `${cols} x ${rows} Table`, exact: true }).click();
}
test('[DOCS-TAB-004] contextual commands follow View only while the caret is in a table', async ({
  page,
}) => {
  await pick(page, 2, 2);
  const tabs = page.getByRole('tablist', { name: 'Document commands' }).getByRole('tab');
  await expect(tabs).toHaveText([
    'Home',
    'Insert',
    'Layout',
    'References',
    'Review',
    'View',
    'Help',
    'Table Design',
    'Table Layout',
  ]);
  await tab(page, 'Table Design').click();
  await page.keyboard.press('Control+Home');
  await expect(tabs).toHaveText([
    'Home',
    'Insert',
    'Layout',
    'References',
    'Review',
    'View',
    'Help',
  ]);
  await expect(tab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
});

test('[DOCS-INSERT-002] arrow keys, rich text clipboard and dragging a column boundary', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await pick(page, 2, 2);
  const cells = body(page).getByRole('cell');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('Bold');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ControlOrMeta+c');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(cells.nth(1)).toHaveText('Bold');
  await expect(cells.nth(1).getByText('Bold')).toHaveCSS('font-weight', '700');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('!');
  await expect(cells.nth(1)).toHaveText('!Bold');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('Down');
  await expect(cells.nth(3)).toHaveText('Down');
  const boundary = cells.first().getByRole('separator', { name: 'Resize column 1' });
  const box = await boundary.boundingBox();
  const before = await cells.first().boundingBox();
  if (!box || !before) throw new Error('missing table geometry');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2);
  await page.mouse.up();
  await expect
    .poll(async () => Math.round(((await cells.first().boundingBox())?.width ?? 0) - before.width))
    .toBe(48);
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(async () => Math.round(((await cells.first().boundingBox())?.width ?? 0) - before.width))
    .toBe(0);
});

test('[DOCS-INSERT-003] rectangular selections, styles, cell settings, merge and split', async ({
  page,
}) => {
  await pick(page, 3, 2);
  const cells = body(page).getByRole('cell');
  await page.keyboard.type('First');
  const a = await cells.first().boundingBox(),
    b = await cells.nth(4).boundingBox();
  if (!a || !b) throw new Error('missing cells');
  await page.mouse.move(a.x + 10, a.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 10, b.y + 8, { steps: 6 });
  await page.mouse.up();
  await expect(cells.nth(4)).toHaveAttribute('data-selected', 'true');
  await expect(cells.nth(2)).not.toHaveAttribute('data-selected');
  await tab(page, 'Table Design').click();
  await page.getByRole('radio', { name: 'Grid Table 4 - Accent 1', exact: true }).click();
  await expect(cells.nth(2)).toHaveCSS('background-color', 'rgb(68, 114, 196)');
  await button(page, 'Shading').click();
  await page.getByRole('menuitemradio', { name: 'Yellow', exact: true }).click();
  await expect(cells.nth(4)).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  await button(page, 'Borders').click();
  await page.getByRole('menuitem', { name: 'Outside Borders' }).click();
  await expect(cells.first()).toHaveCSS('border-top-style', 'solid');
  await expect(cells.first()).toHaveCSS('border-right-style', 'hidden');
  await tab(page, 'Table Layout').click();
  await button(page, 'Cell Alignment').click();
  await page.getByRole('menuitem', { name: 'Align Bottom Left' }).click();
  await expect(cells.nth(4)).toHaveCSS('vertical-align', 'bottom');
  await button(page, 'Merge Cells').click();
  await expect(cells).toHaveCount(3);
  await expect(cells.first()).toHaveAttribute('colspan', '2');
  await expect(cells.first()).toHaveAttribute('rowspan', '2');
  await button(page, 'Split Cells').click();
  await page
    .getByRole('dialog', { name: 'Split Cells' })
    .getByRole('button', { name: 'OK' })
    .click();
  await expect(cells).toHaveCount(6);
  await expect(cells.first()).toHaveText('First');
});

test('[DOCS-INSERT-003] insert and delete rows and columns, delete table and undo', async ({
  page,
}) => {
  await pick(page, 2, 2);
  const table = body(page).getByRole('table');
  await tab(page, 'Table Layout').click();
  for (const side of ['Above', 'Below', 'Left', 'Right']) {
    await button(page, 'Insert').click();
    await page.getByRole('menuitem', { name: 'Insert ' + side, exact: true }).click();
  }
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.getByRole('cell')).toHaveCount(16);
  await button(page, 'Delete').click();
  await page.getByRole('menuitem', { name: 'Delete Cells…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete Cells' });
  await dialog.getByRole('radio', { name: 'Delete Rows' }).check();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(table.getByRole('row')).toHaveCount(3);
  await button(page, 'Delete').click();
  await page.getByRole('menuitem', { name: 'Delete Columns' }).click();
  await expect(table.getByRole('cell')).toHaveCount(9);
  await button(page, 'Delete').click();
  await page.getByRole('menuitem', { name: 'Delete Table' }).click();
  await expect(table).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(table.getByRole('cell')).toHaveCount(9);
});

test('[DOCS-INSERT-003] repeated header rows follow changes on continuation pages', async ({
  page,
}) => {
  await openPicker(page);
  await page.getByRole('menuitem', { name: 'Choose row and column' }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert Table' });
  await dialog.getByRole('spinbutton', { name: 'Number of columns' }).fill('2');
  await dialog.getByRole('spinbutton', { name: 'Number of rows' }).fill('100');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await page.keyboard.type('Heading');
  const tables = body(page).getByRole('table');
  await expect(tables).toHaveCount(3);
  await tab(page, 'Table Layout').click();
  await button(page, 'Repeat Header Rows').click();
  const copies = body(page).getByRole('rowgroup', { name: 'Repeated header rows' });
  await expect(copies).toHaveCount(2);
  await expect(copies).toHaveText(['Heading', 'Heading']);
  await page.keyboard.type('!');
  await expect(copies).toHaveText(['Heading!', 'Heading!']);
  await page.keyboard.press('Control+End');
  await expect(page.getByRole('group', { name: 'Document status' })).toContainText('Page 3 of 3');
  await page.keyboard.type('End');
  await expect(body(page).getByRole('paragraph').last()).toHaveText('End');
  await expect(tables.last().getByRole('cell').last()).toHaveText('');
});

test('[DOCS-INSERT-002] replacing the body selection includes its table, undone in one step', async ({
  page,
}) => {
  await pick(page, 2, 2);
  await page.keyboard.type('Cell contents');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('X');
  await expect(body(page).getByRole('paragraph')).toHaveText(['X']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(body(page).getByRole('cell')).toHaveCount(4);
  await expect(body(page).getByRole('cell').first()).toHaveText('Cell contents');
});

test('[DOCS-INSERT-007] a page-count field in an unchanged table follows a body edit and undo', async ({
  page,
}) => {
  await openFixture(
    page,
    'Table field',
    JSON.stringify({
      version: 1,
      doc: {
        page: { width: 612, height: 792, margins: { top: 72, bottom: 72, left: 72, right: 72 } },
        blocks: [
          {
            kind: 'table',
            id: 'grid',
            columns: [72],
            rows: [
              {
                id: 'row',
                cells: [
                  {
                    id: 'cell',
                    paragraphs: [
                      {
                        id: 'count',
                        style: 'Normal',
                        runs: [{ text: '\uFFFC', object: { kind: 'pages' } }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { kind: 'paragraph', id: 'after', style: 'Normal', runs: [{ text: 'After the table' }] },
        ],
      },
    }),
  );
  const cell = body(page).getByRole('cell');
  await expect(cell).toHaveText('1');
  await body(page).getByText('After the table').click();
  await tab(page, 'Insert').click();
  await button(page, 'Page Break').click();
  await expect(cell).toHaveText('2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell).toHaveText('1');
});

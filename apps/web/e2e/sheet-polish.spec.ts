import { openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
// Polish: behaviour that has to be as Google Sheets has it, across the editor's features.

import { loadCoreNode } from '@usual-office/core/node';

import { expect, type Locator, type Page, test } from '@playwright/test';
import { type Op, Workbook } from '@usual-office/core/sheets';

import { convertToTable, selectIn, toggleFilter } from './ribbon.ts';

// Excel's reference window, where Home shows all its groups (spec/reference/excel).
test.use({ viewport: { width: 1512, height: 806 } });

loadCoreNode();

/** Opens a spreadsheet of these cells (and operations) on its first sheet, through Upload. */
async function open(
  page: Page,
  cells: Record<string, string> = {},
  more: (sheet: string) => Op[] = () => [],
) {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  for (const [address, input] of Object.entries(cells)) {
    const col = address.charCodeAt(0) - 65;
    const row = Number(address.slice(1)) - 1;
    workbook.apply({ type: 'setCell', sheet, row, col, input });
  }
  for (const op of more(sheet)) workbook.apply(op);
  await page.setViewportSize({ width: 1280, height: 820 });
  await openSheetFixture(page, workbook.toJson());
  await expect(grid(page)).toBeVisible();
  return sheet;
}

const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

const grid = (page: Page) => page.getByRole('grid', { name: 'Sheet', exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const input = (page: Page) => page.getByRole('textbox', { name: 'Cell input' });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const handle = (page: Page) => page.getByRole('button', { name: 'Fill handle', exact: true });

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not shown');
  return found;
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

const scrollTop = (page: Page) => grid(page).evaluate((el) => el.scrollTop);
const scrollLeft = (page: Page) => grid(page).evaluate((el) => el.scrollLeft);

/** Presses at the middle of a box and moves out below the grid, holding the button. */
async function dragBelowGrid(page: Page, from: { x: number; y: number }, beyond = 40) {
  const view = await box(grid(page));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, view.y + view.height - 30, { steps: 4 });
  await page.mouse.move(from.x, view.y + view.height + beyond, { steps: 4 });
}

const middle = (b: { x: number; y: number; width: number; height: number }) => ({
  x: b.x + b.width / 2,
  y: b.y + b.height / 2,
});

/** A filter on A1:A6 hiding the rows that show "drop". */
const filtered = (sheet: string): Op[] => [
  { type: 'setFilter', sheet, range: range(0, 0, 5, 0) },
  { type: 'setFilterCriteria', sheet, column: 0, criteria: { hiddenValues: ['drop'] } },
];

async function selectRange(page: Page, text: string) {
  await nameBox(page).fill(text);
  await nameBox(page).press('Enter');
}

/** Drags the fill handle to the middle of a cell, and lets go. */
async function dragHandleTo(page: Page, address: string) {
  const from = middle(await box(handle(page)));
  const to = middle(await box(cell(page, address)));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await saved(page);
}

/** A comment on C2. */
const comment = (sheet: string, id: string, text: string): Op => ({
  type: 'addComment',
  sheet,
  row: 1,
  col: 2,
  id,
  author: 'Ann',
  text,
  at: 0,
});

test.describe('dragging past the grid’s edge scrolls it', () => {
  test('a selection, down and to the right, on to the cells it brings in', async ({ page }) => {
    await open(page);
    await dragBelowGrid(page, middle(await box(cell(page, 'B2'))));
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(400);
    await page.mouse.up();
    const top = await scrollTop(page);
    await expect(nameBox(page)).toHaveAttribute('title', /^B2:B\d+$/);
    const end = Number((await nameBox(page).getAttribute('title'))?.split(':B')[1]);
    expect(end).toBeGreaterThan(30);
    // Let go, it stops.
    await expect.poll(() => scrollTop(page)).toBe(top);

    // Past the right edge it scrolls across.
    await cell(page, `C${end}`).click();
    const view = await box(grid(page));
    const from = middle(await box(cell(page, `C${end}`)));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(view.x + view.width + 60, from.y, { steps: 4 });
    await expect.poll(() => scrollLeft(page)).toBeGreaterThan(400);
    await page.mouse.up();
    await expect(nameBox(page)).toHaveAttribute(
      'title',
      new RegExp(`^C${end}:([H-Z]|A[A-Z])${end}$`),
    );
  });

  test('faster the further out the pointer is', async ({ page }) => {
    await open(page);
    async function scrolledIn(beyond: number) {
      await grid(page).evaluate((el) => el.scrollTo(0, 0));
      await dragBelowGrid(page, middle(await box(cell(page, 'B2'))), beyond);
      await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
      const start = await scrollTop(page);
      const t = Date.now();
      await expect.poll(() => scrollTop(page)).toBeGreaterThan(start + 300);
      const speed = ((await scrollTop(page)) - start) / (Date.now() - t);
      await page.mouse.up();
      return speed;
    }
    const near = await scrolledIn(10);
    const far = await scrolledIn(150);
    expect(far).toBeGreaterThan(near * 2);
  });

  test('the fill handle, filling the cells it brings in', async ({ page }) => {
    await open(page, { A1: 'x' });
    await cell(page, 'A1').click();
    await dragBelowGrid(page, middle(await box(handle(page))));
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(400);
    await page.mouse.up();
    await saved(page);
    await expect(cell(page, 'A40')).toHaveText('x');
  });

  test('a reference being pointed at in a formula', async ({ page }) => {
    await open(page);
    await cell(page, 'A1').click();
    await page.keyboard.type('=SUM(');
    // Beside the function's help, under the cell.
    await dragBelowGrid(page, middle(await box(cell(page, 'H2'))));
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(400);
    await page.mouse.up();
    await expect(input(page)).toHaveValue(/^=SUM\(H2:H\d\d+$/);
  });

  test('a chart being moved, which stays under the pointer', async ({ page }) => {
    await open(page, { A1: 'a', B1: '1', A2: 'b', B2: '2' }, (sheet) => [
      {
        type: 'addChart',
        sheet,
        id: 'c1',
        spec: {
          kind: 'column',
          labels: { sheet, range: range(0, 0, 1, 0) },
          series: [{ range: { sheet, range: range(0, 1, 1, 1) } }],
          header: false,
        },
        anchor: { row: 1, col: 3, dx: 0, dy: 0 },
        width: 300,
        height: 200,
      },
    ]);
    const chart = page.getByRole('figure', { name: 'Chart', exact: true });
    const start = await box(chart);
    await dragBelowGrid(page, { x: start.x + 20, y: start.y + 20 });
    await expect.poll(() => scrollTop(page)).toBeGreaterThan(400);
    await page.mouse.up();
    await saved(page);
    const view = await box(grid(page));
    const moved = await box(chart);
    // Its top-left stays where the pointer held it, at the grid's bottom.
    expect(Math.abs(moved.y + 20 - (view.y + view.height + 40))).toBeLessThan(30);
  });
});

test.describe('the cell editor', () => {
  test('grows to the right over the cells beside it as the text gets longer', async ({ page }) => {
    await open(page, { B1: 'beside', A3: 'under' });
    await cell(page, 'A1').click();
    const text = 'A long piece of text, longer than the cell';
    await page.keyboard.type(text);
    const typed = cell(page, 'A1').getByText(text);
    const shown = await box(typed);
    const a1 = await box(cell(page, 'A1'));
    // The text is in from the cell's left edge by its padding.
    expect(Math.abs(shown.x - a1.x)).toBeLessThan(6);
    expect(shown.width).toBeGreaterThan(a1.width * 2);
    expect(shown.height).toBeLessThan(a1.height + 2);
    await page.keyboard.press('Enter');
    await expect(cell(page, 'A1')).toHaveText(text);
    await expect(cell(page, 'B1')).toHaveText('beside');
  });

  test('wraps at the view’s edge and grows down', async ({ page }) => {
    await open(page);
    await cell(page, 'D1').click();
    const text = 'word '.repeat(80).trim();
    await page.keyboard.type(text);
    const shown = await box(cell(page, 'D1').getByText(text));
    const view = await box(grid(page));
    const d1 = await box(cell(page, 'D1'));
    expect(shown.x + shown.width).toBeLessThanOrEqual(view.x + view.width);
    expect(shown.height).toBeGreaterThan(d1.height * 2);
  });

  test('in a cell set to wrap, wraps at the cell’s width', async ({ page }) => {
    await open(page, {}, (sheet) => [
      { type: 'setFormat', sheet, range: range(0, 0, 0, 0), format: { wrap: 'wrap' } },
    ]);
    await cell(page, 'A1').click();
    const text = 'several words that wrap in the cell';
    await page.keyboard.type(text);
    const shown = await box(cell(page, 'A1').getByText(text));
    const a1 = await box(cell(page, 'A1'));
    expect(shown.width).toBeLessThanOrEqual(a1.width + 1);
    expect(shown.height).toBeGreaterThan(a1.height * 2);
  });
});

test.describe('a merged cell across the frozen rows or columns', () => {
  test('is one cell, drawn once in each pane’s part of it', async ({ page }) => {
    await open(page, { A1: 'down', C2: 'across' }, (sheet) => [
      { type: 'merge', sheet, range: range(0, 0, 2, 0), how: 'all' },
      { type: 'merge', sheet, range: range(1, 2, 1, 4), how: 'all' },
      { type: 'freeze', sheet, rows: 1, columns: 3 },
    ]);
    // One cell each, by its top-left's name.
    await expect(cell(page, 'A1')).toHaveCount(1);
    await expect(cell(page, 'C2')).toHaveCount(1);
    await expect(cell(page, 'A1')).toHaveText('down');
    await expect(cell(page, 'C2')).toHaveText('across');
    // Drawn whole: from the frozen row down over the next two.
    const a1 = await box(cell(page, 'A1'));
    const b3 = await box(cell(page, 'B3'));
    expect(a1.y + a1.height).toBeCloseTo(b3.y + b3.height, 0);
    // Selecting it selects the whole of it: clicked in the frozen row, or in the rows below.
    await cell(page, 'A1').click({ position: { x: 10, y: 10 } });
    await expect(nameBox(page)).toHaveValue('A1');
    await cell(page, 'B3').click();
    await page.mouse.click(a1.x + 10, a1.y + a1.height - 10);
    await expect(nameBox(page)).toHaveValue('A1');
    await page.keyboard.press('ArrowDown');
    await expect(nameBox(page)).toHaveValue('A4');
  });
});

test.describe('find', () => {
  test('selects the whole of a merged cell found, on this sheet and on another', async ({
    page,
  }) => {
    await open(page, { B2: 'needle' }, (sheet) => [
      { type: 'merge', sheet, range: range(1, 1, 2, 2), how: 'all' },
      { type: 'addSheet', id: 's2', name: 'Other' },
      { type: 'setCell', sheet: 's2', row: 4, col: 3, input: 'needle' },
      { type: 'merge', sheet: 's2', range: range(4, 3, 5, 5), how: 'all' },
    ]);
    async function expectWholeMergeSelected(address: string) {
      await expect(cell(page, address)).toHaveAttribute('aria-selected', 'true');
      const merged = await box(cell(page, address));
      const corner = await box(handle(page));
      // The fill handle is on the selection's bottom-right corner: the merged cell's.
      expect(Math.abs(corner.x + corner.width / 2 - (merged.x + merged.width))).toBeLessThan(4);
      expect(Math.abs(corner.y + corner.height / 2 - (merged.y + merged.height))).toBeLessThan(4);
    }
    await cell(page, 'A1').click();
    await page.keyboard.press('ControlOrMeta+f');
    await page.keyboard.type('needle');
    await page.keyboard.press('Enter');
    await expectWholeMergeSelected('B2');
    await page.keyboard.press('Escape');

    await cell(page, 'A1').click();
    await page.keyboard.press('ControlOrMeta+Shift+h');
    const dialog = page.getByRole('dialog', { name: 'Find and Replace' });
    await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('needle');
    await dialog.getByText('Search options', { exact: true }).click();
    await selectIn(dialog.getByRole('combobox', { name: 'Within' }), 'Workbook');
    await dialog.getByRole('button', { name: 'Find next', exact: true }).click();
    await expect(nameBox(page)).toHaveValue('B2');
    await dialog.getByRole('button', { name: 'Find next', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Other', selected: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expectWholeMergeSelected('D5');
  });
});

test.describe('copy and cut, with rows a filter hides', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  const cells = { A1: 'head', A2: 'one', A3: 'drop', A4: 'two', A5: '=A2&"!"', A6: 'drop' };

  test('copy only the rows shown; formulas move by where each row was', async ({ page }) => {
    await open(page, cells, filtered);
    await selectRange(page, 'A1:A6');
    await page.keyboard.press('ControlOrMeta+c');
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toBe('head\none\ntwo\none!');
    // Below the filter, where no row is hidden.
    await cell(page, 'C8').click();
    await page.keyboard.press('ControlOrMeta+v');
    await saved(page);
    for (const [address, shown] of Object.entries({
      C8: 'head',
      C9: 'one',
      C10: 'two',
      C11: 'head!',
      C12: '',
    })) {
      await expect(cell(page, address)).toHaveText(shown);
    }
  });

  test('cut moves only the rows shown, leaving the hidden ones', async ({ page }) => {
    await open(page, cells, filtered);
    await selectRange(page, 'A1:A6');
    await page.keyboard.press('ControlOrMeta+x');
    // Below the filter, where no row is hidden.
    await cell(page, 'C8').click();
    await page.keyboard.press('ControlOrMeta+v');
    await saved(page);
    await expect(cell(page, 'C10')).toHaveText('two');
    await expect(cell(page, 'A1')).toHaveText('');
    await expect(cell(page, 'A4')).toHaveText('');
    // Wide enough for Home's Sort & Filter.
    await page.setViewportSize({ width: 1512, height: 820 });
    await toggleFilter(page);
    await expect(cell(page, 'A3')).toHaveText('drop');
    await expect(cell(page, 'A6')).toHaveText('drop');
  });
});

test.describe('print', () => {
  test('leaves out rows and columns hidden by hand or by a filter', async ({ page }) => {
    await open(
      page,
      { A1: 'head', A2: 'kept', A3: 'drop', A4: 'byhand', B1: 'gone', C1: 'col' },
      (sheet) => [
        ...([
          { type: 'setFilter', sheet, range: range(0, 0, 3, 0) },
          { type: 'setFilterCriteria', sheet, column: 0, criteria: { hiddenValues: ['drop'] } },
        ] satisfies Op[]),
        { type: 'hideRows', sheet, start: 3, end: 3 },
        { type: 'hideColumns', sheet, start: 1, end: 1 },
      ],
    );
    await page.keyboard.press('ControlOrMeta+p');
    const printed = page.getByRole('dialog', { name: 'Print' }).getByLabel('Page 1 of 1');
    await expect(printed).toContainText('kept');
    await expect(printed).toContainText('col');
    await expect(printed).not.toContainText('drop');
    await expect(printed).not.toContainText('byhand');
    await expect(printed).not.toContainText('gone');
  });
});

test.describe('the fill handle, with links and merged cells', () => {
  test('copies the cells’ links', async ({ page }) => {
    await open(page, { A1: 'Docs' }, (sheet) => [
      { type: 'setLink', sheet, row: 0, col: 0, url: 'https://example.com/' },
    ]);
    await cell(page, 'A1').click();
    await dragHandleTo(page, 'A3');
    await expect(cell(page, 'A3')).toHaveText('Docs');
    await cell(page, 'A3').click();
    await expect(
      page.getByRole('group', { name: 'Link' }).getByRole('link', { name: 'example.com' }),
    ).toBeVisible();
  });

  test('is on a merged cell’s corner, and fills merged cells down', async ({ page }) => {
    await open(page, { A1: 'm' }, (sheet) => [
      { type: 'merge', sheet, range: range(0, 0, 0, 1), how: 'all' },
    ]);
    await cell(page, 'A1').click();
    const merged = await box(cell(page, 'A1'));
    const corner = middle(await box(handle(page)));
    expect(Math.abs(corner.x - (merged.x + merged.width))).toBeLessThan(4);
    await dragHandleTo(page, 'A3');
    for (const address of ['A2', 'A3']) {
      await expect(cell(page, address)).toHaveText('m');
      await expect(cell(page, address)).toHaveAttribute('aria-colspan', '2');
    }
    await expect(nameBox(page)).toHaveAttribute('title', 'A1:B3');
  });
});

test.describe('tables', () => {
  test('Convert to table does nothing inside a table; legacy dropdowns still open on Enter and double-click', async ({
    page,
  }) => {
    const id = 'tasks';
    await open(
      page,
      {
        B2: 'Task',
        C2: 'Status',
        B3: 'Plan',
        C3: 'Open',
        B4: 'Build',
        C4: 'Done',
        B5: 'Ship',
        C5: 'Open',
      },
      (sheet) => [
        { type: 'addTable', sheet, id, name: 'Table1', range: range(1, 1, 4, 2), hasHeader: true },
        {
          type: 'setTableColumn',
          table: id,
          column: 1,
          columnType: { type: 'dropdown', options: [{ value: 'Open' }, { value: 'Done' }] },
        },
      ],
    );
    await cell(page, 'B3').click();
    await convertToTable(page);
    await page.getByRole('tab', { name: 'Table Design', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Table Name' })).toHaveValue('Table1');

    await cell(page, 'C4').click({ position: { x: 3, y: 3 } });
    await page.keyboard.press('Enter');
    const c4 = page.getByRole('menu', { name: 'C4 options' });
    await expect(c4).toBeVisible();
    await c4.getByRole('menuitemradio', { name: 'Open' }).click();
    await expect(cell(page, 'C4')).toHaveText('Open');

    await cell(page, 'C5').dblclick({ position: { x: 3, y: 3 } });
    await expect(page.getByRole('menu', { name: 'C5 options' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: 'C5 options' })).toHaveCount(0);
    // A cell of another kind is edited, as before.
    await cell(page, 'B5').dblclick();
    await expect(cell(page, 'B5')).toHaveClass(/editing/);
  });
});

test.describe('comments', () => {
  test('a cell hovered, then another sheet shown, shows no card for that sheet’s cell', async ({
    page,
  }) => {
    await open(page, { C2: 'first' }, (sheet) => [
      comment(sheet, 't1', 'On the first sheet'),
      { type: 'addSheet', id: 's2', name: 'Second' },
      { type: 'setCell', sheet: 's2', row: 1, col: 2, input: 'second' },
      comment('s2', 't2', 'On the second sheet'),
    ]);
    const card = page.getByRole('dialog', { name: 'Comment', exact: true });
    await cell(page, 'A1').click();
    await cell(page, 'C2').hover();
    await expect(card).toContainText('On the first sheet');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.getByRole('tab', { name: 'Second', selected: true })).toBeVisible();
    await expect(cell(page, 'C2')).toHaveText('second');
    await expect(card).toHaveCount(0);
    // Hovered on this sheet, its own card shows.
    await cell(page, 'C3').hover();
    await cell(page, 'C2').hover();
    await expect(card).toContainText('On the second sheet');
  });
});

test.describe('the selection summary', () => {
  test('shows its values in the first number’s format; the counts plain', async ({ page }) => {
    await open(page, { A1: 'rent', A2: '1200', A3: '3298.4', A4: '5', B4: '2' }, (sheet) => [
      {
        type: 'setFormat',
        sheet,
        range: range(1, 0, 2, 0),
        format: { numberFormat: { kind: 'currency' } },
      },
      {
        type: 'setFormat',
        sheet,
        range: range(3, 0, 3, 0),
        format: { numberFormat: { kind: 'percent' } },
      },
    ]);
    await selectRange(page, 'A1:A4');
    const summary = page
      .getByRole('group', { name: 'Workbook status' })
      .getByRole('button', { name: /^Average/ });
    await expect(summary).toHaveText('Average: $1,501.13Count: 4Sum: $4,503.40');
    await summary.click();
    const menu = page.getByRole('menu', { name: 'Customize Status Bar' });
    await expect(menu.getByRole('menuitemradio')).toHaveText([
      'Average$1,501.13',
      'Count4',
      'Numerical Count3',
      'Minimum$5.00',
      'Maximum$3,298.40',
      'Sum$4,503.40',
    ]);
    // Escape at once closes it: the menu has the keyboard as soon as it opens.
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    // The first number decides: here the percentage.
    await selectRange(page, 'A4:B4');
    await expect(summary).toHaveText('Average: 350.00%Count: 2Sum: 700.00%');
  });
});

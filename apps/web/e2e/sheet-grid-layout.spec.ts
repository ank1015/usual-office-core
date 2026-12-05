// Resizing rows and columns, hidden ones, and frozen ones: as Google Sheets does.

import { expect, type Locator, type Page, test } from '@playwright/test';

import { chooseImport, newSheet } from '../../../spec/acceptance/workbooks.ts';

type Layout = {
  rowCount?: number;
  columnCount?: number;
  rows?: { row: number; height?: number; hidden?: boolean }[];
  columns?: { col: number; width?: number; hidden?: boolean }[];
  frozenRows?: number;
  frozenColumns?: number;
};

const grid = (page: Page) => page.getByRole('grid', { name: 'Sheet', exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const columnHeader = (page: Page, name: string) =>
  page.getByRole('columnheader', { name, exact: true });
const rowHeader = (page: Page, name: string) => page.getByRole('rowheader', { name, exact: true });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const separator = (page: Page, name: string) => page.getByRole('separator', { name, exact: true });

async function newSpreadsheet(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto('/');
  await newSheet(page);
  await expect(grid(page)).toBeVisible();
}

/** Opens a workbook with this layout, and these inputs and formats, through Import. */
async function openLayout(
  page: Page,
  layout: Layout,
  cells: { row: number; col: number; input: string }[] = [],
  formats: { row: number; col: number; format: Record<string, unknown> }[] = [],
) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto('/');
  const chooser = await chooseImport(page);
  await chooser.setFiles({
    name: 'Layout.usheet',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'usual-office/workbook',
        version: 2,
        sheets: [
          {
            id: 'sheet-1',
            name: 'Sheet1',
            color: null,
            hidden: false,
            layout: {
              rowCount: 1000,
              columnCount: 26,
              rows: [],
              columns: [],
              frozenRows: 0,
              frozenColumns: 0,
              ...layout,
            },
            cells,
            formats: formats.map(({ row, col, format }) => ({
              range: { startRow: row, startCol: col, endRow: row, endCol: col },
              value: format,
            })),
            horizontal: [],
            vertical: [],
            merges: [],
          },
        ],
      }),
    ),
  });
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(grid(page)).toBeVisible();
}

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not shown');
  return found;
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

async function reload(page: Page) {
  await saved(page);
  await page.reload();
  await expect(grid(page)).toBeVisible();
}

async function undo(page: Page) {
  await page.keyboard.press('ControlOrMeta+z');
}

async function width(page: Page, column: string) {
  return (await box(columnHeader(page, column))).width;
}

async function height(page: Page, row: string) {
  return (await box(rowHeader(page, row))).height;
}

/** Drags from the middle of an element by a distance. */
async function dragBy(page: Page, from: Locator, dx: number, dy: number) {
  const { x, y, width: w, height: h } = await box(from);
  await page.mouse.move(x + w / 2, y + h / 2);
  await page.mouse.down();
  await page.mouse.move(x + w / 2 + dx / 2, y + h / 2 + dy / 2, { steps: 3 });
  await page.mouse.move(x + w / 2 + dx, y + h / 2 + dy, { steps: 3 });
  await page.mouse.up();
}

/** Drags from the middle of an element to a point. */
async function dragTo(page: Page, from: Locator, to: { x: number; y: number }) {
  const { x, y, width: w, height: h } = await box(from);
  await page.mouse.move(x + w / 2, y + h / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

async function scrollGrid(page: Page, to: { top?: number; left?: number }) {
  await grid(page).evaluate((element, where) => element.scrollTo(where), to);
}

/** A cell is in view and nothing covers it: its corners and middle are what a click reaches. */
async function expectUncovered(locator: Locator) {
  await expect(locator).toBeInViewport({ ratio: 1 });
  // Not a trial click: that scrolls, which would hide what is being checked.
  const covered = await locator.evaluate((element) => {
    const r = element.getBoundingClientRect();
    const points = [
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.left + 3, r.top + 3],
      [r.right - 3, r.bottom - 3],
    ] as const;
    return points.filter(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return !hit || !element.contains(hit);
    }).length;
  });
  expect(covered).toBe(0);
}

test.describe('resizing', () => {
  test('dragging a column header’s edge resizes it when released; undo, redo and reload', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    const handle = separator(page, 'Resize column B');
    const { x, y, width: w, height: h } = await box(handle);
    await page.mouse.move(x + w / 2, y + h / 2);
    await page.mouse.down();
    await page.mouse.move(x + w / 2 + 60, y + h / 2, { steps: 4 });
    // While dragging, only the guide line moves: the column keeps its width until released.
    expect(await width(page, 'B')).toBeCloseTo(64, 0);
    await page.mouse.up();

    await expect.poll(() => width(page, 'B')).toBeCloseTo(124, 0);
    expect((await box(cell(page, 'B2'))).width).toBeCloseTo(124, 0);
    // Columns to its right move along.
    expect((await box(columnHeader(page, 'C'))).x).toBeCloseTo(
      (await box(columnHeader(page, 'B'))).x + 124,
      0,
    );
    // The selection did not change.
    await expect(nameBox(page)).toHaveValue('A1');

    await undo(page);
    await expect.poll(() => width(page, 'B')).toBeCloseTo(64, 0);
    await page.keyboard.press('ControlOrMeta+y');
    await expect.poll(() => width(page, 'B')).toBeCloseTo(124, 0);
    await reload(page);
    expect(await width(page, 'B')).toBeCloseTo(124, 0);
  });

  test('dragging a row header’s edge resizes it; undo and reload', async ({ page }) => {
    await newSpreadsheet(page);
    await dragBy(page, separator(page, 'Resize row 2'), 0, 30);
    await expect.poll(() => height(page, '2')).toBeCloseTo(50, 0);
    expect((await box(cell(page, 'C2'))).height).toBeCloseTo(50, 0);
    await reload(page);
    expect(await height(page, '2')).toBeCloseTo(50, 0);
    await undo(page);
    // Undo history does not outlive the page; the reloaded size is kept.
    expect(await height(page, '2')).toBeCloseTo(50, 0);
    await dragBy(page, separator(page, 'Resize row 2'), 0, -10);
    await expect.poll(() => height(page, '2')).toBeCloseTo(40, 0);
    await undo(page);
    await expect.poll(() => height(page, '2')).toBeCloseTo(50, 0);
  });

  test('a size stays between the engine’s 2 and 2000 pixels', async ({ page }) => {
    await newSpreadsheet(page);
    await dragBy(page, separator(page, 'Resize column C'), -300, 0);
    await expect.poll(() => width(page, 'C')).toBeCloseTo(2, 0);
    await dragBy(page, separator(page, 'Resize row 3'), 0, -100);
    await expect.poll(() => height(page, '3')).toBeCloseTo(2, 0);
  });

  test('resizing one of several whole columns selected resizes them all, as one change', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await columnHeader(page, 'B').click();
    await columnHeader(page, 'D').click({ modifiers: ['Shift'] });
    await expect(nameBox(page)).toHaveValue('B1:D1048576');
    await dragBy(page, separator(page, 'Resize column C'), -40, 0);
    for (const column of ['B', 'C', 'D']) {
      await expect.poll(() => width(page, column)).toBeCloseTo(24, 0);
    }
    expect(await width(page, 'A')).toBeCloseTo(64, 0);
    expect(await width(page, 'E')).toBeCloseTo(64, 0);
    await undo(page);
    for (const column of ['B', 'C', 'D']) {
      await expect.poll(() => width(page, column)).toBeCloseTo(64, 0);
    }

    // A column outside the selection is resized alone.
    await dragBy(page, separator(page, 'Resize column F'), 20, 0);
    await expect.poll(() => width(page, 'F')).toBeCloseTo(84, 0);
    expect(await width(page, 'C')).toBeCloseTo(64, 0);

    // Whole rows too.
    await rowHeader(page, '2').click();
    await rowHeader(page, '3').click({ modifiers: ['Shift'] });
    await dragBy(page, separator(page, 'Resize row 2'), 0, 10);
    await expect.poll(() => height(page, '2')).toBeCloseTo(30, 0);
    await expect.poll(() => height(page, '3')).toBeCloseTo(30, 0);
  });

  test('double-clicking a column’s edge fits it to its text, in each cell’s font', async ({
    page,
  }) => {
    await openLayout(
      page,
      {},
      [
        { row: 0, col: 1, input: 'A fairly long label that needs room' },
        { row: 1, col: 1, input: 'short' },
        { row: 2, col: 1, input: 'Big text' },
        { row: 0, col: 3, input: '7' },
      ],
      [{ row: 2, col: 1, format: { fontSize: 24, bold: true } }],
    );
    await separator(page, 'Resize column B').dblclick();
    await expect.poll(() => width(page, 'B')).toBeGreaterThan(150);
    const fitted = await width(page, 'B');
    // Each text fits without being cut, and with little room to spare.
    for (const address of ['B1', 'B3']) {
      const text = await cell(page, address).evaluate((element) => {
        const span = element.querySelector('span');
        if (!span) throw new Error('no text');
        return { scroll: span.scrollWidth, client: span.clientWidth };
      });
      expect(text.scroll).toBeLessThanOrEqual(text.client);
    }
    const label = await cell(page, 'B1').evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().width;
    });
    expect(fitted).toBeLessThan(label + 20);

    // A short number makes a narrow column; an empty one goes back to the default width.
    await separator(page, 'Resize column D').dblclick();
    await expect.poll(() => width(page, 'D')).toBeLessThan(30);
    await dragBy(page, separator(page, 'Resize column E'), 50, 0);
    await expect.poll(() => width(page, 'E')).toBeCloseTo(114, 0);
    await separator(page, 'Resize column E').dblclick();
    await expect.poll(() => width(page, 'E')).toBeCloseTo(64, 0);

    await undo(page);
    await expect.poll(() => width(page, 'E')).toBeCloseTo(114, 0);
    await reload(page);
    expect(await width(page, 'B')).toBeCloseTo(fitted, 0);
  });

  test('double-clicking a row’s edge fits it to its tallest text', async ({ page }) => {
    await openLayout(
      page,
      { rows: [{ row: 3, height: 80 }] },
      [
        { row: 1, col: 0, input: 'Big' },
        { row: 3, col: 0, input: 'small' },
      ],
      [{ row: 1, col: 0, format: { fontSize: 24 } }],
    );
    await separator(page, 'Resize row 2').dblclick();
    await expect.poll(() => height(page, '2')).toBeGreaterThan(36);
    const text = await cell(page, 'A2').evaluate((element) => {
      const span = element.querySelector('span');
      if (!span) throw new Error('no text');
      return { scroll: span.scrollHeight, client: element.clientHeight };
    });
    expect(text.scroll).toBeLessThanOrEqual(text.client);
    // Default-sized text fits the default height.
    await separator(page, 'Resize row 4').dblclick();
    await expect.poll(() => height(page, '4')).toBeCloseTo(20, 0);
    await reload(page);
    expect(await height(page, '4')).toBeCloseTo(20, 0);
    expect(await height(page, '2')).toBeGreaterThan(36);
  });
});

test.describe('hidden rows and columns', () => {
  const layout: Layout = {
    columns: [{ col: 1, hidden: true }],
    rows: [
      { row: 2, hidden: true },
      { row: 3, hidden: true },
    ],
  };

  test('take no space, and arrows on the headers beside them show them again', async ({ page }) => {
    await openLayout(page, layout, [{ row: 0, col: 1, input: 'in B' }]);
    await expect(columnHeader(page, 'B')).toHaveCount(0);
    await expect(cell(page, 'B1')).toHaveCount(0);
    await expect(rowHeader(page, '3')).toHaveCount(0);
    await expect(rowHeader(page, '4')).toHaveCount(0);
    const a = await box(columnHeader(page, 'A'));
    expect((await box(columnHeader(page, 'C'))).x).toBeCloseTo(a.x + a.width, 0);
    const two = await box(rowHeader(page, '2'));
    expect((await box(rowHeader(page, '5'))).y).toBeCloseTo(two.y + two.height, 0);

    const showB = page.getByRole('button', { name: 'Show column B', exact: true });
    const showRows = page.getByRole('button', { name: 'Show rows 3 to 4', exact: true });
    // The arrows straddle the boundary, on both neighbouring headers.
    const arrows = await box(showB);
    expect(arrows.x).toBeLessThan(a.x + a.width);
    expect(arrows.x + arrows.width).toBeGreaterThan(a.x + a.width);
    await expect(showRows).toBeVisible();

    await showB.click();
    await expect(cell(page, 'B1')).toHaveText('in B');
    expect(await width(page, 'B')).toBeCloseTo(64, 0);
    await expect(showB).toHaveCount(0);
    // Showing does not select or change the selection.
    await expect(nameBox(page)).toHaveValue('A1');
    await undo(page);
    await expect(columnHeader(page, 'B')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+y');
    await expect(columnHeader(page, 'B')).toBeVisible();

    await showRows.click();
    await expect(rowHeader(page, '3')).toBeVisible();
    await expect(rowHeader(page, '4')).toBeVisible();
    await reload(page);
    await expect(columnHeader(page, 'B')).toBeVisible();
    await expect(rowHeader(page, '4')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Show / })).toHaveCount(0);
  });

  test('the first and last columns hidden have their arrows on the one shown beside them', async ({
    page,
  }) => {
    await openLayout(page, {
      columnCount: 6,
      columns: [
        { col: 0, hidden: true },
        { col: 4, hidden: true },
        { col: 5, hidden: true },
      ],
    });
    await expect(nameBox(page)).toHaveValue('A1');
    await page.getByRole('button', { name: 'Show column A', exact: true }).click();
    await expect(columnHeader(page, 'A')).toBeVisible();
    await page.getByRole('button', { name: 'Show columns E to F', exact: true }).click();
    await expect(columnHeader(page, 'F')).toBeVisible();
  });

  test('keyboard moves skip them', async ({ page }) => {
    await openLayout(page, {
      ...layout,
      columnCount: 16384,
      columns: [
        { col: 1, hidden: true },
        { col: 16383, hidden: true },
      ],
    });
    await cell(page, 'A2').click();
    await page.keyboard.press('ArrowRight');
    await expect(nameBox(page)).toHaveValue('C2');
    await page.keyboard.press('ArrowLeft');
    await expect(nameBox(page)).toHaveValue('A2');
    await page.keyboard.press('ArrowDown');
    await expect(nameBox(page)).toHaveValue('A5');
    await page.keyboard.press('ArrowUp');
    await expect(nameBox(page)).toHaveValue('A2');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(nameBox(page)).toHaveValue('A5');
    await page.keyboard.press('Tab');
    await expect(nameBox(page)).toHaveValue('C5');
    await page.keyboard.press('Shift+Tab');
    await expect(nameBox(page)).toHaveValue('A5');
    // Shift+arrows extend past them too.
    await page.keyboard.press('Shift+ArrowUp');
    await expect(nameBox(page)).toHaveValue('A2:A5');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(nameBox(page)).toHaveValue('A2:C5');
    // At the edge with only hidden ones past it, a move stays put.
    await page.keyboard.press('ControlOrMeta+ArrowRight');
    await expect(nameBox(page)).toHaveValue('XFC5');
    await page.keyboard.press('ArrowRight');
    await expect(nameBox(page)).toHaveValue('XFC5');
  });

  test('a drag across them selects through them', async ({ page }) => {
    await openLayout(page, layout);
    const a1 = await box(cell(page, 'A1'));
    const c5 = await box(cell(page, 'C5'));
    await page.mouse.move(a1.x + 10, a1.y + 10);
    await page.mouse.down();
    await page.mouse.move(c5.x + 10, c5.y + 10, { steps: 4 });
    await page.mouse.up();
    await expect(nameBox(page)).toHaveValue('A1:C5');
  });
});

test.describe('frozen rows and columns', () => {
  const frozen: Layout = { frozenRows: 2, frozenColumns: 1 };

  test('stay in place while the rest scrolls, with the dividers drawn', async ({ page }) => {
    await openLayout(page, frozen, [
      { row: 0, col: 1, input: 'Header' },
      { row: 30, col: 0, input: 'Label' },
    ]);
    const b1 = await box(cell(page, 'B1'));
    const a10 = await box(cell(page, 'A10'));
    await scrollGrid(page, { top: 20 * 20, left: 64 * 5 });
    // Row 1 stays at the top, scrolled across with the rest; column A stays at the left.
    await expect(cell(page, 'H1')).toBeVisible();
    expect((await box(cell(page, 'H1'))).y).toBeCloseTo(b1.y, 0);
    await expect(cell(page, 'A31')).toHaveText('Label');
    expect((await box(cell(page, 'A31'))).x).toBeCloseTo(a10.x, 0);
    expect((await box(cell(page, 'A1'))).x).toBeCloseTo(a10.x, 0);
    expect((await box(cell(page, 'A1'))).y).toBeCloseTo(b1.y, 0);
    // The first scrolled cell starts right after the frozen ones, not under them.
    await expectUncovered(cell(page, 'G23'));
    expect((await box(cell(page, 'G23'))).x).toBeCloseTo(a10.x + a10.width, 0);
    expect((await box(cell(page, 'G23'))).y).toBeCloseTo(b1.y + 2 * b1.height, 0);
    await expect(rowHeader(page, '2')).toBeVisible();
    await expect(columnHeader(page, 'A')).toBeVisible();
    // Cells scrolled behind the frozen ones are covered.
    await expectUncovered(cell(page, 'A1'));
    await expectUncovered(cell(page, 'A2'));
    await expectUncovered(cell(page, 'G2'));

    // A click on a frozen cell selects it, and typing edits it.
    await cell(page, 'A2').click();
    await expect(nameBox(page)).toHaveValue('A2');
    await page.keyboard.type('Frozen');
    await page.keyboard.press('Tab');
    await expect(cell(page, 'A2')).toHaveText('Frozen');
    // Tab went into the scrolled part, which scrolled back to show it.
    await expect(nameBox(page)).toHaveValue('B2');
    await expectUncovered(cell(page, 'B2'));
  });

  test('keyboard moves reveal cells beside the frozen ones, not behind them', async ({ page }) => {
    await openLayout(page, frozen);
    await cell(page, 'B3').click();
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
    await expect(nameBox(page)).toHaveValue('B43');
    await expectUncovered(cell(page, 'B43'));
    await expectUncovered(cell(page, 'A1'));
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowUp');
    await expect(nameBox(page)).toHaveValue('B3');
    await expectUncovered(cell(page, 'B3'));
    // Into the frozen rows and back, without scrolling them away.
    await page.keyboard.press('ArrowUp');
    await expect(nameBox(page)).toHaveValue('B2');
    await expectUncovered(cell(page, 'B2'));

    for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
    await expect(nameBox(page)).toHaveValue('V2');
    await expectUncovered(cell(page, 'V2'));
    await page.keyboard.press('Home');
    await expect(nameBox(page)).toHaveValue('A2');
    await expectUncovered(cell(page, 'A2'));
    await page.keyboard.press('ArrowRight');
    await expectUncovered(cell(page, 'B2'));

    // The name box reveals a far cell; the frozen ones stay in view.
    await nameBox(page).fill('M300');
    await nameBox(page).press('Enter');
    await expectUncovered(cell(page, 'M300'));
    await expectUncovered(cell(page, 'A1'));
    await expectUncovered(cell(page, 'A300'));
    await expectUncovered(cell(page, 'M1'));
    await page.keyboard.press('PageUp');
    await expectUncovered(cell(page, 'A1'));
  });

  test('a drag from a frozen cell into the scrolled ones selects across them', async ({ page }) => {
    await openLayout(page, frozen);
    await scrollGrid(page, { top: 20 * 10 });
    const a1 = await box(cell(page, 'A1'));
    const c14 = await box(cell(page, 'C14'));
    await page.mouse.move(a1.x + 10, a1.y + 10);
    await page.mouse.down();
    await page.mouse.move(c14.x + 10, c14.y + 10, { steps: 4 });
    await page.mouse.up();
    await expect(nameBox(page)).toHaveValue('A1:C14');
  });

  test('dragging the divider from the headers freezes more or fewer; undo and reload', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    // Narrow enough for the 26 columns to scroll far past the frozen ones.
    await page.setViewportSize({ width: 800, height: 720 });
    const row3 = await box(rowHeader(page, '3'));
    // Nothing is frozen: the dividers are short bars on the corner's edges.
    await dragTo(page, separator(page, 'Frozen rows'), {
      x: row3.x + 20,
      y: row3.y + row3.height - 3,
    });
    await scrollGrid(page, { top: 20 * 30 });
    await expect(rowHeader(page, '3')).toBeInViewport();
    expect((await box(rowHeader(page, '3'))).y).toBeCloseTo(row3.y, 0);
    await expect(rowHeader(page, '4')).toHaveCount(0);

    const c = await box(columnHeader(page, 'C'));
    await dragTo(page, separator(page, 'Frozen columns'), { x: c.x + 10, y: c.y + 10 });
    await scrollGrid(page, { left: 64 * 20 });
    // Snapped to the nearest boundary: after B.
    expect((await box(columnHeader(page, 'B'))).x).toBeCloseTo(c.x - 64, 0);
    await expect(columnHeader(page, 'C')).toHaveCount(0);

    await undo(page);
    await scrollGrid(page, { left: 64 * 10 });
    await expect(columnHeader(page, 'B')).toHaveCount(0);
    await reload(page);
    await scrollGrid(page, { top: 20 * 30, left: 64 * 10 });
    await expect(rowHeader(page, '3')).toBeInViewport();
    await expect(columnHeader(page, 'A')).toHaveCount(0);

    // Back to the corner: nothing frozen.
    await scrollGrid(page, { top: 0 });
    const corner = await box(page.getByRole('button', { name: 'Select all', exact: true }));
    await dragTo(page, separator(page, 'Frozen rows'), { x: corner.x + 10, y: corner.y + 5 });
    await scrollGrid(page, { top: 20 * 30 });
    await expect(rowHeader(page, '1')).toHaveCount(0);
    await reload(page);
    await scrollGrid(page, { top: 20 * 30 });
    await expect(rowHeader(page, '1')).toHaveCount(0);
  });

  test('resizing a frozen column moves the divider and the scrolled ones with it', async ({
    page,
  }) => {
    await openLayout(page, frozen);
    await scrollGrid(page, { left: 300 });
    await dragBy(page, separator(page, 'Resize column A'), 50, 0);
    await expect.poll(() => width(page, 'A')).toBeCloseTo(114, 0);
    const a = await box(columnHeader(page, 'A'));
    const divider = await box(separator(page, 'Frozen columns'));
    expect(divider.x + divider.width / 2).toBeCloseTo(a.x + a.width, 0);
  });

  test('hidden rows in the frozen part take no space there', async ({ page }) => {
    await openLayout(page, { frozenRows: 3, rows: [{ row: 1, hidden: true }] });
    const one = await box(rowHeader(page, '1'));
    expect((await box(rowHeader(page, '3'))).y).toBeCloseTo(one.y + one.height, 0);
    await scrollGrid(page, { top: 20 * 40 });
    await expectUncovered(cell(page, 'B3'));
    await cell(page, 'B1').click();
    await page.keyboard.press('ArrowDown');
    await expect(nameBox(page)).toHaveValue('B3');
    await page.keyboard.press('ArrowDown');
    await expectUncovered(cell(page, 'B4'));
  });
});

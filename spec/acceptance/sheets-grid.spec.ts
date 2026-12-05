// The acceptance tests of spec/sheets/grid.md.

import { expect, type Locator, type Page, test } from '@playwright/test';

import { chooseImport, newSheet } from './workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(grid(page)).toBeVisible();
}

/** Open a sparse version 2 workbook through the same file picker as a user would. */
async function openLayout(
  page: Page,
  size: { rowCount: number; columnCount: number },
  dimensions: {
    rows?: { row: number; height: number }[];
    columns?: { col: number; width: number }[];
  } = {},
) {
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
              rows: [],
              columns: [],
              frozenRows: 0,
              frozenColumns: 0,
              ...size,
              ...dimensions,
            },
            cells: [],
            formats: [],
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

const grid = (page: Page) => page.getByRole('grid', { name: 'Sheet', exact: true });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const cellInput = (page: Page) => page.getByRole('textbox', { name: 'Cell input', exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const columnHeader = (page: Page, name: string) =>
  page.getByRole('columnheader', { name, exact: true });
const rowHeader = (page: Page, name: string) => page.getByRole('rowheader', { name, exact: true });
const selectedCells = (page: Page) => grid(page).getByRole('gridcell', { selected: true });
const saveStatus = (page: Page) => page.getByRole('status');

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not shown');
  return found;
}

async function center(locator: Locator) {
  await expect(locator).toBeInViewport({ ratio: 1 });
  const { x, y, width, height } = await box(locator);
  return { x: x + width / 2, y: y + height / 2 };
}

async function drag(page: Page, from: Locator, to: Locator, add = false) {
  const a = await center(from);
  const b = await center(to);
  if (add) await page.keyboard.down('ControlOrMeta');
  try {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
  } finally {
    if (add) await page.keyboard.up('ControlOrMeta');
  }
}

/**
 * Types each input into a cell, from the active one down: Enter keeps it and moves to the cell
 * below. An empty input leaves its cell as it is (Enter on a cell not being edited edits it).
 */
async function typeDown(page: Page, inputs: string[]) {
  for (const input of inputs) {
    if (input === '') {
      await page.keyboard.press('ArrowDown');
    } else {
      await page.keyboard.type(input);
      await page.keyboard.press('Enter');
    }
  }
}

/** Selects a cell by clicking it; it must be in view. */
async function select(page: Page, address: string) {
  await cell(page, address).click();
  await expect(nameBox(page)).toHaveValue(address);
}

async function scrollGrid(
  page: Page,
  to: 'bottom' | 'right' | number | { top: number; left: number },
) {
  await expect(grid(page)).toBeVisible();
  await grid(page).evaluate(async (element, where) => {
    if (where === 'bottom') element.scrollTop = element.scrollHeight;
    else if (where === 'right') element.scrollLeft = element.scrollWidth;
    else {
      const target = typeof where === 'number' ? { top: where } : where;
      // The scrolled area grows as the view goes past its end (SHEETS-GRID-002): scroll on,
      // a frame at a time, until the view is there.
      for (let i = 0; i < 500; i++) {
        element.scrollTo(target);
        const there =
          element.scrollTop === target.top &&
          (!('left' in target) || element.scrollLeft === target.left);
        if (there) break;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }
    }
  }, to);
}

async function verticalOffset(page: Page) {
  await expect(grid(page)).toBeVisible();
  return grid(page).evaluate((element) => element.scrollTop);
}

/** The cell viewport excludes the sticky headers and scrollbars. */
async function bodyBounds(page: Page, row: string, column: string) {
  const horizontalHeader = await box(columnHeader(page, column));
  const verticalHeader = await box(rowHeader(page, row));
  const { x, y, right, bottom } = await grid(page).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const gridLeft = rect.left + element.clientLeft;
    const gridTop = rect.top + element.clientTop;
    return {
      x: gridLeft,
      y: gridTop,
      right: gridLeft + element.clientWidth,
      bottom: gridTop + element.clientHeight,
    };
  });
  return {
    left: Math.max(x, verticalHeader.x + verticalHeader.width),
    top: Math.max(y, horizontalHeader.y + horizontalHeader.height),
    right,
    bottom,
  };
}

async function wholeRowsInView(page: Page, visibleRow: number) {
  const { top, bottom } = await bodyBounds(page, String(visibleRow), 'A');
  // Use accessible row headers, including native table headers, not [role] attributes.
  return grid(page)
    .getByRole('rowheader')
    .evaluateAll(
      (rows, view) =>
        rows.filter((row) => {
          const rect = row.getBoundingClientRect();
          return rect.top >= view.top - 0.05 && rect.bottom <= view.bottom + 0.05;
        }).length,
      { top, bottom },
    );
}

async function expectFirstWholeRow(page: Page, row: number) {
  await expect(async () => {
    const bounds = await bodyBounds(page, String(row), 'A');
    const first = await box(rowHeader(page, String(row)));
    expect(first.y).toBeGreaterThanOrEqual(bounds.top - 0.05);
    expect(first.y + first.height).toBeLessThanOrEqual(bounds.bottom + 0.05);
    if (row > 1) {
      const previous = rowHeader(page, String(row - 1));
      // The preceding row is clipped at the top or absent due to virtualization.
      if (await previous.count()) {
        const rect = await previous.boundingBox();
        if (rect) expect(rect.y).toBeLessThan(bounds.top - 0.05);
      }
    }
  }).toPass({ timeout: 5000 });
}

async function atMost2500Cells(page: Page, visibleAddress: string) {
  // Wait for the view we scrolled to, not just any cell from a previous render.
  await expect(cell(page, visibleAddress)).toBeInViewport({ ratio: 1 });
  expect(await page.getByRole('gridcell', { includeHidden: true }).count()).toBeLessThanOrEqual(
    2500,
  );
}

const LAST_ROW = 1048576;

/** Goes down column A to the sheet's last row with Ctrl+Down: it is drawn, and none after it. */
async function endAtLastRow(page: Page) {
  await page.keyboard.press('ControlOrMeta+Home');
  await expect(nameBox(page)).toHaveValue('A1');
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await expect(nameBox(page)).toHaveValue(`A${LAST_ROW}`);
  await expect(rowHeader(page, String(LAST_ROW))).toBeInViewport({ ratio: 1 });
  await expect(rowHeader(page, String(LAST_ROW + 1))).toHaveCount(0);
}

/** The vertical scroll extent the grid lays out, in pixels. */
async function scrollHeight(page: Page) {
  return grid(page).evaluate((element) => element.scrollHeight);
}

async function saved(page: Page) {
  await expect(saveStatus(page)).toHaveText('All changes saved');
}

async function failNextSave(page: Page) {
  await saved(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, value, key);
      this.transaction.abort();
      return request;
    };
  });
}

async function goTo(page: Page, address: string) {
  await expect(nameBox(page)).toBeEditable();
  await nameBox(page).fill(address);
  await nameBox(page).press('Enter');
}

test.describe('[SHEETS-GRID-001] rows and columns', () => {
  test('a sheet has rows 1 to 1048576 and columns A to XFD, with Select all', async ({ page }) => {
    await newSpreadsheet(page);
    const a = await box(columnHeader(page, 'A'));
    const row1 = await box(rowHeader(page, '1'));
    const corner = await box(grid(page).getByRole('button', { name: 'Select all', exact: true }));
    expect(corner.x + corner.width).toBeLessThanOrEqual(a.x + 1);
    expect(corner.y + corner.height).toBeLessThanOrEqual(row1.y + 1);

    // To the last column, XFD, by Ctrl+Right on an empty row.
    await page.keyboard.press('ControlOrMeta+ArrowRight');
    await expect(nameBox(page)).toHaveValue('XFD1');
    await expect(columnHeader(page, 'XFD')).toBeInViewport({ ratio: 1 });
    await expect(cell(page, 'XFD1')).toBeInViewport({ ratio: 1 });
    await expect(columnHeader(page, 'XFE')).toHaveCount(0);

    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await expect(nameBox(page)).toHaveValue(`XFD${LAST_ROW}`);
    await expect(cell(page, `XFD${LAST_ROW}`)).toBeInViewport({ ratio: 1 });
    await expect(rowHeader(page, String(LAST_ROW + 1))).toHaveCount(0);
  });

  test('columns are 64 pixels wide and rows 20 tall, as Excel’s', async ({ page }) => {
    await newSpreadsheet(page);
    const b2 = await box(cell(page, 'B2'));
    expect(b2.width).toBeCloseTo(64, 1);
    expect(b2.height).toBeCloseTo(20, 1);
  });

  test('a file of a smaller sheet opens at Excel’s size, with its row and column sizes', async ({
    page,
  }) => {
    // A version 2 workbook with a 12 × 28 sheet, column B 160px wide and row 2 40px tall.
    await openLayout(
      page,
      { rowCount: 12, columnCount: 28 },
      {
        columns: [{ col: 1, width: 160 }],
        rows: [{ row: 1, height: 40 }],
      },
    );
    const b2 = await box(cell(page, 'B2'));
    expect(b2.width).toBeCloseTo(160, 1);
    expect(b2.height).toBeCloseTo(40, 1);
    // Past what the file said: row 13, column AC, and on to the sheet's end.
    await goTo(page, 'AC13');
    await expect(cell(page, 'AC13')).toBeInViewport({ ratio: 1 });
    await endAtLastRow(page);
  });

  test('the headers stay at the grid edges as it scrolls', async ({ page }) => {
    await newSpreadsheet(page);
    const a = await box(columnHeader(page, 'A'));
    const row1 = await box(rowHeader(page, '1'));
    // Move 19 default row heights. Row 21 is fully inside the resulting view.
    await scrollGrid(page, 19 * 20);
    await expect(cell(page, 'A21')).toBeInViewport({ ratio: 1 });
    await expect(rowHeader(page, '1')).not.toBeInViewport();
    await expect(columnHeader(page, 'A')).toBeInViewport({ ratio: 1 });
    expect(Math.abs((await box(columnHeader(page, 'A'))).y - a.y)).toBeLessThanOrEqual(1);
    await scrollGrid(page, { top: 19 * 20, left: 30 * 64 });
    await expect(cell(page, 'AF21')).toBeInViewport({ ratio: 1 });
    await expect(rowHeader(page, '21')).toBeInViewport({ ratio: 1 });
    expect(Math.abs((await box(rowHeader(page, '21'))).x - row1.x)).toBeLessThanOrEqual(1);
    // The last row of a sheet must be reachable as well as the near rows.
    await endAtLastRow(page);
  });

  test('at most 2,500 default-sized cells in a 1920 × 1080 window, wherever the view is', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await newSpreadsheet(page);
    await atMost2500Cells(page, 'A1');
    await expect(
      grid(page).getByRole('gridcell', { name: 'Z1000', exact: true, includeHidden: true }),
    ).toHaveCount(0);
    // At 499 × 20px, row 501 is a little below the top of the visible body.
    await scrollGrid(page, 499 * 20);
    await atMost2500Cells(page, 'A501');
    await expect(
      grid(page).getByRole('gridcell', { name: 'A1', exact: true, includeHidden: true }),
    ).toHaveCount(0);

    await goTo(page, 'A1000000');
    await atMost2500Cells(page, 'A1000000');
    await goTo(page, `XFD${LAST_ROW}`);
    await atMost2500Cells(page, `XFD${LAST_ROW}`);
  });

  test('the grid renders only the view and up to ten extra rows and columns around it', async ({
    page,
  }) => {
    await openLayout(page, { rowCount: 1000, columnCount: 80 });
    // Scroll past 39 rows and 20 columns. V41 is one cell in from the top left.
    await scrollGrid(page, { top: 39 * 20, left: 20 * 64 });
    await expect(cell(page, 'V41')).toBeInViewport({ ratio: 1 });
    const bounds = await bodyBounds(page, '41', 'V');
    const outside = await grid(page)
      .getByRole('gridcell')
      .evaluateAll((cells, view) => {
        const rows = new Set<number>();
        const columns = new Set<number>();
        for (const entry of cells) {
          const rect = entry.getBoundingClientRect();
          if (rect.bottom <= view.top || rect.top >= view.bottom) rows.add(rect.top);
          if (rect.right <= view.left || rect.left >= view.right) columns.add(rect.left);
        }
        return { rows: rows.size, columns: columns.size };
      }, bounds);
    expect(outside.rows).toBeLessThanOrEqual(10);
    expect(outside.columns).toBeLessThanOrEqual(10);
    // Even hidden gridcells must not be kept for distant columns A or CB (the 80th).
    await expect(
      grid(page).getByRole('gridcell', { name: /^(A|CB)\d+$/, includeHidden: true }),
    ).toHaveCount(0);
  });

  test('visible cells are not dropped when small dimensions put over 2,000 in view', async ({
    page,
  }) => {
    // 50 × 50 cells, each 2 × 2px: all 2,500 fit into a 100 × 100px body area.
    await openLayout(
      page,
      { rowCount: 50, columnCount: 50 },
      {
        rows: Array.from({ length: 50 }, (_, row) => ({ row, height: 2 })),
        columns: Array.from({ length: 50 }, (_, col) => ({ col, width: 2 })),
      },
    );
    // AX is column 50, the lower right corner of the small cells; every one of them is drawn.
    await expect(cell(page, 'AX50')).toBeInViewport({ ratio: 1 });
    await expect(
      grid(page).getByRole('gridcell', { name: /^([A-Z]|A[A-X])([1-9]|[1-4]\d|50)$/ }),
    ).toHaveCount(2500);
  });
});

test.describe('[SHEETS-GRID-002] scrolling as Excel’s grid scrolls', () => {
  test('there is nothing after the last row to add rows with', async ({ page }) => {
    await newSpreadsheet(page);
    await endAtLastRow(page);
    await expect(grid(page).getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
    await expect(grid(page).getByRole('textbox', { name: 'Rows to add' })).toHaveCount(0);
  });

  test('the grid scrolls over the used part and a view more, and on as it goes past', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    const empty = await scrollHeight(page);
    // Not the million rows at once: an empty sheet scrolls over about two views.
    expect(empty).toBeLessThan(20 * 200);
    // Scrolled to its end, it goes on further, and on again.
    await scrollGrid(page, 'bottom');
    await expect.poll(() => scrollHeight(page)).toBeGreaterThan(empty);
    const grown = await scrollHeight(page);
    await scrollGrid(page, 'bottom');
    await expect.poll(() => scrollHeight(page)).toBeGreaterThan(grown);

    // Something far down makes the scrolled part reach it.
    await goTo(page, 'A5000');
    await typeDown(page, ['far']);
    await page.keyboard.press('ControlOrMeta+Home');
    await expect.poll(() => scrollHeight(page)).toBeGreaterThan(5000 * 20);
    // At the sheet's end, the page is still one the browser can lay out.
    await goTo(page, `A${LAST_ROW}`);
    await expect(cell(page, `A${LAST_ROW}`)).toBeInViewport({ ratio: 1 });
    expect(await scrollHeight(page)).toBeLessThanOrEqual(16_000_000);
  });

  test('Excel’s scroll bars: shown over the cells, a thumb to drag, a track to page', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await goTo(page, 'A3000');
    await typeDown(page, ['far']);
    await page.keyboard.press('ControlOrMeta+Home');
    await expect(cell(page, 'A1')).toBeInViewport({ ratio: 1 });
    // The browser's own scroll bars take no room.
    const sizes = await grid(page).evaluate((element) => ({
      inner: element.clientWidth,
      outer: element.getBoundingClientRect().width - element.clientLeft * 2,
    }));
    expect(sizes.inner).toBe(sizes.outer);

    // Hidden until the grid scrolls, then shown over the cells' right edge.
    const bar = page.getByRole('scrollbar', { name: 'Vertical scroll bar' });
    await expect(bar).toHaveCSS('opacity', '0');
    await grid(page).hover();
    await page.mouse.wheel(0, 100);
    await expect(bar).toHaveCSS('opacity', '1');
    const track = await box(bar);
    const gridBox = await box(grid(page));
    // Over the cells' right edge.
    expect(track.x + track.width).toBeLessThanOrEqual(gridBox.x + gridBox.width + 0.5);
    expect(track.x).toBeGreaterThan(gridBox.x + gridBox.width - 20);

    // Dragging the thumb halfway down scrolls about halfway through the used part.
    const thumb = bar.locator('div').first();
    const from = await center(thumb);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + track.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => verticalOffset(page)).toBeGreaterThan(1000 * 20);

    // A click on the track above the thumb scrolls up by a view.
    const before = await verticalOffset(page);
    await page.mouse.click(track.x + track.width / 2, track.y + 4);
    await expect.poll(() => verticalOffset(page)).toBeLessThan(before);
    await expect(page.getByRole('scrollbar', { name: 'Horizontal scroll bar' })).toBeVisible();
  });

  test('a value at the sheet’s last cell is saved and opens again', async ({ page }) => {
    await newSpreadsheet(page);
    await goTo(page, `XFD${LAST_ROW}`);
    await typeDown(page, ['the end']);
    await saved(page);
    await page.reload();
    await goTo(page, `XFD${LAST_ROW}`);
    await expect(cell(page, `XFD${LAST_ROW}`)).toHaveText('the end');
    // Ctrl+End goes to the last cell holding something.
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.press('ControlOrMeta+End');
    await expect(nameBox(page)).toHaveValue(`XFD${LAST_ROW}`);
  });

  test('a spreadsheet kept by an earlier version opens at Excel’s size', async ({ page }) => {
    // Seed the browser before the app runs with the original IndexedDB record and workbook shapes.
    await page.goto('/manifest.webmanifest');
    await page.evaluate(async () => {
      const content = JSON.stringify({
        format: 'usual-office/workbook',
        version: 1,
        sheets: [
          { id: 'sheet-1', name: 'Sheet1', cells: [{ row: 0, col: 0, input: 'Legacy data' }] },
        ],
      });
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('usual-office', 1);
        request.addEventListener('upgradeneeded', () =>
          request.result.createObjectStore('files', { keyPath: 'id' }),
        );
        request.addEventListener('success', () => resolve(request.result));
        request.addEventListener('error', () => reject(request.error));
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('files', 'readwrite');
          tx.addEventListener('complete', () => resolve());
          tx.addEventListener('abort', () => reject(tx.error));
          tx.objectStore('files').put({
            id: 'from-before',
            kind: 'sheet',
            name: 'From before',
            createdAt: 1,
            updatedAt: 2,
            content,
          });
        });
      } finally {
        db.close();
      }
    });

    await page.goto('/');
    await page.getByRole('link', { name: 'From before', exact: true }).click();
    await expect(cell(page, 'A1')).toHaveText('Legacy data');
    await goTo(page, `B${LAST_ROW}`);
    await typeDown(page, ['new']);
    await saved(page);
    await page.reload();
    await expect(cell(page, 'A1')).toHaveText('Legacy data');
    await goTo(page, `B${LAST_ROW}`);
    await expect(cell(page, `B${LAST_ROW}`)).toHaveText('new');
  });
});

test('[SHEETS-GRID-003] selection and active input are exposed, starting at A1', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await expect(nameBox(page)).toHaveValue('A1');
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'B1')).toHaveAttribute('aria-selected', 'false');
  await expect(selectedCells(page)).toHaveCount(1);
  await typeDown(page, ['origin']);
  await expect(cell(page, 'A1')).toHaveText('origin');

  await select(page, 'C3');
  await typeDown(page, ['=1+1']);
  // Dragging backwards from C3 gives A1:C3 (3 × 3), with C3's input, not its value.
  await drag(page, cell(page, 'C3'), cell(page, 'A1'));
  await expect(nameBox(page)).toHaveValue('A1:C3');
  await expect(selectedCells(page)).toHaveCount(9);
  await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
  await expect(cell(page, 'D1')).toHaveAttribute('aria-selected', 'false');
  await expect(cellInput(page)).toHaveValue('=1+1');
});

/** The width of the selection's line on each side of a cell, as drawn. */
async function selectionEdges(page: Page, address: string) {
  return cell(page, address).evaluate((element) => {
    const style = getComputedStyle(element, '::after');
    return {
      top: parseFloat(style.borderTopWidth),
      right: parseFloat(style.borderRightWidth),
      bottom: parseFloat(style.borderBottomWidth),
      left: parseFloat(style.borderLeftWidth),
    };
  });
}

/** The line a selected header draws on its inner edge (an inset shadow), in pixels. */
async function headerLine(locator: Locator) {
  return locator.evaluate((element) => {
    // As computed: `rgb(…) 0px -2px 0px 0px inset`. The offset is the line's width.
    const [x = 0, y = 0] = [...getComputedStyle(element).boxShadow.matchAll(/(-?[\d.]+)px/g)].map(
      (match) => Math.abs(Number(match[1])),
    );
    return Math.max(x, y);
  });
}

test('[SHEETS-GRID-003] against the headers, the header’s line is the selection’s edge', async ({
  page,
}) => {
  await newSpreadsheet(page);
  // A1: the selected headers draw their line; the cell none beside them, only right and below.
  await expect(columnHeader(page, 'A')).toHaveAttribute('data-on', 'true');
  expect(await headerLine(columnHeader(page, 'A'))).toBe(2);
  expect(await headerLine(rowHeader(page, '1'))).toBe(2);
  expect(await selectionEdges(page, 'A1')).toEqual({ top: 0, right: 2, bottom: 2, left: 0 });

  // Away from the headers, the cell draws all four.
  await select(page, 'C3');
  expect(await selectionEdges(page, 'C3')).toEqual({ top: 2, right: 2, bottom: 2, left: 2 });

  // A range from row 1 and column A, a whole column, a whole row: the same.
  await drag(page, cell(page, 'A1'), cell(page, 'B2'));
  expect(await selectionEdges(page, 'A1')).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  expect(await selectionEdges(page, 'B1')).toMatchObject({ top: 0, right: 2 });
  expect(await selectionEdges(page, 'A2')).toMatchObject({ left: 0, bottom: 2 });
  await columnHeader(page, 'B').click();
  expect(await selectionEdges(page, 'B1')).toEqual({ top: 0, right: 2, bottom: 0, left: 2 });
  await rowHeader(page, '3').click();
  expect(await selectionEdges(page, 'A3')).toEqual({ top: 2, right: 0, bottom: 2, left: 0 });
});

test.describe('[SHEETS-GRID-004] selecting with the mouse', () => {
  test('click, drag and shift-click select cells and ranges', async ({ page }) => {
    await newSpreadsheet(page);
    await select(page, 'C3');
    await expect(selectedCells(page)).toHaveCount(1);
    await expect(cell(page, 'C3')).toHaveAttribute('aria-selected', 'true');

    await drag(page, cell(page, 'B2'), cell(page, 'C4'));
    await expect(nameBox(page)).toHaveValue('B2:C4');
    // B2:C4 is 2 columns by 3 rows.
    await expect(selectedCells(page)).toHaveCount(6);
    await expect(cell(page, 'D4')).toHaveAttribute('aria-selected', 'false');
    // The drag started on B2: it is active, and typing goes into it.
    await typeDown(page, ['x']);
    await expect(cell(page, 'B2')).toHaveText('x');

    await select(page, 'B2');
    await cell(page, 'D5').click({ modifiers: ['Shift'] });
    await expect(nameBox(page)).toHaveValue('B2:D5');
    // 3 columns by 4 rows; B2 stays active.
    await expect(selectedCells(page)).toHaveCount(12);
    await expect(cellInput(page)).toHaveValue('x');
  });

  test('headers select whole columns and rows, and Select all every cell', async ({ page }) => {
    await newSpreadsheet(page);
    await typeDown(page, ['origin']);
    await select(page, 'C1');
    await typeDown(page, ['top of C']);
    await select(page, 'A3');
    await typeDown(page, ['start of row 3']);

    await columnHeader(page, 'C').click();
    await expect(nameBox(page)).toHaveValue('C1:C1048576');
    await expect(cell(page, 'C2')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 'B2')).toHaveAttribute('aria-selected', 'false');
    await expect(cellInput(page)).toHaveValue('top of C');

    await rowHeader(page, '3').click();
    await expect(nameBox(page)).toHaveValue('A3:XFD3');
    await expect(cell(page, 'D3')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 'D4')).toHaveAttribute('aria-selected', 'false');
    await expect(cellInput(page)).toHaveValue('start of row 3');

    await drag(page, columnHeader(page, 'B'), columnHeader(page, 'D'));
    await expect(nameBox(page)).toHaveValue('B1:D1048576');
    await drag(page, rowHeader(page, '4'), rowHeader(page, '2'));
    await expect(nameBox(page)).toHaveValue('A2:XFD4');

    await select(page, 'B3');
    await columnHeader(page, 'D').click({ modifiers: ['Shift'] });
    await expect(nameBox(page)).toHaveValue('B1:D1048576');

    await select(page, 'A2');
    await rowHeader(page, '4').click({ modifiers: ['Shift'] });
    await expect(nameBox(page)).toHaveValue('A2:XFD4');

    await grid(page).getByRole('button', { name: 'Select all', exact: true }).click();
    await expect(nameBox(page)).toHaveValue('A1:XFD1048576');
    await expect(cell(page, 'H10')).toHaveAttribute('aria-selected', 'true');
    await expect(grid(page).getByRole('gridcell', { selected: false })).toHaveCount(0);
    await expect(cellInput(page)).toHaveValue('origin');
  });

  test('Ctrl-click and Ctrl-drag add ranges, and the cell clicked is active', async ({ page }) => {
    await newSpreadsheet(page);
    await select(page, 'D4');
    await typeDown(page, ['d4']);
    await select(page, 'F4');
    await typeDown(page, ['f4']);
    await drag(page, cell(page, 'A1'), cell(page, 'B2'));
    await cell(page, 'D4').click({ modifiers: ['ControlOrMeta'] });
    // The name box holds the last range; A1:B2 (4 cells) stays selected, with D4.
    await expect(nameBox(page)).toHaveValue('D4');
    await expect(selectedCells(page)).toHaveCount(5);
    await expect(cell(page, 'A1')).toHaveAttribute('aria-selected', 'true');
    await expect(cellInput(page)).toHaveValue('d4');

    await drag(page, cell(page, 'F4'), cell(page, 'E3'), true);
    // A1:B2 and D4 stay selected; E3:F4 adds four cells, with F4 active.
    await expect(nameBox(page)).toHaveValue('E3:F4');
    await expect(selectedCells(page)).toHaveCount(9);
    await expect(cell(page, 'D4')).toHaveAttribute('aria-selected', 'true');
    await expect(cell(page, 'F4')).toHaveAttribute('aria-selected', 'true');
    await expect(cellInput(page)).toHaveValue('f4');
  });
});

test.describe('[SHEETS-GRID-005] moving with the keyboard', () => {
  test('arrows move and select one cell, and stop at the edge', async ({ page }) => {
    await newSpreadsheet(page);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await expect(nameBox(page)).toHaveValue('A1');
    await drag(page, cell(page, 'B2'), cell(page, 'C3'));
    await page.keyboard.press('ArrowRight');
    // From the active cell, B2.
    await expect(nameBox(page)).toHaveValue('C2');
    await expect(selectedCells(page)).toHaveCount(1);

    await drag(page, cell(page, 'B2'), cell(page, 'D4'));
    await page.keyboard.type('enter');
    await page.keyboard.press('Enter');
    await expect(cell(page, 'B2')).toHaveText('enter');
    await expect(nameBox(page)).toHaveValue('B3');
    await expect(selectedCells(page)).toHaveCount(1);

    await drag(page, cell(page, 'B3'), cell(page, 'D5'));
    await page.keyboard.type('tab');
    await page.keyboard.press('Tab');
    await expect(cell(page, 'B3')).toHaveText('tab');
    await expect(nameBox(page)).toHaveValue('C3');
    await expect(selectedCells(page)).toHaveCount(1);
  });

  test('Shift+arrows move the far edges, and the active cell stays', async ({ page }) => {
    await newSpreadsheet(page);
    await select(page, 'B2');
    await typeDown(page, ['b2']);
    await select(page, 'B2');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(nameBox(page)).toHaveValue('B2:D3');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(nameBox(page)).toHaveValue('B2:C3');
    // The far horizontal edge is row 3: up makes it row 2, then row 1, past the active cell.
    await page.keyboard.press('Shift+ArrowUp');
    await expect(nameBox(page)).toHaveValue('B2:C2');
    await page.keyboard.press('Shift+ArrowUp');
    await expect(nameBox(page)).toHaveValue('B1:C2');
    await expect(cellInput(page)).toHaveValue('b2');
  });

  test('Shift+arrows move the bottom and right edges when the active cell is inside the range', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await select(page, 'B3');
    await typeDown(page, ['active']);
    await select(page, 'B3');
    await page.keyboard.press('ControlOrMeta+a');
    await expect(nameBox(page)).toHaveValue('A1:XFD1048576');

    // B3 is on neither horizontal edge, nor either vertical edge.
    // So Up moves the bottom from 1048576 to 1048575, and Left moves the right from XFD to XFC.
    await page.keyboard.press('Shift+ArrowUp');
    await expect(nameBox(page)).toHaveValue('A1:XFD1048575');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(nameBox(page)).toHaveValue('A1:XFC1048575');
    await expect(cellInput(page)).toHaveValue('active');
  });

  test('Ctrl+Shift+Down finds the next data edge in the active column, starting at the far edge', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await select(page, 'B2');
    await typeDown(page, ['anchor', '', 'b4', 'b5']);
    await drag(page, cell(page, 'B2'), cell(page, 'D4'));
    await expect(nameBox(page)).toHaveValue('B2:D4');
    // The far edge meets column B at B4. B4 and B5 are filled; B6 is empty.
    // Starting at B2 instead would land at B4; starting at D4 would go to the sheet's end.
    await page.keyboard.press('ControlOrMeta+Shift+ArrowDown');
    await expect(nameBox(page)).toHaveValue('B2:D5');
    await expect(cellInput(page)).toHaveValue('anchor');
  });

  for (const { key, active, resized, excluded } of [
    { key: 'ArrowUp', active: 'B3', resized: 'A1:XFD3', excluded: 'B4' },
    { key: 'ArrowLeft', active: 'C3', resized: 'A1:C1048576', excluded: 'D3' },
  ]) {
    test(`Ctrl+Shift+${key} re-anchors the opposite edge when it jumps past the active cell`, async ({
      page,
    }) => {
      await newSpreadsheet(page);
      await select(page, active);
      await page.keyboard.press('ControlOrMeta+a');
      await expect(nameBox(page)).toHaveValue('A1:XFD1048576');

      // On the empty sheet Ctrl+Shift+Up moves row 1048576 to row 1, so the other edge becomes
      // active row 3. Ctrl+Shift+Left moves XFD to A, so the other edge becomes active column C.
      await page.keyboard.press(`ControlOrMeta+Shift+${key}`);
      await expect(nameBox(page)).toHaveValue(resized);
      await expect(cell(page, active)).toHaveAttribute('aria-selected', 'true');
      await expect(cell(page, excluded)).toHaveAttribute('aria-selected', 'false');
      await typeDown(page, ['still active']);
      await expect(cell(page, active)).toHaveText('still active');
    });
  }

  test('Ctrl+arrows move to the data edge, as Sheets does', async ({ page }) => {
    await newSpreadsheet(page);
    // A1:A5 hold something, A6 and A7 do not, A8 does, A9 does not, A10 does.
    await typeDown(page, ['1', '2', '3', '4', '5', '', '', '8', '', '10']);
    await select(page, 'A1');

    const steps: [string, string][] = [
      // A1 and A2 hold something: to the end of the run, A5.
      ['ControlOrMeta+ArrowDown', 'A5'],
      // A6 is empty: to the first that holds something, A8.
      ['ControlOrMeta+ArrowDown', 'A8'],
      // A9 is empty: to A10.
      ['ControlOrMeta+ArrowDown', 'A10'],
      // Nothing below: to the sheet's edge.
      ['ControlOrMeta+ArrowDown', 'A1048576'],
      // Up from A1048576, empty, to the first that holds something: A10.
      ['ControlOrMeta+ArrowUp', 'A10'],
      // Nothing to the right of A10: to column XFD.
      ['ControlOrMeta+ArrowRight', 'XFD10'],
      ['ControlOrMeta+ArrowLeft', 'A10'],
    ];
    for (const [key, to] of steps) {
      await page.keyboard.press(key);
      await expect(nameBox(page), key).toHaveValue(to);
    }

    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.press('ControlOrMeta+Shift+ArrowDown');
    await expect(nameBox(page)).toHaveValue('A1:A5');
  });

  test('Home, Ctrl+Home and Ctrl+End', async ({ page }) => {
    await newSpreadsheet(page);
    await select(page, 'B2');
    await page.keyboard.press('ControlOrMeta+End');
    // Nothing holds anything yet.
    await expect(nameBox(page)).toHaveValue('A1');
    await select(page, 'C2');
    await typeDown(page, ['c2']);
    await select(page, 'A7');
    await typeDown(page, ['a7']);
    await select(page, 'D4');
    await page.keyboard.press('Home');
    await expect(nameBox(page)).toHaveValue('A4');
    // The last row holding something is 7, the last column C.
    await page.keyboard.press('ControlOrMeta+End');
    await expect(nameBox(page)).toHaveValue('C7');
    await page.keyboard.press('ControlOrMeta+Home');
    await expect(nameBox(page)).toHaveValue('A1');
  });

  test('Page Down and Page Up move the active cell and the first wholly visible row by the visible row count', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await select(page, 'A4');
    await expectFirstWholeRow(page, 1);
    const down = await wholeRowsInView(page, 4);
    expect(down).toBeGreaterThan(4);
    await page.keyboard.press('PageDown');
    // From A4 and first whole row 1, both advance by the same N rows.
    const activeAfterDown = 4 + down;
    const firstAfterDown = 1 + down;
    await expect(nameBox(page)).toHaveValue(`A${activeAfterDown}`);
    await expect(cell(page, `A${activeAfterDown}`)).toBeInViewport({ ratio: 1 });
    await expectFirstWholeRow(page, firstAfterDown);

    // Count again before the reverse key; the rule is based on whole rows, not a pixel offset.
    const up = await wholeRowsInView(page, activeAfterDown);
    const activeAfterUp = Math.max(1, activeAfterDown - up);
    await page.keyboard.press('PageUp');
    await expect(nameBox(page)).toHaveValue(`A${activeAfterUp}`);
    await expectFirstWholeRow(page, Math.max(1, firstAfterDown - up));
    await page.keyboard.press('PageUp');
    await expect(nameBox(page)).toHaveValue('A1');
    await expectFirstWholeRow(page, 1);
    await page.keyboard.press('PageUp');
    await expect(nameBox(page)).toHaveValue('A1');

    await endAtLastRow(page);
    // The last row is whole at the bottom; the first of N consecutive whole rows is 1048577 − N.
    const firstAtBottom = LAST_ROW + 1 - (await wholeRowsInView(page, LAST_ROW));
    await expect(cell(page, `A${LAST_ROW - 2}`)).toBeInViewport({ ratio: 1 });
    await select(page, `A${LAST_ROW - 2}`);
    await page.keyboard.press('PageDown');
    await expect(nameBox(page)).toHaveValue(`A${LAST_ROW}`);
    await expect(cell(page, `A${LAST_ROW}`)).toBeInViewport({ ratio: 1 });
    await expectFirstWholeRow(page, firstAtBottom);
  });

  test('Page Down counts rows rather than keeping a pixel position when the row heights differ', async ({
    page,
  }) => {
    await openLayout(page, { rowCount: 100, columnCount: 26 }, { rows: [{ row: 1, height: 200 }] });
    await select(page, 'A3');
    await expectFirstWholeRow(page, 1);
    const n = await wholeRowsInView(page, 3);
    expect(n).toBeGreaterThan(3);
    await page.keyboard.press('PageDown');
    // A3 moves to A(3 + N) and the page starts at row 1 + N. Row 2 is 200px high, but rows
    // 1 + N and 2 + N are both 21px, so A(3 + N) does not keep A3's old pixel position.
    const destination = `A${3 + n}`;
    await expect(nameBox(page)).toHaveValue(destination);
    await expect(cell(page, destination)).toBeInViewport({ ratio: 1 });
    await expectFirstWholeRow(page, 1 + n);
  });

  test('Page Down to an oversized row reveals its top instead of scrolling to its bottom', async ({
    page,
  }) => {
    // How many default rows are wholly in view: Page Down from A50 goes that many down.
    await newSpreadsheet(page);
    await scrollGrid(page, 40 * 20);
    await expect(cell(page, 'A50')).toBeInViewport({ ratio: 1 });
    const n = await wholeRowsInView(page, 50);
    const target = 50 + n;
    // The same, with that row 2,000px tall: it cannot fit in the view.
    await openLayout(
      page,
      { rowCount: 1000, columnCount: 26 },
      { rows: [{ row: target - 1, height: 2000 }] },
    );
    await scrollGrid(page, 40 * 20);
    await expect(cell(page, 'A50')).toBeInViewport({ ratio: 1 });
    await select(page, 'A50');
    expect(await wholeRowsInView(page, 50)).toBe(n);
    await page.keyboard.press('PageDown');
    await expect(nameBox(page)).toHaveValue(`A${target}`);
    await expect(async () => {
      const view = await bodyBounds(page, String(target), 'A');
      const active = await box(cell(page, `A${target}`));
      expect(active.height).toBeGreaterThan(view.bottom - view.top);
      expect(active.y).toBeGreaterThanOrEqual(view.top - 0.05);
      expect(active.y).toBeLessThan(view.bottom);
    }).toPass({ timeout: 5000 });
  });

  test('Ctrl+A, Shift+Space and Ctrl+Space', async ({ page }) => {
    await newSpreadsheet(page);
    await select(page, 'B3');
    await typeDown(page, ['b3']);
    await select(page, 'B3');

    await page.keyboard.press('ControlOrMeta+a');
    await expect(nameBox(page)).toHaveValue('A1:XFD1048576');
    await expect(cell(page, 'J20')).toHaveAttribute('aria-selected', 'true');
    await expect(cellInput(page)).toHaveValue('b3');

    await drag(page, cell(page, 'B3'), cell(page, 'D4'));
    await page.keyboard.press('Shift+Space');
    // The last range B3:D4 spans rows 3 and 4.
    await expect(nameBox(page)).toHaveValue('A3:XFD4');
    await expect(cellInput(page)).toHaveValue('b3');

    await drag(page, cell(page, 'B3'), cell(page, 'D4'));
    await page.keyboard.press('ControlOrMeta+Space');
    // The same range spans columns B through D.
    await expect(nameBox(page)).toHaveValue('B1:D1048576');
    await expect(cellInput(page)).toHaveValue('b3');
    // Neither started editing: B3 still holds what it did.
    await expect(cell(page, 'B3')).toHaveText('b3');
  });

  for (const key of ['Delete', 'Backspace']) {
    test(`${key} empties every cell of every range selected`, async ({ page }) => {
      await newSpreadsheet(page);
      await select(page, 'B2');
      await typeDown(page, ['b2', 'b3']);
      await select(page, 'D4');
      await typeDown(page, ['d4', 'd5']);

      await drag(page, cell(page, 'B2'), cell(page, 'B3'));
      await cell(page, 'D4').click({ modifiers: ['ControlOrMeta'] });
      await page.keyboard.press(key);
      await expect(cell(page, 'B2')).toHaveText('');
      await expect(cell(page, 'B3')).toHaveText('');
      await expect(cell(page, 'D4')).toHaveText('');
      await expect(cell(page, 'D5')).toHaveText('d5');
    });
  }

  test('a failed multi-range clear does not leave the workbook partially cleared', async ({
    page,
    context,
  }) => {
    await newSpreadsheet(page);
    await select(page, 'B2');
    await typeDown(page, ['b2', 'b3']);
    await select(page, 'D4');
    await typeDown(page, ['d4']);
    await failNextSave(page);

    await drag(page, cell(page, 'B2'), cell(page, 'B3'));
    await cell(page, 'D4').click({ modifiers: ['ControlOrMeta'] });
    await page.keyboard.press('Delete');
    await expect(saveStatus(page)).toHaveText('Not saved');

    // The clear is one change: a failed save must leave all three saved inputs intact.
    const reader = await context.newPage();
    await reader.goto(page.url());
    await expect(cell(reader, 'B2')).toHaveText('b2');
    await expect(cell(reader, 'B3')).toHaveText('b3');
    await expect(cell(reader, 'D4')).toHaveText('d4');

    // Reopen the last saved state and retry without the injected failure.
    await page.reload();
    await drag(page, cell(page, 'B2'), cell(page, 'B3'));
    await cell(page, 'D4').click({ modifiers: ['ControlOrMeta'] });
    await page.keyboard.press('Delete');
    await saved(page);
    await reader.reload();
    for (const address of ['B2', 'B3', 'D4']) await expect(cell(reader, address)).toBeEmpty();
  });

  test('moving keeps the active cell wholly in view, with no needless scroll', async ({ page }) => {
    await newSpreadsheet(page);
    const initialTop = await verticalOffset(page);
    await page.keyboard.press('ArrowDown');
    await expect(nameBox(page)).toHaveValue('A2');
    expect(await verticalOffset(page)).toBe(initialTop);

    // 40 moves from A1 reach A41, then 15 moves right reach P41.
    for (let i = 1; i < 40; i++) await page.keyboard.press('ArrowDown');
    await expect(nameBox(page)).toHaveValue('A41');
    await expect(cell(page, 'A41')).toBeInViewport({ ratio: 1 });
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
    await expect(nameBox(page)).toHaveValue('P41');
    await expect(cell(page, 'P41')).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('ControlOrMeta+Home');
    await expect(cell(page, 'A1')).toBeInViewport({ ratio: 1 });
  });

  test('moving to a cell larger than the view brings its top and left edges into view', async ({
    page,
  }) => {
    // Row 41 and column P (indices 40 and 15) make P41 a 2,000 × 2,000px cell.
    await openLayout(
      page,
      { rowCount: 1000, columnCount: 26 },
      {
        rows: [{ row: 40, height: 2000 }],
        columns: [{ col: 15, width: 2000 }],
      },
    );
    // Cross both viewport edges by ordinary moves; do not rely on name-box scrolling.
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
    await expect(nameBox(page)).toHaveValue('P41');
    await expect(async () => {
      const view = await bodyBounds(page, '41', 'P');
      const active = await box(cell(page, 'P41'));
      expect(active.height).toBeGreaterThan(view.bottom - view.top);
      expect(active.width).toBeGreaterThan(view.right - view.left);
      expect(active.y).toBeGreaterThanOrEqual(view.top - 0.5);
      expect(active.y).toBeLessThan(view.bottom);
      expect(active.x).toBeGreaterThanOrEqual(view.left - 0.5);
      expect(active.x).toBeLessThan(view.right);
    }).toPass({ timeout: 5000 });
  });
});

test.describe('[SHEETS-GRID-006] the name box', () => {
  test('a cell or range typed is selected, and the keyboard goes back to the cells', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await goTo(page, 'c5');
    await expect(nameBox(page)).toHaveValue('C5');
    await expect(selectedCells(page)).toHaveCount(1);
    await typeDown(page, ['z']);
    await expect(cell(page, 'C5')).toHaveText('z');

    await select(page, 'B2');
    await typeDown(page, ['b2']);
    // D4:B2 is B2:D4; its top-left, B2, is active.
    await goTo(page, 'D4:B2');
    await expect(nameBox(page)).toHaveValue('B2:D4');
    await expect(selectedCells(page)).toHaveCount(9);
    await expect(cellInput(page)).toHaveValue('b2');
    await select(page, 'A1');
    await goTo(page, 'B2:D4');
    await expect(nameBox(page)).toHaveValue('B2:D4');
    await expect(cellInput(page)).toHaveValue('b2');

    await goTo(page, 'B:B');
    await expect(nameBox(page)).toHaveValue('B1:B1048576');
    await goTo(page, '3:3');
    await expect(nameBox(page)).toHaveValue('A3:XFD3');

    await goTo(page, 'H900');
    await expect(nameBox(page)).toHaveValue('H900');
    await expect(cell(page, 'H900')).toBeInViewport({ ratio: 1 });
    // Anywhere on the sheet, to its last cell.
    await goTo(page, 'xfd1048576');
    await expect(nameBox(page)).toHaveValue('XFD1048576');
    await expect(cell(page, 'XFD1048576')).toBeInViewport({ ratio: 1 });
  });

  test('what is not a cell or range selects nothing; Escape leaves it as it was', async ({
    page,
  }) => {
    await newSpreadsheet(page);
    await select(page, 'B2');
    for (const wrong of ['hello', 'ZZZ0', 'A1048577', 'XFE1', 'Y999:XFE1001']) {
      await goTo(page, wrong);
      await expect(nameBox(page), wrong).toHaveValue('B2');
      await page.keyboard.press('ArrowRight');
      await expect(nameBox(page), wrong).toHaveValue('C2');
      await select(page, 'B2');
    }
    // The keyboard is back on the cells, B2 still selected.
    await typeDown(page, ['still b2']);
    await expect(cell(page, 'B2')).toHaveText('still b2');

    await nameBox(page).fill('F7');
    await nameBox(page).press('Escape');
    // B3 is active after the Enter above.
    await expect(nameBox(page)).toHaveValue('B3');
    await typeDown(page, ['b3']);
    await expect(cell(page, 'B3')).toHaveText('b3');
  });
});

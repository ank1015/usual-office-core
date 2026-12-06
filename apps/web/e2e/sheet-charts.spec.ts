import { openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
// Charts: inserted on the selection, drawn over the grid, selected, moved, resized, deleted and
// edited in the chart editor, as Google Sheets does them.

import { loadCoreNode } from '@usual-office/core/node';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { type ChartSpec, type Op, Workbook } from '@usual-office/core/sheets';

import { insertChart, redo } from './ribbon.ts';

loadCoreNode();

const SALES: Record<string, string> = {
  A1: 'Month',
  B1: 'Sales',
  C1: 'Costs',
  A2: 'Jan',
  B2: '10',
  C2: '4',
  A3: 'Feb',
  B3: '20',
  C3: '8',
  A4: 'Mar',
  B4: '15',
  C4: '6',
};

/** Opens a spreadsheet of these cells (and operations) on its first sheet, through Upload. */
async function open(
  page: Page,
  cells: Record<string, string> = SALES,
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
  await page.setViewportSize({ width: 1400, height: 860 });
  await openSheetFixture(page, workbook.toJson());
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  return sheet;
}

const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

/** A chart of the sales data, made by operation. */
function salesChart(sheet: string, spec: Partial<ChartSpec> = {}): Op {
  return {
    type: 'addChart',
    sheet,
    id: 'c1',
    spec: {
      kind: 'column',
      labels: { sheet, range: range(0, 0, 3, 0) },
      series: [
        { range: { sheet, range: range(0, 1, 3, 1) } },
        { range: { sheet, range: range(0, 2, 3, 2) } },
      ],
      header: true,
      ...spec,
    },
    anchor: { row: 1, col: 5, dx: 0, dy: 0 },
    width: 500,
    height: 320,
  };
}

const chart = (page: Page, name: string | RegExp = /^Chart(?: Title)?$/) =>
  page.getByRole('figure', { name, exact: true });
const marks = (page: Page, name?: string) => chart(page, name).getByRole('img');
const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Chart editor' });
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'Name box', exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

async function selectRange(page: Page, text: string) {
  await nameBox(page).fill(text);
  await nameBox(page).press('Enter');
}

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not shown');
  return found;
}

test('Insert chart makes a column chart of the selection, beside it, with the editor open', async ({
  page,
}) => {
  await open(page);
  await selectRange(page, 'A1:C4');
  await insertChart(page, 'A1');

  await expect(marks(page)).toHaveCount(6);
  await expect(marks(page).first()).toHaveAccessibleName('Jan, Sales: 10');
  const legend = chart(page).getByRole('list', { name: 'Legend' });
  await expect(legend.getByRole('listitem')).toHaveText(['Sales', 'Costs']);
  await expect(sidebar(page)).toBeVisible();
  await expect(sidebar(page).getByRole('combobox', { name: 'Chart type' })).toHaveValue('column');
  await expect(sidebar(page).getByRole('textbox', { name: 'Data range' })).toHaveValue('A1:C4');
  await expect(sidebar(page).getByRole('textbox', { name: 'X-axis range' })).toHaveValue('A1:A4');
  await expect(sidebar(page).getByRole('checkbox', { name: 'Use row 1 as headers' })).toBeChecked();
  await expect(
    sidebar(page).getByRole('checkbox', { name: 'Use column A as labels' }),
  ).toBeChecked();
  // Beside the data: right of column C, level with its top.
  const c1 = await box(cell(page, 'C1'));
  const frame = await box(chart(page));
  expect(frame.x).toBeGreaterThan(c1.x + c1.width);
  expect(Math.abs(frame.y - c1.y)).toBeLessThan(2);

  // Clicking a cell deselects the chart and closes its editor.
  await cell(page, 'A8').click();
  await expect(sidebar(page)).toBeHidden();

  await saved(page);
  await page.reload();
  await expect(marks(page)).toHaveCount(6);
});

test('one cell selected charts the data around it; dates make a line chart', async ({ page }) => {
  await open(
    page,
    {
      B2: 'Day',
      C2: 'Visits',
      B3: '2027-01-01',
      C3: '5',
      B4: '2027-01-02',
      C4: '9',
      B5: '2027-01-03',
      C5: '7',
    },
    (sheet) => [{ type: 'setColumnWidth', sheet, start: 1, end: 1, width: 100 }],
  );
  await cell(page, 'C4').click();
  await insertChart(page, 'C4');
  await expect(sidebar(page).getByRole('combobox', { name: 'Chart type' })).toHaveValue('line');
  await expect(sidebar(page).getByRole('textbox', { name: 'Data range' })).toHaveValue('B2:C5');
  await expect(marks(page)).toHaveCount(3);
  // The labels are shown as their cells show them.
  await expect(cell(page, 'B3')).toHaveText('2027-01-01');
  await expect(marks(page).first()).toHaveAccessibleName('2027-01-01, Visits: 5');
});

test('each type draws a mark per value', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet)]);
  await chart(page).click();
  await chart(page).dblclick();
  const type = sidebar(page).getByRole('combobox', { name: 'Chart type' });
  const expected: [string, number][] = [
    ['column', 6],
    ['column-stacked', 6],
    ['column-percent', 6],
    ['bar', 6],
    ['bar-stacked', 6],
    ['line', 6],
    ['area', 6],
    ['area-percent', 6],
    // A pie and a doughnut draw the first series: a slice per label.
    ['pie', 3],
    ['doughnut', 3],
    ['combo', 6],
  ];
  for (const [kind, count] of expected) {
    await type.selectOption(kind);
    await expect(marks(page)).toHaveCount(count);
  }
  await expect(marks(page).first()).toHaveAccessibleName('Jan, Sales: 10');
});

test('a scatter chart draws a point per pair of numbers, on two value axes', async ({ page }) => {
  await open(page, { A1: '1', B1: '5', A2: '2', B2: '7', A3: '4', B3: '9', A4: '8' });
  await selectRange(page, 'A1:B4');
  await insertChart(page, 'A1');
  await expect(sidebar(page).getByRole('combobox', { name: 'Chart type' })).toHaveValue('scatter');
  // A4 has no y: no point.
  await expect(marks(page)).toHaveCount(3);
  await expect(marks(page).last()).toHaveAccessibleName('4, Series 1: 9');
});

test('a chart follows its data, and says when it has none', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet)]);
  await expect(marks(page).first()).toHaveAccessibleName('Jan, Sales: 10');
  await cell(page, 'B2').click();
  await page.keyboard.type('30\n');
  await expect(marks(page).first()).toHaveAccessibleName('Jan, Sales: 30');
  await selectRange(page, 'B2:C4');
  await page.keyboard.press('Delete');
  await expect(marks(page)).toHaveCount(0);
  await expect(chart(page)).toContainText('No data');
});

test('the chart editor edits the chart, each change undone as one', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet)]);
  await chart(page).dblclick();
  await sidebar(page).getByRole('tab', { name: 'Customize' }).click();
  await sidebar(page).getByRole('button', { name: 'Chart & axis titles' }).click();
  const title = sidebar(page).getByRole('textbox', { name: 'Title text' });
  await title.fill('Sales by month');
  await title.press('Enter');
  await expect(chart(page, 'Sales by month')).toContainText('Sales by month');

  await sidebar(page).getByRole('button', { name: 'Legend' }).click();
  await sidebar(page).getByRole('combobox', { name: 'Legend position' }).selectOption('none');
  await expect(chart(page, 'Sales by month').getByRole('list', { name: 'Legend' })).toHaveCount(0);

  await sidebar(page).getByRole('button', { name: 'Series', exact: true }).click();
  await sidebar(page).getByRole('button', { name: 'Series color' }).click();
  await page
    .getByRole('dialog', { name: 'Series color' })
    .getByRole('button', { name: '#ff0000' })
    .click();
  await expect(marks(page, 'Sales by month').first()).toHaveAttribute('fill', '#ff0000');

  await sidebar(page).getByRole('tab', { name: 'Setup' }).click();
  await sidebar(page).getByRole('checkbox', { name: 'Switch rows / columns' }).check();
  await expect(marks(page, 'Sales by month').first()).toHaveAccessibleName('Sales, Jan: 10');
  await sidebar(page).getByRole('button', { name: 'Remove Jan' }).click();
  await expect(marks(page, 'Sales by month')).toHaveCount(4);

  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect(marks(page, 'Sales by month')).toHaveCount(6);
  await undo.click();
  await expect(marks(page, 'Sales by month').first()).toHaveAccessibleName('Jan, Sales: 10');
  await undo.click();
  await expect(marks(page, 'Sales by month').first()).not.toHaveAttribute('fill', '#ff0000');
  await undo.click();
  await expect(chart(page, 'Sales by month').getByRole('list', { name: 'Legend' })).toHaveCount(1);
  await undo.click();
  await expect(chart(page)).toBeVisible();

  await redo(page);
  await saved(page);
  await page.reload();
  await expect(chart(page, 'Sales by month')).toBeVisible();
});

test('the data range and series are typed in the editor', async ({ page }) => {
  await open(page, { ...SALES, D1: 'Profit', D2: '6', D3: '12', D4: '9' }, (sheet) => [
    salesChart(sheet),
  ]);
  await chart(page).dblclick();
  const dataRange = sidebar(page).getByRole('textbox', { name: 'Data range' });
  await dataRange.fill('A1:D4');
  await dataRange.press('Enter');
  await expect(marks(page)).toHaveCount(9);
  await expect(
    sidebar(page).getByRole('list', { name: 'Series' }).getByRole('listitem'),
  ).toHaveCount(3);
  await sidebar(page).getByRole('checkbox', { name: 'Use column A as labels' }).uncheck();
  await expect(sidebar(page).getByRole('button', { name: 'Add X-axis' })).toBeVisible();
  await sidebar(page).getByRole('button', { name: 'Remove Month' }).click();
  await expect(marks(page)).toHaveCount(9);
  const add = sidebar(page).getByRole('textbox', { name: 'Add series' });
  await add.fill('A1:A4');
  await add.press('Enter');
  // A column of text has no values to draw.
  await expect(
    sidebar(page).getByRole('list', { name: 'Series' }).getByRole('listitem'),
  ).toHaveCount(4);
  await expect(marks(page)).toHaveCount(9);
});

test('a chart is moved and resized by dragging, and kept', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet)]);
  const start = await box(chart(page));
  await page.mouse.move(start.x + 200, start.y + 150);
  await page.mouse.down();
  await page.mouse.move(start.x + 260, start.y + 190, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const b = await box(chart(page));
      return [Math.round(b.x - start.x), Math.round(b.y - start.y)];
    })
    .toEqual([60, 40]);

  const corner = chart(page).getByRole('button', { name: 'Resize chart from the bottom right' });
  const c = await box(corner);
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2 + 100, c.y + c.height / 2 + 50, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const b = await box(chart(page));
      return [Math.round(b.width), Math.round(b.height)];
    })
    .toEqual([600, 370]);

  await saved(page);
  await page.reload();
  const kept = await box(chart(page));
  expect([Math.round(kept.x - start.x), Math.round(kept.y - start.y)]).toEqual([60, 40]);
  expect([Math.round(kept.width), Math.round(kept.height)]).toEqual([600, 370]);
});

test('with rows frozen, a chart is drawn whole and new charts go below the frozen rows', async ({
  page,
}) => {
  const rows: Record<string, string> = { A1: 'Report', A2: 'Q1' };
  const shifted = Object.fromEntries(
    Object.entries(SALES).map(([at, v]) => [`${at[0]}${Number(at.slice(1)) + 2}`, v]),
  );
  await open(page, { ...rows, ...shifted, D3: 'Difference' }, (sheet) => [
    { type: 'freeze', sheet, rows: 3, columns: 0 },
    // One made before, anchored in the frozen rows: it stays put while the rest scrolls.
    {
      ...salesChart(sheet, {
        labels: { sheet, range: range(2, 0, 5, 0) },
        series: [{ range: { sheet, range: range(2, 1, 5, 1) } }],
      }),
      anchor: { row: 1, col: 6, dx: 0, dy: 0 },
    },
  ]);
  const frozenChart = chart(page);
  const pinned = await box(frozenChart);
  expect(Math.round(pinned.height)).toBe(320);
  // Drawn whole over the scrolling cells, not cut at the frozen rows' edge.
  await expect(marks(page)).toHaveCount(3);
  await expect(marks(page).last()).toBeInViewport({ ratio: 0.9 });
  const grid = page.getByRole('grid', { name: 'Sheet' });
  await grid.evaluate((el) => el.scrollBy(0, 200));
  await expect.poll(async () => Math.round((await box(frozenChart)).y)).toBe(Math.round(pinned.y));

  await grid.evaluate((el) => el.scrollTo(0, 0));
  await selectRange(page, 'A3:C6');
  await insertChart(page, 'A3');
  const inserted = page.getByRole('figure', { name: 'Chart' }).nth(1);
  const a4 = await box(cell(page, 'A4'));
  const frame = await box(inserted);
  // Level with the first row below the frozen ones, its whole height shown.
  expect(Math.abs(frame.y - a4.y)).toBeLessThan(2);
  expect(Math.round(frame.height)).toBe(371);
  // The header next to the data is not covered.
  await expect(cell(page, 'D3')).toHaveText('Difference');
  const d3 = await box(cell(page, 'D3'));
  expect(frame.y).toBeGreaterThanOrEqual(d3.y + d3.height - 1);
});

test('inserting a chart scrolls it into view', async ({ page }) => {
  const far: Record<string, string> = {
    M60: 'Month',
    N60: 'Sales',
    M61: 'Jan',
    N61: '3',
    M62: 'Feb',
    N62: '4',
  };
  await open(page, far);
  await selectRange(page, 'M60:N62');
  await insertChart(page, 'M60');
  await expect(marks(page)).toHaveCount(2);
  await expect(chart(page)).toBeInViewport();
});

test('a chart scrolls with its cells and is drawn at the zoom', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet)]);
  const f2 = await box(cell(page, 'F2'));
  const before = await box(chart(page));
  expect(Math.round(before.x)).toBe(Math.round(f2.x));
  expect(Math.round(before.y)).toBe(Math.round(f2.y));
  await page.getByRole('grid', { name: 'Sheet' }).evaluate((el) => el.scrollBy(0, 42));
  await expect
    .poll(async () => Math.round((await box(chart(page))).y))
    .toBe(Math.round(before.y - 42));

  await page.getByRole('button', { name: 'Zoom', exact: true }).click();
  await page.getByRole('menuitem', { name: '150%' }).click();
  await expect.poll(async () => Math.round((await box(chart(page))).width)).toBe(750);
  // Dragged at 150%, it moves by the pointer's travel on the screen.
  const at = await box(chart(page));
  await page.mouse.move(at.x + 100, at.y + 100);
  await page.mouse.down();
  await page.mouse.move(at.x + 130, at.y + 160, { steps: 3 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const b = await box(chart(page));
      return [Math.round(b.x - at.x), Math.round(b.y - at.y)];
    })
    .toEqual([30, 60]);
});

test('Delete removes the selected chart; its menu deletes and downloads it', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet, { title: 'Sales' })]);
  await chart(page, 'Sales').click();
  await page.keyboard.press('Delete');
  await expect(chart(page, 'Sales')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(chart(page, 'Sales')).toBeVisible();

  await chart(page, 'Sales').click();
  await chart(page, 'Sales').getByRole('button', { name: 'Chart menu' }).click();
  const menu = page.getByRole('menu', { name: 'Chart actions' });
  const svg = page.waitForEvent('download');
  await menu.getByRole('menuitem', { name: 'Download as SVG' }).click();
  expect((await svg).suggestedFilename()).toBe('Sales.svg');

  await chart(page, 'Sales').getByRole('button', { name: 'Chart menu' }).click();
  const png = page.waitForEvent('download');
  await menu.getByRole('menuitem', { name: 'Download as PNG' }).click();
  expect((await png).suggestedFilename()).toBe('Sales.png');

  await chart(page, 'Sales').getByRole('button', { name: 'Chart menu' }).click();
  await menu.getByRole('menuitem', { name: 'Format' }).click();
  const pane = page.getByRole('complementary', { name: 'Chart', exact: true });
  await expect(pane).toBeVisible();

  await chart(page, 'Sales').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(chart(page, 'Sales')).toHaveCount(0);
  await expect(pane).toBeHidden();
  await saved(page);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await expect(chart(page, 'Sales')).toHaveCount(0);
});

test('hovering a mark shows its value', async ({ page }) => {
  await open(page, { ...SALES, B2: '1200' }, (sheet) => [
    {
      type: 'setFormat',
      sheet,
      range: range(1, 1, 3, 1),
      format: { numberFormat: { kind: 'currency' } },
    },
    salesChart(sheet),
  ]);
  await marks(page).first().hover();
  const tip = chart(page).getByRole('tooltip');
  await expect(tip).toContainText('Jan');
  await expect(tip).toContainText('Sales: $1,200.00');
});

/** Opens a section of the Customize tab. */
async function customize(page: Page, section: string) {
  await sidebar(page).getByRole('tab', { name: 'Customize' }).click();
  await sidebar(page).getByRole('button', { name: section, exact: true }).click();
}

test('Customize sets the style, data labels and a trendline, kept on reload', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet)]);
  await chart(page).dblclick();
  await customize(page, 'Chart style');
  await sidebar(page).getByRole('combobox', { name: 'Font' }).selectOption('Georgia');
  await expect(chart(page).locator('svg[role="group"]')).toHaveAttribute('font-family', /Georgia/);
  await sidebar(page).getByRole('button', { name: 'Chart border color' }).click();
  await page
    .getByRole('dialog', { name: 'Chart border color' })
    .getByRole('button', { name: '#999999' })
    .click();

  await sidebar(page).getByRole('button', { name: 'Series', exact: true }).click();
  await sidebar(page).getByRole('checkbox', { name: 'Data labels' }).check();
  await expect(chart(page)).toContainText('20');
  await sidebar(page)
    .getByRole('combobox', { name: 'Data label number format' })
    .selectOption('currency');
  await expect(chart(page)).toContainText('$20.00');
  await sidebar(page).getByRole('checkbox', { name: 'Trendline' }).check();
  await expect(chart(page).getByRole('img', { name: 'Sales trendline' })).toBeVisible();
  await sidebar(page)
    .getByRole('combobox', { name: 'Trendline type' })
    .selectOption('movingAverage');
  await expect(chart(page).getByRole('img', { name: 'Sales trendline' })).toBeVisible();

  // Each change is undone as one.
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(chart(page).getByRole('img', { name: 'Sales trendline' })).toHaveCount(0);
  await redo(page);
  await saved(page);
  await page.reload();
  await expect(chart(page).getByRole('img', { name: 'Sales trendline' })).toBeVisible();
  await expect(chart(page)).toContainText('$20.00');
  await expect(chart(page).locator('svg[role="group"]')).toHaveAttribute('font-family', /Georgia/);
});

test('the axes: their ends, log scale, format, order, labels, gridlines and ticks', async ({
  page,
}) => {
  await open(page, SALES, (sheet) => [salesChart(sheet, { kind: 'line' })]);
  await chart(page).dblclick();
  await customize(page, 'Vertical axis');
  const max = sidebar(page).getByRole('textbox', { name: 'Vertical axis maximum' });
  await max.fill('60');
  await max.press('Enter');
  await expect(chart(page)).toContainText('60');
  await sidebar(page)
    .getByRole('combobox', { name: 'Vertical axis number format' })
    .selectOption('percent');
  await expect(chart(page)).toContainText('6000.00%');
  await sidebar(page).getByRole('checkbox', { name: 'Vertical axis: log scale' }).check();
  await expect(chart(page)).toContainText('1000.00%');
  await expect(chart(page)).not.toContainText('6000.00%');

  await sidebar(page).getByRole('button', { name: 'Horizontal axis', exact: true }).click();
  const first = async () => (await marks(page).first().boundingBox())?.x ?? 0;
  const before = await first();
  await sidebar(page).getByRole('checkbox', { name: 'Reverse horizontal axis order' }).check();
  await expect.poll(async () => (await first()) > before + 100).toBe(true);
  await sidebar(page).getByRole('checkbox', { name: 'Show horizontal axis labels' }).uncheck();
  await expect(chart(page)).not.toContainText('Jan');

  await sidebar(page).getByRole('button', { name: 'Gridlines and ticks' }).click();
  const lines = () => chart(page).locator('line').count();
  const plain = await lines();
  await sidebar(page).getByRole('checkbox', { name: 'Minor gridlines' }).check();
  await sidebar(page).getByRole('checkbox', { name: 'Major ticks' }).check();
  await expect.poll(lines).toBeGreaterThan(plain);
  await sidebar(page).getByRole('checkbox', { name: 'Major gridlines' }).uncheck();
  await expect(sidebar(page).getByRole('checkbox', { name: 'Major gridlines' })).not.toBeChecked();

  // An end that is not a number changes nothing.
  const min = sidebar(page).getByRole('textbox', { name: 'Vertical axis minimum' });
  await min.fill('lots');
  await min.press('Enter');
  await expect(page.getByRole('alert')).toContainText('"lots" is not a number.');
});

test('a pie has a hole and its slices are labelled as chosen; points have shapes', async ({
  page,
}) => {
  await open(page, SALES, (sheet) => [salesChart(sheet, { kind: 'pie' })]);
  await chart(page).dblclick();
  await expect(chart(page)).toContainText('22.2%');
  await customize(page, 'Pie chart');
  await sidebar(page).getByRole('combobox', { name: 'Slice label' }).selectOption('label');
  await expect(chart(page)).toContainText('Feb');
  await expect(chart(page)).not.toContainText('22.2%');
  const slice = marks(page).first();
  const solid = await slice.getAttribute('d');
  await sidebar(page).getByRole('combobox', { name: 'Donut hole' }).selectOption('50');
  await expect.poll(() => slice.getAttribute('d')).not.toBe(solid);

  await sidebar(page).getByRole('tab', { name: 'Setup' }).click();
  await sidebar(page).getByRole('combobox', { name: 'Chart type' }).selectOption('line');
  await sidebar(page).getByRole('tab', { name: 'Customize' }).click();
  await sidebar(page).getByRole('button', { name: 'Series', exact: true }).click();
  await sidebar(page).getByRole('combobox', { name: 'Point size' }).selectOption('10');
  await sidebar(page).getByRole('combobox', { name: 'Point shape' }).selectOption('square');
  await sidebar(page).getByRole('combobox', { name: 'Line thickness' }).selectOption('8');
  await expect(chart(page).locator('path[stroke-width="8"]')).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(chart(page).locator('path[stroke-width="8"]')).toHaveCount(1);
  await expect(marks(page)).toHaveCount(6);
});

test('new charts use Office defaults and cascade next to their source', async ({ page }) => {
  await open(page);
  await selectRange(page, 'A1:C4');
  await insertChart(page, 'A1');
  const figures = page.getByRole('figure', { name: 'Chart Title', exact: true });
  const first = figures.first();
  await expect(first.locator('svg text').filter({ hasText: /^Chart Title$/ })).toBeVisible();
  const mark = first.getByRole('img').first();
  await expect(mark).toHaveAttribute('fill', '#4472c4');
  const legend = await box(first.getByRole('list', { name: 'Legend' }));
  expect(legend.y).toBeGreaterThan((await box(mark)).y);
  await page.keyboard.press('Escape');
  await selectRange(page, 'A1:C4');
  await insertChart(page, 'A1');
  await expect(figures).toHaveCount(2);
  const second = await box(figures.last());
  const initial = await box(first);
  expect(second.x).toBeGreaterThan(initial.x);
  expect(second.y).toBeGreaterThan(initial.y);
});

test('charted objects nudge without moving the selection and can move to another sheet', async ({
  page,
}) => {
  await open(page, SALES, (sheet) => [salesChart(sheet, { title: 'Sales' })]);
  const figure = chart(page, 'Sales');
  const start = await box(figure);
  await figure.click();
  await expect(page.locator('.grid-stage')).toHaveAttribute('data-chart-selected', '');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => Math.round((await box(figure)).x)).toBe(Math.round(start.x) + 1);
  await expect(nameBox(page)).toHaveValue('Chart 1');
  await expect(nameBox(page)).toHaveAttribute('title', 'A1');

  await figure.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Chart actions' });
  await menu.getByRole('menuitem', { name: 'Alt Text…', exact: true }).click();
  const alt = page.getByRole('dialog', { name: 'Alt Text' });
  await alt.getByRole('textbox', { name: 'Description' }).fill('Sales by month');
  await alt.getByRole('button', { name: 'OK' }).click();
  await expect(figure).toHaveAccessibleDescription('Sales by month');

  await figure.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Move Chart…', exact: true }).click();
  const move = page.getByRole('dialog', { name: 'Move Chart' });
  await move.getByRole('combobox', { name: 'To sheet' }).click();
  await page.getByRole('option', { name: 'New sheet', exact: true }).click();
  await move.getByRole('textbox', { name: 'Sheet name' }).fill('Sales chart');
  await move.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('tab', { name: 'Sales chart', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(figure).toHaveAccessibleDescription('Sales by month');
  await expect(figure.getByRole('img')).toHaveCount(6);
  await page.getByRole('tab', { name: 'Sheet1', exact: true }).click();
  await expect(figure).toHaveCount(0);
  await page.getByRole('tab', { name: 'Sales chart', exact: true }).click();
  await figure.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Move Chart…', exact: true }).click();
  await move.getByRole('combobox', { name: 'To sheet' }).click();
  await page.getByRole('option', { name: 'Sheet1', exact: true }).click();
  await move.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('tab', { name: 'Sheet1', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(figure.getByRole('img')).toHaveCount(6);
});

test('chart Customize formats the title, data table, scale and series names', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet, { title: 'Sales' })]);
  const figure = chart(page, 'Sales');
  await figure.click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Chart actions' })
    .getByRole('menuitem', { name: 'Format', exact: true })
    .click();
  const pane = page.getByRole('complementary', { name: 'Chart', exact: true });
  await expect(pane.getByRole('tab', { name: 'Format' })).toHaveAttribute('aria-selected', 'true');
  await pane.getByRole('button', { name: 'Chart style', exact: true }).click();
  await pane.getByRole('checkbox', { name: 'Data Table' }).check();
  await expect(figure.getByRole('table', { name: 'Chart data table' })).toBeVisible();
  await pane.getByRole('button', { name: 'Chart Title', exact: true }).click();
  await pane.getByRole('combobox', { name: 'Chart title position' }).selectOption('overlay');
  const fontSize = pane.getByRole('textbox', { name: 'Chart title font size' });
  await fontSize.fill('24');
  await fontSize.press('Enter');
  await expect(
    figure
      .locator('svg text')
      .filter({ hasText: /^Sales$/ })
      .last(),
  ).toHaveAttribute('font-size', '24');
  await pane.getByRole('button', { name: 'Series "Sales"', exact: true }).click();
  const name = pane.getByRole('textbox', { name: 'Series Name' });
  await name.fill('Revenue');
  await name.press('Enter');
  await expect(figure.getByRole('listitem', { name: 'Revenue' })).toBeVisible();
  await pane.getByRole('button', { name: 'Vertical Axis', exact: true }).click();
  const majorUnit = pane.getByRole('textbox', { name: 'Vertical axis major units' });
  await majorUnit.fill('7');
  await majorUnit.press('Enter');
  await expect(figure.locator('svg text').filter({ hasText: /^7$/ }).first()).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(figure.getByRole('table', { name: 'Chart data table' })).toBeVisible();
  await expect(figure.getByRole('listitem', { name: 'Revenue' })).toBeVisible();
});

test('specialty charts draw their labels, legend or connectors', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet, { title: 'Sales' })]);
  await chart(page, 'Sales').dblclick();
  await sidebar(page).getByRole('combobox', { name: 'Chart type' }).selectOption('waterfall');
  const figure = chart(page, 'Sales');
  await expect(figure.getByRole('list', { name: 'Legend' }).getByRole('listitem')).toHaveText([
    'Increase',
    'Decrease',
    'Total',
  ]);
  await expect(figure.locator('[data-waterfall-connector]')).toHaveCount(2);
  await expect(figure.locator('svg text').filter({ hasText: /^Jan$/ })).toBeVisible();
  const type = sidebar(page).getByRole('combobox', { name: 'Chart type' });
  await type.selectOption('radar');
  await expect(figure.getByRole('listitem', { name: 'Costs' })).toBeVisible();
  await expect(figure.locator('svg text').filter({ hasText: /^Jan$/ })).toBeVisible();
  await type.selectOption('funnel');
  await expect(figure.locator('svg text').filter({ hasText: /^Jan$/ })).toBeVisible();
  await expect(figure.locator('svg text').filter({ hasText: /^10$/ })).toBeVisible();
  await type.selectOption('treemap');
  await expect(figure.locator('svg text').filter({ hasText: /^Jan$/ }).first()).toBeVisible();
});

test('copying and pasting a chart keeps its source', async ({ page }) => {
  await open(page, SALES, (sheet) => [salesChart(sheet, { title: 'Sales' })]);
  const menu = page.getByRole('menu', { name: 'Chart actions' });
  const figures = page.getByRole('figure', { name: 'Sales', exact: true });
  await figures.first().click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Copy', exact: true }).click();
  await figures.first().click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Paste', exact: true }).click();
  await expect(figures).toHaveCount(2);
  await expect(figures.last().getByRole('img')).toHaveCount(6);
});

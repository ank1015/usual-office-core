import { openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
// SHEETS-OBJECTS-005: a sheet's charts, shapes, pictures and ink are in one stacking order, as
// Excel's are. Bring Forward, Send Backward, Bring to Front and Send to Back, from the ribbon's
// Arrange group or an object's menu, move an object past every other kind; what is drawn on top
// is what a click there takes; the order is kept on reload and in an xlsx file.

import { loadCoreNode } from '@usual-office/core/node';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { type Op, Workbook } from '@usual-office/core/sheets';

loadCoreNode();

const CELLS: Record<string, string> = {
  A1: 'Month',
  B1: 'Sales',
  A2: 'Jan',
  B2: '10',
  A3: 'Feb',
  B3: '20',
};

const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

/** A column chart of the cells, at C2. */
function chartOp(sheet: string): Op {
  return {
    type: 'addChart',
    sheet,
    id: 'c1',
    spec: {
      kind: 'column',
      title: 'Sales',
      labels: { sheet, range: range(0, 0, 2, 0) },
      series: [{ range: { sheet, range: range(0, 1, 2, 1) } }],
      header: true,
    },
    anchor: { row: 1, col: 2, dx: 0, dy: 0 },
    width: 300,
    height: 200,
  };
}

/** A drawing over E4, 200 by 120: across the chart's right edge. */
function drawingOp(sheet: string, id: string, name: string, content: object): Op {
  return {
    type: 'setDrawing',
    sheet,
    drawing: {
      id,
      placement: {
        type: 'overCells',
        anchor: { row: 3, col: 4, dx: 0, dy: 0 },
        width: 200,
        height: 120,
      },
      content,
      details: { name },
    },
  } as Op;
}

async function open(page: Page, more: (sheet: string) => Op[]) {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  for (const [address, input] of Object.entries(CELLS)) {
    const col = address.charCodeAt(0) - 65;
    const row = Number(address.slice(1)) - 1;
    workbook.apply({ type: 'setCell', sheet, row, col, input });
  }
  for (const op of more(sheet)) workbook.apply(op);
  await page.setViewportSize({ width: 1512, height: 806 });
  await openSheetFixture(page, workbook.toJson());
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const chart = (page: Page) => page.getByRole('figure', { name: 'Sales', exact: true });
const drawing = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const menu = (page: Page, name: string | RegExp) =>
  page.getByRole('menu', { name, exact: typeof name === 'string' });

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not shown');
  return found;
}

/** The middle of where two objects overlap. */
async function overlap(a: Locator, b: Locator): Promise<[number, number]> {
  const [p, q] = [await box(a), await box(b)];
  const left = Math.max(p.x, q.x);
  const right = Math.min(p.x + p.width, q.x + q.width);
  const top = Math.max(p.y, q.y);
  const bottom = Math.min(p.y + p.height, q.y + q.height);
  expect(right - left).toBeGreaterThan(8);
  expect(bottom - top).toBeGreaterThan(8);
  return [(left + right) / 2, (top + bottom) / 2];
}

/** A point of an object that no other object covers: near its left or right edge, half way down. */
async function own(locator: Locator, side: 'left' | 'right' = 'right'): Promise<[number, number]> {
  const found = await box(locator);
  return [side === 'left' ? found.x + 6 : found.x + found.width - 6, found.y + found.height / 2];
}

/** The object the browser finds at a point: the one drawn on top there. */
function topAt(page: Page, [x, y]: [number, number]) {
  return page.evaluate(
    ([px, py]) =>
      document
        .elementFromPoint(px, py)
        ?.closest('.chart-frame, .insert-drawing')
        ?.getAttribute('aria-label') ?? null,
    [x, y] as const,
  );
}

/** The objects bottom to top, as drawn: by z-index, then by place in the page. */
function drawn(page: Page) {
  return page
    .locator('.sheet-object-stack')
    .locator('.chart-frame, .insert-drawing')
    .evaluateAll((frames) =>
      frames
        .map((frame, i) => ({ z: Number(getComputedStyle(frame).zIndex), i, frame }))
        .toSorted((a, b) => a.z - b.z || a.i - b.i)
        .map(({ frame }) => frame.getAttribute('aria-label')),
    );
}

/** Selects an ink drawing as a person does: Draw's Select, then a click on its stroke where
 * the chart is not. */
async function selectInk(page: Page, ink: Locator) {
  const at = await inkPoint(page, ink);
  await page.getByRole('tab', { name: 'Draw', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Draw tools' })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.mouse.click(...at);
  await expect(ink).toHaveAttribute('data-selected', 'true');
}

/** Where an ink drawing's stroke is clear of the chart. */
async function inkPoint(page: Page, ink: Locator): Promise<[number, number]> {
  const [stroke, over] = [await box(ink), await box(chart(page))];
  return [(over.x + over.width + stroke.x + stroke.width) / 2, stroke.y + stroke.height / 2];
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

/** Runs an arrange command from an object's right-click menu. */
async function fromMenu(
  page: Page,
  at: [number, number],
  object: string | RegExp,
  command: 'Bring to Front' | 'Bring Forward' | 'Send to Back' | 'Send Backward',
) {
  await page.mouse.click(...at, { button: 'right' });
  const parent = command.startsWith('Bring') ? 'Bring to Front' : 'Send to Back';
  const list = menu(page, object);
  const split = list.getByRole('menuitem', { name: `${parent} options`, exact: true });
  if ((await split.count()) > 0) await split.click();
  else await list.getByRole('menuitem', { name: parent, exact: true }).click();
  await menu(page, parent).getByRole('menuitem', { name: command, exact: true }).click();
}

/** Runs an arrange command from the Arrange group of the selected drawing's Format tab. */
async function fromRibbon(
  page: Page,
  tab: string,
  command: 'Bring to Front' | 'Bring Forward' | 'Send to Back' | 'Send Backward',
) {
  await page.getByRole('tab', { name: tab, exact: true }).click();
  const button = command.startsWith('Bring') ? 'Bring Forward' : 'Send Backward';
  await page.getByRole('button', { name: button, exact: true }).click();
  await menu(page, button).getByRole('menuitem', { name: command, exact: true }).click();
}

test('[SHEETS-OBJECTS-005] a chart and a shape that overlap are arranged past each other', async ({
  page,
}) => {
  await open(page, (sheet) => [
    chartOp(sheet),
    drawingOp(sheet, 's1', 'Rectangle 1', { type: 'shape', shape: 'Rectangle' }),
  ]);
  const shape = drawing(page, 'Rectangle 1');
  const both = await overlap(chart(page), shape);
  const shapeOnly = await own(shape);
  const chartOnly = await own(chart(page), 'left');
  // The newer object is on top, and a click there selects it.
  await expect.poll(() => topAt(page, both)).toBe('Rectangle 1');
  await page.mouse.click(...both);
  await expect(shape).toHaveAttribute('data-selected', 'true');

  const shapeMenu = /^Rectangle menu$/;
  await fromMenu(page, shapeOnly, shapeMenu, 'Send Backward');
  await expect.poll(() => topAt(page, both)).toBe('Sales');
  // A click where they overlap now takes the chart.
  await page.keyboard.press('Escape');
  await page.mouse.click(...both);
  await expect(chart(page)).toHaveClass(/selected/);
  // Each command is one step of undo.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  await expect.poll(() => topAt(page, both)).toBe('Rectangle 1');
  await page.keyboard.press('ControlOrMeta+KeyY');
  await expect.poll(() => topAt(page, both)).toBe('Sales');

  await fromMenu(page, shapeOnly, shapeMenu, 'Bring Forward');
  await expect.poll(() => topAt(page, both)).toBe('Rectangle 1');
  await page.mouse.click(...shapeOnly);
  await fromRibbon(page, 'Shape Format', 'Send to Back');
  await expect.poll(() => topAt(page, both)).toBe('Sales');
  await fromRibbon(page, 'Shape Format', 'Bring to Front');
  await expect.poll(() => topAt(page, both)).toBe('Rectangle 1');

  // The chart's menu moves it past the shape, both ways.
  await fromMenu(page, chartOnly, 'Chart actions', 'Bring Forward');
  await expect.poll(() => topAt(page, both)).toBe('Sales');
  await fromMenu(page, chartOnly, 'Chart actions', 'Send Backward');
  await expect.poll(() => topAt(page, both)).toBe('Rectangle 1');
  await fromMenu(page, chartOnly, 'Chart actions', 'Bring to Front');
  await expect.poll(() => topAt(page, both)).toBe('Sales');
  // At the top, Bring to Front has nothing to do.
  await page.mouse.click(...chartOnly, { button: 'right' });
  await expect(
    menu(page, 'Chart actions').getByRole('menuitem', { name: 'Bring to Front', exact: true }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  await fromMenu(page, chartOnly, 'Chart actions', 'Send to Back');
  await expect.poll(() => topAt(page, both)).toBe('Rectangle 1');
  await fromMenu(page, chartOnly, 'Chart actions', 'Bring to Front');
  await expect.poll(() => topAt(page, both)).toBe('Sales');

  // Kept on reload.
  await saved(page);
  await page.reload();
  await expect(chart(page)).toBeVisible();
  await expect.poll(() => topAt(page, both)).toBe('Sales');
});

test('[SHEETS-OBJECTS-005] a picture and ink are arranged past each other and a chart, kept in xlsx', async ({
  page,
}, info) => {
  await open(page, (sheet) => [
    chartOp(sheet),
    drawingOp(sheet, 'i1', 'Ink 1', {
      type: 'ink',
      tool: 'pen',
      color: '#000000',
      width: 2,
      // Level across its box, out past the chart's right edge.
      points: [
        [0.02, 0.5],
        [0.98, 0.5],
      ],
    }),
  ]);
  const ink = drawing(page, 'Ink 1');
  await expect(ink).toBeVisible();

  // A picture inserted over both, at F5: the newest, on top.
  const nameBox = page.getByRole('textbox', { name: 'Name box', exact: true });
  await nameBox.fill('F5');
  await nameBox.press('Enter');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Pictures', exact: true }).click();
  await menu(page, 'Pictures').getByRole('menuitem', { name: 'Place over Cells' }).click();
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'Place over Cells').getByRole('menuitem', { name: 'This Device...' }).click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 30;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.fillStyle = '#29654b';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  await (
    await chooser
  )
    .element()
    .setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const picture = page.getByRole('group', { name: /^Picture \d+$/ });
  const all = await overlap(picture, chart(page));
  const name = await picture.getAttribute('aria-label');
  expect(await overlap(picture, ink)).toBeTruthy();
  await expect.poll(() => topAt(page, all)).toBe(name);

  await expect.poll(() => drawn(page)).toEqual(['Sales', 'Ink 1', name]);

  await page.keyboard.press('Escape');
  await fromMenu(page, all, /^Picture menu$/, 'Send Backward');
  await expect.poll(() => drawn(page)).toEqual(['Sales', name, 'Ink 1']);
  // Ink is picked with Draw's Select; its menu sends it under the chart.
  await selectInk(page, ink);
  await fromMenu(page, await inkPoint(page, ink), /^Ink menu$/, 'Send to Back');
  await expect.poll(() => drawn(page)).toEqual(['Ink 1', 'Sales', name]);
  await page.keyboard.press('Escape');
  await page.mouse.click(...all);
  await fromRibbon(page, 'Picture Format', 'Send to Back');
  await expect.poll(() => drawn(page)).toEqual([name, 'Ink 1', 'Sales']);
  // A click where the picture is under the chart takes the chart.
  await expect.poll(() => topAt(page, all)).toBe('Sales');

  await saved(page);
  await page.reload();
  await expect(chart(page)).toBeVisible();
  await expect.poll(() => drawn(page)).toEqual([name, 'Ink 1', 'Sales']);
  await selectInk(page, ink);
  await fromMenu(page, await inkPoint(page, ink), /^Ink menu$/, 'Bring to Front');
  await expect.poll(() => drawn(page)).toEqual([name, 'Sales', 'Ink 1']);
  await fromMenu(page, await inkPoint(page, ink), /^Ink menu$/, 'Send Backward');
  await expect.poll(() => drawn(page)).toEqual([name, 'Ink 1', 'Sales']);
  await page.keyboard.press('Escape');

  // In an xlsx file the picture stays under the chart (ink is left out of xlsx).
  await saved(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).hover();
  await page.getByRole('menuitem', { name: 'This Sheet', exact: true }).hover();
  const downloading = page.waitForEvent('download');
  await page
    .getByRole('menuitem', { name: 'Download as Excel Workbook (.xlsx)', exact: true })
    .click();
  const file = info.outputPath('arranged.xlsx');
  await (await downloading).saveAs(file);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open', exact: true }).hover();
  const reopen = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Open files from this device' }).click();
  await (await reopen).setFiles(file);
  await expect(ink).toHaveCount(0);
  await expect(chart(page)).toBeVisible();
  const reopened = await overlap(page.getByRole('group', { name: /^Picture \d+$/ }), chart(page));
  await expect.poll(() => topAt(page, reopened)).toBe('Sales');
});

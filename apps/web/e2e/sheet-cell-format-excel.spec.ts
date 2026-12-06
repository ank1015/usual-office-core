import { expect, type Page, test } from '@playwright/test';
import { loadCoreNode } from '../../../packages/core/src/node.ts';
import { type Op, Workbook } from '../../../packages/core/src/sheets.ts';

const at = (row: number, col: number) => ({
  startRow: row,
  endRow: row,
  startCol: col,
  endCol: col,
});

/** Opens a workbook made of `ops` as Excel would hand it over: imported from a file. */
async function open(page: Page, ops: Op[]) {
  await loadCoreNode();
  using model = Workbook.create();
  model.apply(ops);
  await page.goto('/');
  await page.getByLabel('Import Word document or Excel workbook').setInputFiles({
    name: 'Formats.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(model.toXlsx().bytes),
  });
  await expect(page.getByRole('gridcell', { name: 'A1', exact: true })).toHaveText('Pattern');
}

const sheet = 'sheet-1';

// SHEETS-GRID-012
test('cell formats draw as Excel draws them', async ({ page }) => {
  await open(page, [
    { type: 'setCell', sheet, row: 0, col: 0, input: 'Pattern' },
    {
      type: 'setFormat',
      sheet,
      range: at(0, 0),
      format: { fillColor: '#ffffff', fillPattern: { style: 'darkVertical', color: '#ff0000' } },
    },
    { type: 'setCell', sheet, row: 1, col: 1, input: 'Dashes' },
    {
      type: 'setBorders',
      sheet,
      range: at(1, 1),
      borders: { bottom: { style: 'dashDot', color: '#000000' } },
    },
    { type: 'setRowHeight', sheet, start: 3, end: 4, height: 60 },
    { type: 'setCell', sheet, row: 3, col: 0, input: 'Bottom' },
    { type: 'setCell', sheet, row: 4, col: 0, input: 'Top' },
    { type: 'setFormat', sheet, range: at(4, 0), format: { verticalAlign: 'top' } },
  ]);
  const cell = (name: string) => page.getByRole('gridcell', { name, exact: true });

  // A pattern is drawn in whole pixels: dark vertical is two columns on, two off.
  const pixels = await cell('A1').evaluate(async (el) => {
    const url = /url\("?(.*?)"?\)/.exec(getComputedStyle(el).backgroundImage)?.[1] ?? '';
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return [];
    context.drawImage(image, 0, 0, 4, 1);
    const data = context.getImageData(0, 0, 4, 1).data;
    return [0, 1, 2, 3].map((x) => [data[x * 4], data[x * 4 + 1], data[x * 4 + 2]].join(','));
  });
  expect(pixels).toEqual(['255,0,0', '255,0,0', '255,255,255', '255,255,255']);
  // A filled cell hides the gridlines around it: its own and, by its shadow, its neighbours'.
  const edges = await cell('A1').evaluate((el) => {
    const style = getComputedStyle(el);
    return [style.borderRightColor, style.borderBottomColor, style.boxShadow];
  });
  expect(edges.slice(0, 2)).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
  expect(edges[2]).toContain('-1px -1px');

  // A dash-dot border: a dash of five pixels, a gap, a dot of two, a gap.
  const line = page.locator('.grid-borders > div').first();
  const dashes = await line.evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(dashes).toContain('repeating-linear-gradient');
  expect([...dashes.matchAll(/(\d+)px/g)].map((m) => Number(m[1]))).toEqual([
    0, 5, 5, 6, 6, 8, 8, 9,
  ]);
  expect(await line.evaluate((el) => el.getBoundingClientRect().height)).toBe(1);

  // Text sits at the bottom of a tall row unless it is aligned to the top.
  const place = (name: string) =>
    cell(name).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const text = el.querySelector('span')?.getBoundingClientRect();
      return text ? { top: text.top - box.top, bottom: box.bottom - text.bottom } : undefined;
    });
  const bottom = await place('A4');
  const top = await place('A5');
  expect(bottom?.bottom).toBeLessThan(4);
  expect(bottom?.top).toBeGreaterThan(30);
  expect(top?.top).toBeLessThan(4);
  expect(top?.bottom).toBeGreaterThan(30);
});

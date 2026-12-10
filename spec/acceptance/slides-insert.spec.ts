// Tables, charts and comments in the slides editor, as PowerPoint for the web has them
// (spec/slides/tables.md SLIDES-TABLE-006, charts.md SLIDES-CHART-004, editor.md SLIDES-EDIT-014).
import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 862 } });

const slide = (page: Page) => page.getByRole('img', { name: 'Slide', exact: true });
const field = (page: Page) => page.getByRole('textbox', { name: 'Text', exact: true });

async function newPresentation(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Presentation' }).click();
  await expect(slide(page)).toBeVisible();
}

test('SLIDES-TABLE-006, SLIDES-RIBBON-003, SLIDES-RIBBON-009: Insert › Table, typing in cells, Tab and the Table tab', async ({
  page,
}) => {
  await newPresentation(page);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await page.getByRole('gridcell', { name: '3 x 2', exact: true }).click();

  // The table is selected and the Table tab shows its commands.
  const tab = page.getByRole('tab', { name: 'Table', exact: true });
  await expect(tab).toBeVisible();
  await tab.click();
  for (const name of ['Delete', 'Insert', 'Merge', 'Split', 'Format Table', 'Borders'])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();

  // A click in the first cell edits it; Tab goes on, and Tab in the last cell adds a row.
  const box = await slide(page).boundingBox();
  if (!box) throw new Error('The slide is not shown.');
  const cells = page.locator('.sl-table-cells').first();
  const area = await cells.boundingBox();
  if (!area) throw new Error('The table is not shown.');
  await page.mouse.click(area.x + area.width / 6, area.y + area.height / 4);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Name');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await page.keyboard.type('Last');
  const before = area.height;
  await page.keyboard.press('Tab');
  await expect
    .poll(async () => (await cells.boundingBox())?.height ?? 0)
    .toBeGreaterThan(before + 10);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await cells.boundingBox())?.height ?? 0).toBeLessThan(before + 10);

  // While a cell is edited, a click just above a column selects the column; a circle on its
  // edge inserts a column there, the table keeping its width.
  await page.mouse.click(area.x + area.width / 6, area.y + area.height / 4);
  const strips = page.getByLabel('Select Column', { exact: true });
  await expect(strips).toHaveCount(3);
  await strips.nth(1).click();
  await expect(strips.nth(1)).toHaveAttribute('data-picked', '');
  await expect(page.locator('.sl-cell-selected')).toHaveCount(2);
  await strips.nth(1).hover();
  await page.getByLabel('Insert Column', { exact: true }).last().click();
  await expect(strips).toHaveCount(4);
  await expect(field(page)).toBeFocused();
  await expect
    .poll(async () => Math.round((await cells.boundingBox())?.width ?? 0))
    .toBeLessThanOrEqual(Math.round(area.width) + 1);
});

test('SLIDES-CHART-004, SLIDES-EDIT-014: a chart with its data in a sheet tab, and a comment', async ({
  page,
}) => {
  await newPresentation(page);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Chart', exact: true }).click();
  await page.getByRole('button', { name: 'Clustered Column', exact: true }).click();

  // The data goes to a new sheet tab of the workbook.
  await expect(page.getByRole('tab', { name: 'Chart Data', exact: true })).toBeVisible();

  // New Comment on the chart opens the Comments pane with a new card; posting adds the thread.
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'New Comment', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Comments' });
  await expect(pane).toBeVisible();
  await page.keyboard.type('Check this');
  await page.keyboard.press('Enter');
  await expect(pane.getByText('Check this', { exact: true })).toBeVisible();
  await expect(page.locator('.sl-comment-marker')).toBeVisible();
});

test('SLIDES-TEXT-002: spelling marks, Spelling › in the right-click menu and Hide Proofing Errors', async ({
  page,
}) => {
  await newPresentation(page);
  const box = await slide(page).boundingBox();
  if (!box) throw new Error('The slide is not shown.');
  const title = { x: box.x + box.width / 2, y: box.y + box.height * 0.38 };
  await page.mouse.dblclick(title.x, title.y);
  await page.keyboard.type('Quartrly results');
  const marks = page.locator('.sl-spelling path');
  await expect(marks).toHaveCount(1);

  // At a caret in the marked word, Spelling › offers the fix.
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.mouse.click(title.x - box.width * 0.1, title.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Spelling' }).hover();
  await page.getByRole('menuitem', { name: 'Quarterly', exact: true }).click();
  await expect(marks).toHaveCount(0);

  await page.keyboard.type(' resullts');
  await expect(marks).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Proofing', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Hide Proofing Errors' }).click();
  await expect(marks).toHaveCount(0);
});

test('SLIDES-RIBBON-009: an icon gets the Graphics tab, and Graphics Fill recolours it as one undo step', async ({
  page,
}) => {
  await newPresentation(page);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Icons', exact: true }).click();
  await page.locator('.sl-icons-dialog button[aria-label]').nth(3).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).last().click();
  await expect(page.getByRole('tab', { name: 'Graphics', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // Red pixels on the slide's canvas.
  const red = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('.sl-canvas');
      const d = c?.getContext('2d')?.getImageData(0, 0, c.width, c.height).data ?? [];
      let n = 0;
      for (let i = 0; i < d.length; i += 4)
        if ((d[i] ?? 0) > 220 && (d[i + 1] ?? 0) < 30 && (d[i + 2] ?? 0) < 30) n++;
      return n;
    });
  expect(await red()).toBe(0);
  await page.getByRole('button', { name: 'Graphics Fill', exact: true }).click();
  await page.locator('button[aria-label="Red"]').filter({ visible: true }).first().click();
  await expect.poll(red).toBeGreaterThan(50);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(red).toBe(0);
});

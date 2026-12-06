import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
// Insert, as Excel for the web's (spec/reference/excel, 10, 11, 60–62): its buttons, galleries,
// dialogs and pane, and the objects it puts over the cells.

import { expect, type Locator, type Page, test } from '@playwright/test';

import { selectIn } from './ribbon.ts';

async function newSpreadsheet(page: Page) {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('tab', { name: 'Insert' }).click();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function insert(page: Page) {
  return page.getByRole('toolbar', { name: 'Insert tools' });
}

async function insertAction(page: Page, name: string) {
  // At this viewport the Filters, Links and Comments group is in the single-line overflow.
  await insert(page).getByRole('button', { name: 'More options', exact: true }).click();
  return page
    .getByRole('menu', { name: 'More options', exact: true })
    .getByRole('menuitem', { name, exact: true });
}

function menu(page: Page, name: string) {
  return page.getByRole('menu', { name, exact: true });
}

function dialog(page: Page, name: string) {
  return page.getByRole('dialog', { name, exact: true });
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

async function reload(page: Page) {
  await saved(page);
  await page.reload();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

/** Types rows of cells from A1: Tab between cells, Enter after each row. */
async function typeRows(page: Page, rows: string[][]) {
  await cell(page, 'A1').click();
  for (const row of rows) {
    for (const [i, input] of row.entries()) {
      await page.keyboard.type(input);
      await page.keyboard.press(i === row.length - 1 ? 'Enter' : 'Tab');
    }
  }
}

const SALES = [
  ['Region', 'Rep', 'Sales'],
  ['East', 'Ann', '10'],
  ['East', 'Bo', '20'],
  ['West', 'Cy', '5'],
  ['', 'Di', '7'],
];

/** Drags from one point to another, in steps, as a person does. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
  await page.mouse.up();
}

async function center(locator: Locator): Promise<[number, number]> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('not shown');
  return [box.x + box.width / 2, box.y + box.height / 2];
}

test('Insert has Excel’s controls, in its order', async ({ page }) => {
  await newSpreadsheet(page);
  const names = await insert(page)
    .locator('button[aria-label]:not(.x-split-arrow)')
    .evaluateAll((buttons) =>
      buttons
        .filter((b) => b.closest('[hidden]') === null)
        .map((b) => b.getAttribute('aria-label')),
    );
  expect(names).toEqual([
    'PivotTable',
    'Table',
    'Forms',
    'Pictures',
    'Shapes',
    'Checkbox',
    'Column',
    'Line',
    'Scatter',
    'Pie',
    'Bar',
    'Statistical',
    'Combo',
    'Other Charts',
    'More options',
  ]);
  const chartButtons = insert(page).locator('.insert-chart-buttons > button');
  await expect(chartButtons).toHaveText([
    'Column',
    'Line',
    'Scatter',
    'Pie',
    'Bar',
    'Statistical',
    'Combo',
    'Other Charts',
  ]);
  const positions = await chartButtons.evaluateAll((buttons) =>
    buttons.map((button) => {
      const { left, right, top } = button.getBoundingClientRect();
      return { left, right, top };
    }),
  );
  for (const [index, { left, top }] of positions.entries()) {
    const previous = positions[index - 1];
    if (previous) {
      expect(left).toBeGreaterThanOrEqual(previous.right);
      expect(top).toBeCloseTo(previous.top, 0);
    }
  }
  // Forms need Microsoft's service; Slicer needs a PivotTable or a table.
  await expect(insert(page).getByRole('button', { name: 'Forms' })).toBeDisabled();
  await expect(await insertAction(page, 'Slicer')).toBeDisabled();
  const overflow = menu(page, 'More options');
  const actions = overflow.getByRole('menuitem');
  await expect(actions).toHaveCount(4);
  for (const [index, name] of ['Slicer', 'Link', 'New Comment', 'Text Box'].entries())
    await expect(actions.nth(index)).toHaveAccessibleName(name);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 710, height: 806 });
  await insert(page).getByRole('button', { name: 'More options', exact: true }).click();
  const first = overflow.getByRole('menuitem', { name: 'Column', exact: true });
  const last = overflow.getByRole('menuitem', { name: 'Other Charts', exact: true });
  await expect(first).toBeVisible();
  await expect(last).toBeInViewport();
  const [firstX, firstY] = await center(first);
  const [lastX, lastY] = await center(last);
  expect(lastX).toBeCloseTo(firstX, 0);
  expect(lastY).toBeGreaterThan(firstY);
});

/** A PivotTable of SALES on a new sheet, its Fields pane open. */
async function newPivot(page: Page, rows: string[][] = SALES) {
  await newSpreadsheet(page);
  await typeRows(page, rows);
  await cell(page, 'B2').click();
  await insert(page).getByRole('button', { name: 'PivotTable' }).click();
  await menu(page, 'PivotTable').getByRole('menuitem', { name: 'From Table/Range' }).click();
  await dialog(page, 'Create PivotTable').getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
  return {
    report: page.getByRole('region', { name: 'PivotTable1' }),
    pane: page.getByRole('complementary', { name: 'PivotTable Fields' }),
  };
}

test('a wide PivotTable’s cells sit in the sheet’s columns, widened to fit as one change', async ({
  page,
}) => {
  const long = 'Eastern seaboard and the coastal plains';
  const { report, pane } = await newPivot(page, [
    ['Region', 'Rep', 'Sales'],
    [long, 'Ann', '10'],
    ['West', 'Bo', '20'],
  ]);
  const header = (name: string) =>
    page.getByRole('grid', { name: 'Sheet' }).getByRole('columnheader', { name, exact: true });
  const a = await header('A').boundingBox();
  await pane.getByRole('checkbox', { name: 'Region' }).check();
  await pane.getByRole('checkbox', { name: 'Rep' }).check();
  await pane.getByRole('checkbox', { name: 'Sales' }).check();
  await expect(report.getByRole('row').nth(1)).toHaveText(`${long}10`);

  // Column A was widened to the long label; each report column is the sheet's column.
  await expect
    .poll(async () => (await header('A').boundingBox())?.width)
    .toBeGreaterThan((a?.width ?? 0) + 100);
  for (const [name, letter] of [
    ['Row Labels', 'A'],
    ['Sum of Sales', 'B'],
  ] as const) {
    const cellBox = await report.getByRole('columnheader', { name }).boundingBox();
    const column = await header(letter).boundingBox();
    expect(cellBox?.x).toBeCloseTo(column?.x ?? 0, 0);
    expect(cellBox?.width).toBeCloseTo(column?.width ?? 0, 0);
  }
  const label = report.getByRole('cell', { name: long, exact: true });
  const text = label.getByText(long, { exact: true });
  // Its text fits: not cut off.
  expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // Undone, the field and the widening go together.
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect(pane.getByRole('checkbox', { name: 'Sales' })).not.toBeChecked();
  await expect
    .poll(async () => (await header('A').boundingBox())?.width)
    .toBeGreaterThan((a?.width ?? 0) + 100);
  await undo.click();
  await undo.click();
  await expect(pane.getByRole('checkbox', { name: 'Region' })).not.toBeChecked();
  await expect
    .poll(async () => (await header('A').boundingBox())?.width)
    .toBeCloseTo(a?.width ?? 0, 0);
});

test('Value Filters leave out a row field’s items by their values, Top 10 too', async ({
  page,
}) => {
  const { report, pane } = await newPivot(page);
  await pane.getByRole('checkbox', { name: 'Region' }).check();
  await pane.getByRole('checkbox', { name: 'Sales' }).check();
  const rows = report.getByRole('row');
  await expect(rows).toHaveText([
    'Row LabelsSum of Sales',
    'East30',
    'West5',
    '(blank)7',
    'Grand Total42',
  ]);

  // Row Labels › Value Filters › Greater Than...: West's 5 goes, and from the total.
  await report.getByRole('button', { name: 'Row Labels filter and sort' }).click();
  await menu(page, 'Row Labels').getByRole('menuitem', { name: 'Value Filters' }).click();
  await menu(page, 'Value Filters')
    .getByRole('menuitem', { name: 'Greater Than...', exact: true })
    .click();
  const filter = dialog(page, 'Custom Filter');
  await expect(filter.getByRole('combobox', { name: 'Value field' })).toHaveText('Sum of Sales');
  await expect(filter.getByRole('combobox', { name: 'Comparison' })).toHaveText('is greater than');
  await filter.getByRole('textbox', { name: 'Value' }).fill('6');
  await page.screenshot({ path: test.info().outputPath('value-filter.png') });
  await filter.getByRole('button', { name: 'OK' }).click();
  await expect(rows).toHaveText(['Row LabelsSum of Sales', 'East30', '(blank)7', 'Grand Total37']);

  // Between, from the dialog's own list; its ends either way round.
  await report.getByRole('button', { name: 'Row Labels filter and sort' }).click();
  await menu(page, 'Row Labels').getByRole('menuitem', { name: 'Value Filters' }).click();
  await menu(page, 'Value Filters').getByRole('menuitemradio', { name: 'Greater Than...' }).click();
  await selectIn(filter.getByRole('combobox', { name: 'Comparison' }), 'is between');
  await filter.getByRole('textbox', { name: 'From' }).fill('10');
  await filter.getByRole('textbox', { name: 'To' }).fill('4');
  await filter.getByRole('button', { name: 'OK' }).click();
  await expect(rows).toHaveText(['Row LabelsSum of Sales', 'West5', '(blank)7', 'Grand Total12']);

  // Top 10: the top item.
  await report.getByRole('button', { name: 'Row Labels filter and sort' }).click();
  await menu(page, 'Row Labels').getByRole('menuitem', { name: 'Value Filters' }).click();
  await menu(page, 'Value Filters').getByRole('menuitemradio', { name: 'Top 10...' }).click();
  const top = dialog(page, 'Top 10 Filter (Region)');
  await expect(top.getByRole('spinbutton', { name: 'Number' })).toHaveValue('10');
  await top.getByRole('spinbutton', { name: 'Number' }).fill('1');
  await top.getByRole('button', { name: 'OK' }).click();
  await expect(rows).toHaveText(['Row LabelsSum of Sales', 'East30', 'Grand Total30']);

  // Kept on reload; then cleared from the Fields pane's Region menu.
  await saved(page);
  await page.reload();
  await page.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(rows).toHaveText(['Row LabelsSum of Sales', 'East30', 'Grand Total30']);
  await report.getByRole('cell', { name: 'East' }).click();
  await pane.getByRole('button', { name: 'Region options' }).click();
  await menu(page, 'Region options').getByRole('menuitem', { name: 'Value Filters' }).click();
  await menu(page, 'Value Filters (Region)')
    .getByRole('menuitem', { name: 'Clear Filter From "Region"' })
    .click();
  await expect(rows).toHaveCount(5);
});

test('PivotTable › From Table/Range makes a report on a new sheet, built in the Fields pane', async ({
  page,
}, info) => {
  await newSpreadsheet(page);
  await typeRows(page, SALES);
  await cell(page, 'B2').click();
  await insert(page).getByRole('button', { name: 'PivotTable' }).click();
  await expect(menu(page, 'PivotTable').getByText('PivotTable', { exact: true })).toBeVisible();
  await menu(page, 'PivotTable').getByRole('menuitem', { name: 'From Table/Range' }).click();
  const create = dialog(page, 'Create PivotTable');
  await expect(create.getByRole('textbox', { name: 'Table/Range:' })).toHaveValue(
    'Sheet1!$A$1:$C$5',
  );
  await expect(create.getByRole('radio', { name: 'New Worksheet' })).toBeChecked();
  await create.getByRole('button', { name: 'OK' }).click();

  await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
  const report = page.getByRole('region', { name: 'PivotTable1' });
  await expect(report).toContainText(
    'To build a report, choose fields from the PivotTable Field List',
  );
  const pane = page.getByRole('complementary', { name: 'PivotTable Fields' });
  await expect(pane.getByRole('checkbox')).toHaveCount(3);
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('PivotTable1');

  // A text field goes to Rows, a number field to Values as a Sum.
  await pane.getByRole('checkbox', { name: 'Region' }).check();
  await pane.getByRole('checkbox', { name: 'Sales' }).check();
  await expect(pane.getByRole('region', { name: 'Rows' })).toContainText('Region');
  await expect(pane.getByRole('region', { name: 'Values' })).toContainText('Sum of Sales');
  const rows = report.getByRole('row');
  await expect(rows).toHaveText([
    'Row LabelsSum of Sales',
    'East30',
    'West5',
    '(blank)7',
    'Grand Total42',
  ]);

  // A second row field: each outer item has its subtotal, its inner items under it.
  await pane.getByRole('checkbox', { name: 'Rep' }).check();
  await expect(rows).toHaveText([
    'Row LabelsSum of Sales',
    'East30',
    'Ann10',
    'Bo20',
    'West5',
    'Cy5',
    '(blank)7',
    'Di7',
    'Grand Total42',
  ]);

  // Row Labels sorts, by label or by value.
  await report.getByRole('button', { name: 'Row Labels filter and sort' }).click();
  await menu(page, 'Row Labels').getByRole('menuitem', { name: 'Sort By Value...' }).click();
  const sort = dialog(page, 'Sort By Value (Region)');
  await sort.getByRole('radio', { name: 'Largest to Smallest' }).check();
  await sort.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(rows.nth(1)).toHaveText('East30');
  await expect(rows.nth(2)).toHaveText('Bo20');

  // Value Field Settings: Average, then shown as % of Grand Total.
  await pane.getByRole('button', { name: 'Sum of Sales options' }).click();
  await menu(page, 'Sum of Sales options')
    .getByRole('menuitem', { name: 'Value Field Settings...' })
    .click();
  const settings = dialog(page, 'Value Field Settings');
  await expect(settings).toContainText('Source Name: Sales');
  const summarize = settings.getByRole('tab', { name: 'Summarize Value By' });
  await expect(summarize).toHaveAttribute('aria-selected', 'true');
  // As Excel's: Custom Name beside its box, the chosen tab in green.
  const customName = await settings.getByRole('textbox', { name: 'Custom Name:' }).boundingBox();
  const customLabel = await settings.getByText('Custom Name:', { exact: true }).boundingBox();
  expect(Math.abs((customName?.y ?? 0) - (customLabel?.y ?? 99))).toBeLessThan(8);
  await expect(summarize).toHaveCSS('color', 'rgb(15, 124, 65)');
  await page.screenshot({
    path: info.outputPath('value-field-settings.png'),
    animations: 'disabled',
  });
  await settings.getByRole('listbox', { name: 'Summarize value field by' }).selectOption('average');
  await expect(settings.getByRole('textbox', { name: 'Custom Name:' })).toHaveValue(
    'Average of Sales',
  );
  await summarize.focus();
  await page.keyboard.press('ArrowRight');
  await expect(settings.getByRole('tab', { name: 'Show Value As' })).toBeFocused();
  await expect(settings.getByRole('listbox', { name: 'Base field' })).toBeDisabled();
  await settings
    .getByRole('combobox', { name: 'Show value as' })
    .selectOption('percentOfGrandTotal');
  await settings.getByRole('button', { name: 'OK' }).click();
  await expect(report.getByRole('columnheader', { name: 'Average of Sales' })).toBeVisible();
  await expect(rows.last()).toHaveText('Grand Total100.00%');

  // Dragging Region to Columns makes column labels and a Grand Total column.
  await pane
    .getByRole('region', { name: 'Rows' })
    .getByText('Rep')
    .dragTo(pane.getByRole('region', { name: 'Filters' }));
  await expect(pane.getByRole('region', { name: 'Filters' })).toContainText('Rep');
  await expect(rows.first()).toHaveText('Rep(All)');
  await pane
    .getByRole('region', { name: 'Rows' })
    .getByText('Region')
    .dragTo(pane.getByRole('region', { name: 'Columns' }));
  await expect(report).toContainText('Column Labels');
  await expect(report).toContainText('Grand Total');

  // Unchecking a field takes it out of the report.
  await pane.getByRole('checkbox', { name: 'Region' }).uncheck();
  await expect(report).not.toContainText('Column Labels');

  await reload(page);
  await page.getByRole('tab', { name: 'Sheet2' }).click();
  await expect(page.getByRole('region', { name: 'PivotTable1' })).toContainText('Average of Sales');
});

test('a report filter chooses which rows the PivotTable counts', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, SALES);
  await insert(page).getByRole('button', { name: 'PivotTable' }).click();
  await menu(page, 'PivotTable').getByRole('menuitem', { name: 'From Table/Range' }).click();
  const create = dialog(page, 'Create PivotTable');
  await create.getByRole('radio', { name: 'Existing Worksheet' }).check();
  await create.getByRole('textbox', { name: 'Location:' }).fill('E1');
  await create.getByRole('button', { name: 'OK' }).click();
  const pane = page.getByRole('complementary', { name: 'PivotTable Fields' });
  await pane.getByRole('checkbox', { name: 'Sales' }).check();
  await pane
    .getByText('Region', { exact: true })
    .dragTo(pane.getByRole('region', { name: 'Filters' }));
  const report = page.getByRole('region', { name: 'PivotTable1' });
  await report.getByRole('button', { name: 'Region filter' }).click();
  const choices = page.getByRole('dialog', { name: 'Region filter' });
  await choices.getByRole('checkbox', { name: '(All)' }).uncheck();
  await choices.getByRole('checkbox', { name: 'East' }).check();
  await choices.getByRole('button', { name: 'OK' }).click();
  await expect(report.getByRole('row')).toHaveText(['RegionEast', '', 'Sum of Sales', '30']);
  // A click on the cells leaves the report and its pane.
  await cell(page, 'A8').click();
  await expect(pane).toBeHidden();
});

test('Table makes a table of the data in Excel’s Create Table dialog', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, SALES);
  await cell(page, 'B3').click();
  await insert(page).getByRole('button', { name: 'Table', exact: true }).click();
  const create = dialog(page, 'Create Table');
  await expect(create.getByText('A1:C5', { exact: true })).toBeVisible();
  await expect(create.getByRole('checkbox', { name: 'My table has headers' })).toBeChecked();
  await create.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('tab', { name: 'Table Design', exact: true })).toBeVisible();
  await expect(cell(page, 'A1')).toHaveText('Region');
});

test('without headers, Create Table puts a header row above the data', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['1', '2'],
    ['3', '4'],
  ]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'Table', exact: true }).click();
  const create = dialog(page, 'Create Table');
  await expect(create.getByRole('checkbox', { name: 'My table has headers' })).not.toBeChecked();
  await create.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'A1')).toHaveText('Column 1');
  await expect(cell(page, 'A2')).toHaveText('1');
  await expect(cell(page, 'B3')).toHaveText('4');
});

test('Pictures places a picture from this device over the cells, or in a cell', async ({
  page,
}, info) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await insert(page).getByRole('button', { name: 'Pictures' }).click();
  await menu(page, 'Pictures').getByRole('menuitem', { name: 'Place over Cells' }).click();
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'Place over Cells').getByRole('menuitem', { name: 'This Device...' }).click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 24;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.fillStyle = '#29654b';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  const pictureFile = {
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  };
  await (await chooser).element().setInputFiles(pictureFile);
  const picture = page.getByRole('group', { name: 'Picture 1', exact: true });
  await expect(picture).toBeVisible();
  await expect(picture.getByRole('button', { name: 'Resize from the bottom right' })).toBeVisible();
  // While it is selected the cell cursor is hidden, as in Excel.
  await expect(page.locator('.grid-stage .fill-handle')).toBeHidden();
  // Its aspect ratio is locked, as Excel's pictures are.
  await picture.click({ button: 'right' });
  await expect(
    menu(page, 'Picture menu').getByRole('menuitemradio', { name: 'Lock Aspect Ratio' }),
  ).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  // SHEETS-OBJECTS-002
  await picture.click({ button: 'right' });
  await menu(page, 'Picture menu').getByRole('menuitem', { name: 'Alt Text…' }).click();
  const alt = dialog(page, 'Alternative Text');
  await alt.getByRole('textbox', { name: 'Description' }).fill('A small dot');
  await alt.getByRole('button', { name: 'OK' }).click();
  await expect(picture.getByRole('img', { name: 'A small dot' })).toBeVisible();

  await page.getByRole('tab', { name: 'Picture Format' }).click();
  await page.screenshot({ path: info.outputPath('picture-format.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  const crop = dialog(page, 'Crop');
  await crop.getByRole('spinbutton', { name: 'Left (%)' }).fill('20');
  await crop.getByRole('button', { name: 'OK' }).click();
  await expect(picture.getByRole('img')).toHaveCSS('position', 'absolute');
  await picture.click({ button: 'right' });
  await menu(page, 'Picture menu').getByRole('menuitem', { name: 'Reset Picture' }).click();
  await expect(picture.getByRole('img')).toHaveCSS('position', 'static');

  await cell(page, 'D6').click();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await insert(page).getByRole('button', { name: 'Pictures' }).click();
  await menu(page, 'Pictures').getByRole('menuitem', { name: 'Place in Cell' }).click();
  const inCell = page.waitForEvent('filechooser');
  await menu(page, 'Place in Cell').getByRole('menuitem', { name: 'This Device...' }).click();
  await (await inCell).element().setInputFiles(pictureFile);
  await expect(cell(page, 'D6').locator('img')).toBeAttached();
});

test('Shapes has Excel’s sections; a shape is drawn by dragging, then moved, resized and typed in', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  const gallery = menu(page, 'Shapes');
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/insert-shapes.png', animations: 'disabled' });
  for (const section of [
    'Lines',
    'Rectangles',
    'Basic Shapes',
    'Block Arrows',
    'Equation Shapes',
    'Flowchart',
    'Stars and Banners',
    'Callouts',
  ])
    await expect(gallery.getByRole('group', { name: section })).toBeAttached();
  await gallery
    .getByRole('group', { name: 'Basic Shapes' })
    .getByRole('menuitem', { name: 'Oval' })
    .click({ modifiers: ['Shift'] });
  await expect(page.getByRole('application', { name: 'Draw Oval' })).toBeVisible();
  const start = await center(cell(page, 'C4'));
  await drag(page, start, [start[0] + 150, start[1] + 100]);
  const oval = page.getByRole('group', { name: 'Oval' });
  await expect(oval).toBeVisible();
  const box = await oval.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(150);
  expect(Math.round(box?.height ?? 0)).toBe(100);

  // Typing types in it.
  await page.keyboard.type('Hello');
  await page.keyboard.press('Escape');
  await expect(oval).toContainText('Hello');

  // Resized from its corner.
  const corner = oval.getByRole('button', { name: 'Resize from the bottom right' });
  const at = await center(corner);
  await drag(page, at, [at[0] + 50, at[1] + 20]);
  await expect.poll(async () => Math.round((await oval.boundingBox())?.width ?? 0)).toBe(200);

  // Moved by dragging it.
  const before = await oval.boundingBox();
  const middle = await center(oval);
  await drag(page, middle, [middle[0] + 64, middle[1] + 40]);
  await expect
    .poll(async () => Math.round(((await oval.boundingBox())?.x ?? 0) - (before?.x ?? 0)))
    .toBe(64);

  // Turned from its menu, and from its rotation handle.
  await oval.click({ button: 'right' });
  await menu(page, 'Oval menu').getByRole('menuitem', { name: 'Rotate' }).click();
  await menu(page, 'Rotate').getByRole('menuitem', { name: 'Rotate Right 90°' }).click();
  await expect(oval).toHaveCSS('rotate', '90deg');

  await reload(page);
  await expect(page.getByRole('group', { name: 'Oval' })).toContainText('Hello');
  await expect(page.getByRole('group', { name: 'Oval' })).toHaveCSS('rotate', '90deg');

  // Delete removes it.
  await page.getByRole('group', { name: 'Oval' }).click();
  await page.keyboard.press('Delete');
  await expect(page.getByRole('group', { name: 'Oval' })).toHaveCount(0);
});

test('shapes are brought forward and sent backward from their menu', async ({ page }) => {
  await newSpreadsheet(page);
  for (const [shape, address] of [
    ['Rectangle', 'B2'],
    ['Isosceles Triangle', 'C3'],
  ] as const) {
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
    await insert(page).getByRole('button', { name: 'Shapes' }).click();
    await menu(page, 'Shapes')
      .getByRole('group', { name: 'Shapes', exact: true })
      .getByRole('menuitem', { name: shape, exact: true })
      .click({ modifiers: ['Shift'] });
    const at = await center(cell(page, address));
    await drag(page, at, [at[0] + 100, at[1] + 80]);
  }
  const order = () =>
    page
      .locator('.sheet-object-layer [role=group]')
      .evaluateAll((all) => all.map((g) => g.getAttribute('aria-label')));
  await expect.poll(order).toEqual(['Rectangle 1', 'Isosceles Triangle 2']);
  await page
    .getByRole('group', { name: 'Rectangle' })
    .click({ button: 'right', position: { x: 10, y: 10 } });
  await menu(page, 'Rectangle menu')
    .getByRole('menuitem', { name: 'Bring to Front options' })
    .click();
  await menu(page, 'Bring to Front').getByRole('menuitem', { name: 'Bring Forward' }).click();
  await expect.poll(order).toEqual(['Isosceles Triangle 2', 'Rectangle 1']);
  await page
    .getByRole('group', { name: 'Rectangle' })
    .click({ button: 'right', position: { x: 10, y: 10 } });
  await menu(page, 'Rectangle menu')
    .getByRole('menuitem', { name: 'Send to Back', exact: true })
    .click();
  await expect.poll(order).toEqual(['Rectangle 1', 'Isosceles Triangle 2']);
});

test('a line is drawn from where the drag starts to where it ends', async ({ page }) => {
  await newSpreadsheet(page);
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  await menu(page, 'Shapes')
    .getByRole('group', { name: 'Lines' })
    .getByRole('menuitem', { name: 'Arrow', exact: true })
    .click({ modifiers: ['Shift'] });
  const at = await center(cell(page, 'E8'));
  // Up and to the left: the line is flipped both ways.
  await drag(page, at, [at[0] - 120, at[1] - 60]);
  const line = page.getByRole('group', { name: 'Arrow' });
  await expect(line.getByRole('button', { name: "Move the line's start" })).toBeVisible();
  await expect(line.locator('.insert-drawing-content')).toHaveCSS(
    'transform',
    'matrix(-1, 0, 0, -1, 0, 0)',
  );
});

test('Text Box is drawn by dragging and takes its text at once', async ({ page }) => {
  await newSpreadsheet(page);
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  await menu(page, 'Shapes')
    .getByRole('group', { name: 'Shapes', exact: true })
    .getByRole('menuitem', { name: 'Text Box', exact: true })
    .click({ modifiers: ['Shift'] });
  const at = await center(cell(page, 'D5'));
  await drag(page, at, [at[0] + 200, at[1] + 60]);
  await expect(page.getByRole('textbox', { name: 'Text Box text' })).toBeFocused();
  await page.keyboard.type('Some notes');
  await cell(page, 'A20').click();
  await expect(page.getByRole('group', { name: 'TextBox' })).toHaveText('Some notes');
  await reload(page);
  await expect(page.getByRole('group', { name: 'TextBox' })).toHaveText('Some notes');
});

test('Escape stops drawing a shape', async ({ page }) => {
  await newSpreadsheet(page);
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  await menu(page, 'Shapes')
    .getByRole('group', { name: 'Shapes', exact: true })
    .getByRole('menuitem', { name: 'Text Box', exact: true })
    .click({ modifiers: ['Shift'] });
  await expect(page.getByRole('application', { name: 'Draw Text Box' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('application', { name: 'Draw Text Box' })).toHaveCount(0);
});

test('Checkbox puts checkboxes in the selected cells', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await page.keyboard.press('Shift+ArrowDown');
  await insert(page).getByRole('button', { name: 'Checkbox' }).click();
  await expect(page.getByRole('checkbox', { name: 'Checkbox B2' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(page.getByRole('checkbox', { name: 'Checkbox B3' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();

  await cell(page, 'C2').click();
  await page.getByRole('textbox', { name: 'Cell input' }).fill('TRUE');
  await insert(page).getByRole('button', { name: 'Checkbox' }).click();
  const checked = page.getByRole('checkbox', { name: 'Checkbox C2' });
  await expect(checked).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Space');
  await expect(checked).toHaveAttribute('aria-checked', 'false');
});

test('the chart buttons open galleries for their chart types', async ({ page }, info) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Month', 'Sales'],
    ['Jan', '3'],
    ['Feb', '5'],
  ]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'Column', exact: true }).click();
  const column = menu(page, 'Column');
  await expect(column.getByRole('menuitem')).toHaveCount(3);
  await column.getByRole('menuitem', { name: 'Stacked Column', exact: true }).click();
  const chart = page.getByRole('figure');
  await expect(chart).toBeVisible();
  // As Excel's: 5 in × 3 in, selected, without opening an editor.
  const box = await chart.boundingBox();
  expect([Math.round(box?.width ?? 0), Math.round(box?.height ?? 0)]).toEqual([480, 288]);
  await expect(page.getByRole('complementary', { name: 'Chart editor' })).toHaveCount(0);

  await expect(page.getByRole('tab', { name: 'Chart Design' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.screenshot({ path: info.outputPath('chart-design.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Data Table', exact: true }).click();
  await menu(page, 'Data Table').getByText('Show Data Table', { exact: true }).click();
  await expect(chart.getByRole('table', { name: 'Chart data table' })).toBeVisible();
  await page.getByRole('tab', { name: 'Chart Format' }).click();
  await page.getByRole('button', { name: 'Format', exact: true }).click();
  await expect(
    page
      .getByRole('complementary', { name: 'Chart', exact: true })
      .getByRole('tab', { name: 'Format' }),
  ).toHaveAttribute('aria-selected', 'true');
  const formatPane = page.getByRole('complementary', { name: 'Chart', exact: true });
  const dataTable = formatPane.getByRole('switch', { name: 'Data Table' });
  await expect(dataTable).toHaveAttribute('aria-checked', 'true');
  await dataTable.click();
  await expect(chart.getByRole('table', { name: 'Chart data table' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await insert(page).getByRole('button', { name: 'Scatter', exact: true }).click();
  await expect(
    menu(page, 'Scatter').getByRole('group', { name: 'Bubble', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await insert(page).getByRole('button', { name: 'Other Charts' }).click();
  const all = menu(page, 'Other Charts');
  for (const section of ['Area', 'Hierarchical', 'Waterfall', 'Radar', 'Funnel'])
    await expect(all.getByRole('group', { name: section, exact: true })).toBeAttached();
  await all.getByRole('menuitem', { name: 'Waterfall', exact: true }).click();
  await expect(page.getByRole('figure')).toHaveCount(2);
});

test('Slicer makes slicers for a table’s fields; one filters its rows', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, SALES);
  await cell(page, 'B2').click();
  await insert(page).getByRole('button', { name: 'Table', exact: true }).click();
  await dialog(page, 'Create Table').getByRole('button', { name: 'OK' }).click();
  await cell(page, 'B3').click();
  await (await insertAction(page, 'Slicer')).click();
  const slicers = dialog(page, 'Insert Slicers');
  await slicers.getByRole('checkbox', { name: 'Region' }).check();
  await slicers.getByRole('button', { name: 'OK' }).click();
  const slicer = page.getByRole('region', { name: 'Slicer for Region' });
  await expect(slicer.getByRole('button', { pressed: true })).toHaveText([
    'East',
    'West',
    '(blank)',
  ]);
  await expect(slicer.getByRole('button', { name: 'Clear Filter' })).toBeDisabled();

  await slicer.getByRole('button', { name: 'West' }).click();
  await expect(cell(page, 'A2')).toHaveCount(0);
  await expect(cell(page, 'A4')).toHaveText('West');
  // Multi-Select adds East back.
  await slicer.getByRole('button', { name: 'Multi-Select' }).click();
  await slicer.getByRole('button', { name: 'East' }).click();
  await expect(cell(page, 'A2')).toHaveText('East');
  await expect(cell(page, 'A5')).toHaveCount(0);
  await slicer.getByRole('button', { name: 'Clear Filter' }).click();
  await expect(cell(page, 'A5')).toBeVisible();
});

test('Slicer works on the selected PivotTable', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, SALES);
  await insert(page).getByRole('button', { name: 'PivotTable' }).click();
  await menu(page, 'PivotTable').getByRole('menuitem', { name: 'From Table/Range' }).click();
  await dialog(page, 'Create PivotTable').getByRole('button', { name: 'OK' }).click();
  const pane = page.getByRole('complementary', { name: 'PivotTable Fields' });
  await pane.getByRole('checkbox', { name: 'Rep' }).check();
  await pane.getByRole('checkbox', { name: 'Sales' }).check();
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await (await insertAction(page, 'Slicer')).click();
  const slicers = dialog(page, 'Insert Slicers');
  await slicers.getByRole('checkbox', { name: 'Region' }).check();
  await slicers.getByRole('button', { name: 'OK' }).click();
  const slicer = page.getByRole('region', { name: 'Slicer for Region' });
  await slicer.getByRole('button', { name: 'East' }).click();
  await expect(
    page.getByRole('region', { name: 'PivotTable1' }).getByRole('row').last(),
  ).toHaveText('Grand Total30');
});

test('Link inserts a link in Excel’s dialog, to an address or a place in this document', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'A1').click();
  await (await insertAction(page, 'Link')).click();
  const link = dialog(page, 'Insert link');
  await expect(link.getByRole('textbox', { name: 'URL' })).toBeFocused();
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/insert-link.png', animations: 'disabled' });
  await link.getByRole('textbox', { name: 'Display Text' }).fill('Example');
  await link.getByRole('textbox', { name: 'URL' }).fill('https://example.com/');
  await link.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'A1')).toHaveText('Example');
  await expect(cell(page, 'A1').locator('span')).toHaveCSS('text-decoration-line', 'underline');

  await cell(page, 'A2').click();
  await (await insertAction(page, 'Link')).click();
  await dialog(page, 'Insert link').getByRole('radio', { name: 'Location in this file' }).click();
  await dialog(page, 'Insert link')
    .getByRole('combobox', { name: 'Location in this file' })
    .fill('C5');
  await dialog(page, 'Insert link').getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'A2')).toHaveText('Sheet1!C5');
});

test('New Comment opens the comment card on the cell', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await (await insertAction(page, 'New Comment')).click();
  const card = page.getByRole('dialog', { name: 'Comment', exact: true });
  await expect(card.getByRole('textbox', { name: 'Comment' })).toBeFocused();
});

test('[SHEETS-OBJECTS-001] a gallery click inserts a named shape and the Name box renames it', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  await menu(page, 'Shapes')
    .getByRole('group', { name: 'Shapes', exact: true })
    .getByRole('menuitem', { name: 'Rectangle', exact: true })
    .click();
  const name = page.getByRole('textbox', { name: 'Name box' });
  await expect(name).toHaveValue('Rectangle 1');
  await name.fill('Quarterly targets');
  await name.press('Enter');
  await expect(page.getByRole('group', { name: 'Quarterly targets', exact: true })).toBeVisible();
  await reload(page);
  await expect(page.getByRole('group', { name: 'Quarterly targets', exact: true })).toBeVisible();
});

test('[SHEETS-OBJECTS-002] selected text uses Home Bold and a grouped selection moves together', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  await menu(page, 'Shapes')
    .getByRole('group', { name: 'Shapes', exact: true })
    .getByRole('menuitem', { name: 'Text Box', exact: true })
    .click();
  const text = page.getByRole('group', { name: 'TextBox 1', exact: true });
  await page.keyboard.type('Forecast');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(text.getByText('Forecast')).toHaveCSS('font-weight', '700');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  await menu(page, 'Shapes')
    .getByRole('group', { name: 'Shapes', exact: true })
    .getByRole('menuitem', { name: 'Rectangle', exact: true })
    .click({ modifiers: ['Shift'] });
  const start = await center(cell(page, 'D5'));
  await drag(page, start, [start[0] + 110, start[1] + 60]);
  const rectangle = page.getByRole('group', { name: 'Rectangle 2', exact: true });
  await text.click({ modifiers: ['Shift'] });
  await rectangle.click({ button: 'right' });
  await menu(page, 'Rectangle menu').getByRole('menuitem', { name: 'Group', exact: true }).hover();
  await menu(page, 'Group').getByRole('menuitem', { name: 'Group', exact: true }).click();
  const beforeText = await text.boundingBox();
  const beforeRectangle = await rectangle.boundingBox();
  await rectangle.click();
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('Group 1');
  await expect(page.getByRole('group', { name: 'Group 1', exact: true })).toBeVisible();
  await expect(page.locator('.insert-selection')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  expect((await text.boundingBox())?.x).toBe((beforeText?.x ?? 0) + 4);
  expect((await rectangle.boundingBox())?.x).toBe((beforeRectangle?.x ?? 0) + 4);
});

test('[SHEETS-OBJECTS-003] inserts an email link', async ({ page }) => {
  await newSpreadsheet(page);
  await (await insertAction(page, 'Link')).click();
  const link = dialog(page, 'Insert link');
  await link.getByRole('radio', { name: 'Email address' }).check();
  await link.getByRole('textbox', { name: 'Email address' }).fill('person@example.com');
  await link.getByRole('button', { name: 'OK' }).click();
  await expect(cell(page, 'A1')).toHaveText('mailto:person@example.com');
  await expect(page.getByRole('link', { name: 'mailto:person@example.com' })).toHaveAttribute(
    'href',
    'mailto:person@example.com',
  );
});

test('[SHEETS-PIVOT-001] value filters use row totals when the report has column fields', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Region', 'Product', 'Sales'],
    ['East', 'A', '3'],
    ['East', 'B', '4'],
    ['West', 'A', '5'],
  ]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'PivotTable', exact: true }).click();
  await menu(page, 'PivotTable').getByRole('menuitem', { name: 'From Table/Range' }).click();
  const create = dialog(page, 'Create PivotTable');
  await expect(create.getByText('Select a table or range')).toBeVisible();
  await expect(page.locator('[role="gridcell"][aria-label="C4"]')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/create-pivottable.png', animations: 'disabled' });
  await create.getByRole('button', { name: 'OK', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'PivotTable Fields' });
  await pane.getByRole('checkbox', { name: 'Region', exact: true }).check();
  await pane.getByRole('checkbox', { name: 'Sales', exact: true }).check();
  await pane.getByRole('button', { name: 'Product field options' }).click();
  await menu(page, 'Product field options')
    .getByRole('menuitem', { name: 'Add to Columns' })
    .click();
  const report = page.getByRole('table', { name: 'Report' });
  await report.getByRole('button', { name: 'Row Labels filter and sort' }).click();
  await expect(
    menu(page, 'Row Labels').getByRole('checkbox', { name: 'Select All' }),
  ).toBeChecked();
  if (process.env.PARITY_SCREENSHOTS === '1')
    await page.screenshot({ path: 'target/pivot-filter-and-fields.png', animations: 'disabled' });
  await menu(page, 'Row Labels')
    .getByRole('menuitem', { name: 'Value Filters', exact: true })
    .click();
  await menu(page, 'Value Filters')
    .getByRole('menuitem', { name: 'Greater Than...', exact: true })
    .click();
  await dialog(page, 'Custom Filter')
    .getByRole('textbox', { name: 'Value', exact: true })
    .fill('6');
  await dialog(page, 'Custom Filter')
    .getByRole('textbox', { name: 'Value', exact: true })
    .press('Enter');
  await expect(report.getByRole('cell', { name: 'East', exact: true })).toBeVisible();
  await expect(report.getByRole('cell', { name: 'West', exact: true })).toHaveCount(0);
  await report.getByRole('button', { name: 'Column Labels filter and sort' }).click();
  const columns = menu(page, 'Column Labels');
  await columns.getByRole('searchbox', { name: 'Search filter items' }).fill('B');
  await columns.getByRole('checkbox', { name: 'B', exact: true }).uncheck();
  await columns.getByRole('button', { name: 'Apply' }).click();
  await expect(report.getByRole('columnheader', { name: 'B', exact: true })).toHaveCount(0);
});

test('[SHEETS-PIVOT-002] a date field stays in Rows, expands and opens source details', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Region', 'Date', 'Sales'],
    ['East', '1/5/2024', '4'],
    ['East', '1/6/2024', '6'],
  ]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'PivotTable', exact: true }).click();
  await menu(page, 'PivotTable').getByRole('menuitem', { name: 'From Table/Range' }).click();
  await dialog(page, 'Create PivotTable').getByRole('button', { name: 'OK', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'PivotTable Fields' });
  await pane.getByRole('checkbox', { name: 'Region', exact: true }).check();
  await pane
    .getByRole('list', { name: 'Fields', exact: true })
    .getByText('Date', { exact: true })
    .dragTo(pane.getByRole('region', { name: 'Rows', exact: true }), {
      targetPosition: { x: 20, y: 45 },
    });
  await expect(pane.getByRole('checkbox', { name: 'Date', exact: true })).toBeChecked();
  await pane.getByRole('checkbox', { name: 'Sales', exact: true }).check();
  const report = page.getByRole('table', { name: 'Report' });
  await expect(report.getByRole('cell', { name: '1/5/2024', exact: true })).toBeVisible();
  await report.getByRole('button', { name: 'Collapse East' }).click();
  await expect(report.getByRole('cell', { name: '1/5/2024', exact: true })).toHaveCount(0);
  await report.getByRole('button', { name: 'Expand East' }).click();
  await report.getByRole('button', { name: 'Row Labels filter and sort' }).click();
  await menu(page, 'Row Labels').getByRole('menuitem', { name: 'Date', exact: true }).click();
  await menu(page, 'Date').getByRole('menuitem', { name: 'Date Filters' }).click();
  await menu(page, 'Date Filters').getByRole('menuitem', { name: 'Before', exact: true }).click();
  await dialog(page, 'Custom Filter').getByRole('textbox', { name: 'Value' }).fill('1/6/2024');
  await dialog(page, 'Custom Filter').getByRole('button', { name: 'OK', exact: true }).click();
  await expect(report.getByRole('cell', { name: '1/6/2024', exact: true })).toHaveCount(0);
  await report
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: '1/5/2024', exact: true }) })
    .getByRole('cell', { name: '4', exact: true })
    .dblclick();
  await expect(page.getByRole('tab', { name: 'Detail1', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // Excel's details sheet: a bold caption in A1, then the source rows as a table from A3.
  await expect(cell(page, 'A1')).toHaveText(
    'Details for Sum of Sales - Region: East, Date: 1/5/2024',
  );
  await expect(cell(page, 'A3')).toHaveText('Region');
  await expect(cell(page, 'C4')).toHaveText('4');
  await expect(cell(page, 'C5')).toBeEmpty();
  // A sheet without a PivotTable has no PivotTable Fields pane.
  await expect(pane).toBeHidden();
});

test('[SHEETS-INSERT-005] a histogram uses both columns of numeric observations', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Orders', 'Units'],
    ['1', '11'],
    ['2', '12'],
  ]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'Statistical', exact: true }).click();
  await menu(page, 'Statistical').getByRole('menuitem', { name: 'Histogram', exact: true }).click();
  const chart = page.getByRole('figure');
  await expect(chart.getByText('[1, 14]', { exact: true })).toBeVisible();
  await expect(chart.getByRole('group', { name: 'Frequency axis' })).toContainText('4');
  await expect(chart.locator('[data-histogram-bin] title')).toHaveText(['[1, 14]: 4']);
});

test('[SHEETS-OBJECTS-004] Shape Format edits the selected object and follows selection', async ({
  page,
}, info) => {
  await newSpreadsheet(page);
  await insert(page).getByRole('button', { name: 'Shapes' }).click();
  await menu(page, 'Shapes')
    .getByRole('group', { name: 'Shapes', exact: true })
    .getByRole('menuitem', { name: 'Rectangle', exact: true })
    .click();
  const tab = page.getByRole('tab', { name: 'Shape Format' });
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Format Pane', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Format Shape' });
  await pane.getByLabel('Width').fill('180');
  await pane.getByLabel('Width').press('Enter');
  const shape = page.getByRole('group', { name: 'Rectangle 1', exact: true });
  await expect.poll(async () => Math.round((await shape.boundingBox())?.width ?? 0)).toBe(180);
  await page.screenshot({ path: info.outputPath('shape-format.png') });
  await cell(page, 'A1').click();
  await expect(tab).toHaveCount(0);
  await expect(pane).toHaveCount(0);
});

test('[SHEETS-PIVOT-003] analyze, style, move and filter a PivotTable by month', async ({
  page,
}, info) => {
  const { pane } = await newPivot(page, [
    ['Date', 'Sales'],
    ['1/5/2024', '4'],
    ['2/6/2024', '6'],
  ]);
  const analyze = page.getByRole('tab', { name: 'PivotTable Analyze', exact: true });
  await expect(analyze).toHaveAttribute('aria-selected', 'true');
  await pane.getByRole('checkbox', { name: 'Sales', exact: true }).check();
  const name = page.getByRole('textbox', { name: 'PivotTable Name', exact: true });
  await name.fill('MonthlySales');
  await name.press('Enter');
  const report = page.getByRole('region', { name: 'MonthlySales', exact: true });
  await expect(report).toBeVisible();
  await page.getByRole('button', { name: 'Insert Timeline', exact: true }).click();
  const timelines = dialog(page, 'Insert Timelines');
  await expect(timelines.getByRole('checkbox')).toHaveCount(1);
  await timelines.getByRole('checkbox', { name: 'Date' }).check();
  await timelines.getByRole('button', { name: 'OK' }).click();
  const timeline = page.getByRole('region', { name: 'Timeline for Date' });
  await timeline.getByRole('button', { name: 'Jan 2024' }).click();
  await expect(report.getByRole('cell', { name: '4', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'PivotTable Design' }).click();
  await page.getByRole('checkbox', { name: 'Banded Rows' }).check();
  await page.getByRole('button', { name: 'PivotTable Styles', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Pivot Style Dark 21', exact: true }).click();
  await page.screenshot({ path: info.outputPath('pivot-design.png') });
  await analyze.click();
  await page.getByRole('button', { name: 'Move PivotTable', exact: true }).click();
  const move = dialog(page, 'Move PivotTable');
  await move.getByLabel('Location:').fill('B12');
  await move.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(move).toHaveCount(0);
  await report.getByRole('cell', { name: '4', exact: true }).click();
  await page.getByRole('button', { name: 'Show Details', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Detail1', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('[SHEETS-PIVOT-003] source and settings update the report and survive reopening', async ({
  page,
}) => {
  const { pane, report } = await newPivot(page);
  await pane.getByRole('checkbox', { name: 'Region', exact: true }).check();
  await pane.getByRole('checkbox', { name: 'Sales', exact: true }).check();
  const tools = page.getByRole('toolbar', { name: 'PivotTable Analyze tools' });
  await tools.getByRole('button', { name: 'Change Data Source' }).click();
  const source = dialog(page, 'Change PivotTable Data Source');
  await source.getByLabel('Table/Range:').fill('Sheet1!A1:C3');
  await source.getByRole('button', { name: 'OK' }).click();
  await expect(report.getByRole('cell', { name: 'West', exact: true })).toHaveCount(0);
  await expect(report.getByRole('cell', { name: 'Grand Total', exact: true })).toBeVisible();
  await tools.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('complementary', { name: 'PivotTable Settings' });
  await settings.getByRole('spinbutton', { name: 'Indent row labels' }).fill('2');
  await settings.getByLabel('Display row fields in').selectOption('separate');
  await expect(settings.getByRole('spinbutton', { name: 'Indent row labels' })).toBeDisabled();
  await settings.getByLabel('Show grand totals for columns').uncheck();
  await expect(report.getByRole('cell', { name: 'Grand Total', exact: true })).toHaveCount(0);
  await reload(page);
  await report.getByRole('cell', { name: 'East', exact: true }).click();
  await expect(tools).toBeVisible();
  await expect(report.getByRole('cell', { name: 'Grand Total', exact: true })).toHaveCount(0);
});

test('Select Data picks worksheet ranges, names and orders chart series', async ({
  page,
}, info) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Month', 'Sales', 'Region', 'Costs'],
    ['Jan', '100', 'East', '45'],
    ['Feb', '110', 'North', '30'],
    ['Mar', '140', 'East', '35'],
    ['Apr', '160', 'South', '65'],
  ]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'Column', exact: true }).click();
  await menu(page, 'Column')
    .getByRole('menuitem', { name: 'Clustered Column', exact: true })
    .click();
  const figure = page.getByRole('figure');
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('Chart 1');
  const legend = figure.getByRole('list', { name: 'Legend' }).getByRole('listitem');
  await expect(legend).toHaveText(['Sales', 'Costs']);
  await page.getByRole('button', { name: 'Select Data', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Chart', exact: true });
  await expect(pane.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
  await expect(pane.getByRole('textbox', { name: 'Source range' })).toHaveValue('=A1:D5');
  await expect(pane.getByRole('list', { name: 'Horizontal Axis Labels' })).toContainText('=A2:A5');
  await page.screenshot({ path: info.outputPath('select-data.png'), animations: 'disabled' });
  const values = pane.getByRole('list', { name: 'Column Values' });
  await values.getByRole('button', { name: 'Move Costs up' }).click();
  await expect(legend).toHaveText(['Costs', 'Sales']);
  await values.getByRole('button', { name: 'Edit Sales' }).click();
  const name = values.getByRole('textbox', { name: 'Series Name' });
  await name.fill('Revenue');
  await name.press('Enter');
  await expect(legend).toHaveText(['Costs', 'Revenue']);
  await expect(values.getByRole('textbox', { name: 'Series values' })).toHaveValue('=B2:B5');
  await values.getByRole('button', { name: 'Pick series values' }).click();
  await drag(page, await center(cell(page, 'B2')), await center(cell(page, 'B4')));
  const pick = pane.getByRole('dialog', { name: 'Series values' });
  await expect(pick).toContainText('=B2:B4');
  await pick.getByRole('button', { name: 'Use selected range' }).click();
  await values.getByRole('button', { name: 'Edit Revenue' }).click();
  await expect(values.getByRole('textbox', { name: 'Series values' })).toHaveValue('=B2:B4');
  await values.getByRole('button', { name: 'Add Field' }).click();
  const add = values.getByRole('textbox', { name: 'New series values' });
  await add.fill('=B4:B5');
  await add.press('Enter');
  await expect(legend).toHaveText(['Costs', 'Revenue', 'Series 3']);
  await values.getByRole('button', { name: 'Remove Series 3' }).click();
  await expect(legend).toHaveText(['Costs', 'Revenue']);
});

test('a histogram renders separated count bars on equal Scott intervals', async ({
  page,
}, info) => {
  await newSpreadsheet(page);
  await typeRows(page, [['Sales'], ['100'], ['110'], ['120'], ['130'], ['140'], ['150']]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'Statistical', exact: true }).click();
  await menu(page, 'Statistical').getByRole('menuitem', { name: 'Histogram', exact: true }).click();
  const chart = page.getByRole('figure');
  await expect(chart.locator('[data-histogram-bin] title')).toHaveText([
    '[100, 136]: 4',
    '(136, 172]: 2',
  ]);
  await expect(chart.getByRole('group', { name: 'Frequency axis' })).toContainText('4');
  const bars = await chart.locator('[data-histogram-bin]').evaluateAll((rects) =>
    rects.map((rect) => ({
      x: Number(rect.getAttribute('x')),
      width: Number(rect.getAttribute('width')),
    })),
  );
  expect(bars[1]?.x).toBeGreaterThan((bars[0]?.x ?? 0) + (bars[0]?.width ?? 0));
  await page.screenshot({ path: info.outputPath('histogram.png'), animations: 'disabled' });
});

test('new shapes, text boxes and charts cascade and charts clear the source', async ({ page }) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Item', 'Count'],
    ['A', '10'],
    ['B', '15'],
  ]);
  const insertShape = async (name: string) => {
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
    await insert(page).getByRole('button', { name: 'Shapes' }).click();
    await menu(page, 'Shapes')
      .getByRole('group', { name: 'Shapes', exact: true })
      .getByRole('menuitem', { name, exact: true })
      .click();
    await page.keyboard.press('Escape');
  };
  await insertShape('Rectangle');
  await insertShape('Text Box');
  const rectangle = await center(page.getByRole('group', { name: 'Rectangle 1' }));
  const text = await center(page.getByRole('group', { name: 'TextBox 2' }));
  expect(text[0] - rectangle[0]).toBeCloseTo(18);
  expect(text[1] - rectangle[1]).toBeCloseTo(18);

  const insertChart = async () => {
    await cell(page, 'A1').click();
    await page.getByRole('tab', { name: 'Insert', exact: true }).click();
    await insert(page).getByRole('button', { name: 'Column', exact: true }).click();
    await menu(page, 'Column')
      .getByRole('menuitem', { name: 'Clustered Column', exact: true })
      .click();
  };
  await insertChart();
  const first = await page.getByRole('figure').first().boundingBox();
  const source = await cell(page, 'B3').boundingBox();
  expect(
    first && source && (first.x >= source.x + source.width || first.y >= source.y + source.height),
  ).toBe(true);
  await insertChart();
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('Chart 2');
  const second = await page.getByRole('figure').last().boundingBox();
  expect(second?.x).toBeGreaterThan(first?.x ?? Infinity);
  expect(second?.y).toBeGreaterThan(first?.y ?? Infinity);
});

test('Chart Format controls gap width, axis units, labels and visibility', async ({
  page,
}, info) => {
  await newSpreadsheet(page);
  await typeRows(page, [
    ['Month', 'Sales'],
    ['Jan', '15'],
    ['Feb', '20'],
    ['Mar', '25'],
  ]);
  await cell(page, 'A1').click();
  await insert(page).getByRole('button', { name: 'Column', exact: true }).click();
  await menu(page, 'Column')
    .getByRole('menuitem', { name: 'Clustered Column', exact: true })
    .click();
  const figure = page.getByRole('figure');
  await figure.click({ button: 'right' });
  const toolbar = menu(page, 'Chart actions').getByRole('toolbar', { name: 'Chart formatting' });
  await page.screenshot({
    path: info.outputPath('chart-mini-toolbar.png'),
    animations: 'disabled',
  });
  await expect(toolbar.getByRole('button', { name: 'Fill', exact: true })).toBeVisible();
  await toolbar.getByRole('button', { name: 'Outline', exact: true }).click();
  await dialog(page, 'Outline').getByRole('button', { name: '#ff0000', exact: true }).click();
  await expect(figure.locator('svg > rect[fill="none"]').first()).toHaveAttribute(
    'stroke',
    '#ff0000',
  );
  await page.getByRole('tab', { name: 'Chart Format' }).click();
  await page.getByRole('button', { name: 'Format', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Chart', exact: true });
  await pane.getByRole('switch', { name: 'Chart Title' }).click();
  await expect(figure.locator('svg text').filter({ hasText: /^Chart Title$/ })).toHaveCount(0);
  await pane.getByRole('switch', { name: 'Chart Title' }).click();
  await expect(figure.locator('svg text').filter({ hasText: /^Chart Title$/ })).toBeVisible();
  await pane.getByRole('switch', { name: 'Legend' }).click();
  await expect(figure.getByRole('list', { name: 'Legend' })).toHaveCount(0);
  await pane.getByRole('switch', { name: 'Legend' }).click();
  await expect(figure.getByRole('list', { name: 'Legend' })).toBeVisible();
  await pane.getByRole('button', { name: 'Horizontal Axis', exact: true }).click();
  const gap = pane.getByRole('textbox', { name: 'Gap width', exact: true });
  await gap.fill('60');
  await gap.press('Enter');
  await expect(pane.getByRole('slider', { name: 'Adjust gap width' })).toHaveValue('60');
  await page.screenshot({ path: info.outputPath('chart-gap-width.png'), animations: 'disabled' });
  await pane.getByRole('button', { name: 'Vertical Axis', exact: true }).click();
  for (const [name, value] of [
    ['Vertical axis major units', '7'],
    ['Vertical axis minor units', '2'],
  ] as const) {
    const input = pane.getByRole('textbox', { name });
    await input.fill(value);
    await input.press('Enter');
    await expect(input).toHaveValue(value);
  }
  await expect(figure.locator('svg text').filter({ hasText: /^7$/ })).toBeVisible();
  await pane.getByRole('button', { name: 'Series "Sales"', exact: true }).click();
  await pane.getByRole('button', { name: 'Outline', exact: true }).click();
  await dialog(page, 'Outline').getByRole('button', { name: '#ff0000', exact: true }).click();
  await expect(figure.locator('rect[role="img"]').first()).toHaveAttribute('stroke', '#ff0000');
  await pane.getByRole('switch', { name: 'Data Labels' }).click();
  await pane.getByRole('button', { name: 'Data Labels', exact: true }).click();
  const positions = pane.getByRole('combobox', { name: 'Data label position' });
  await positions.selectOption('insideEnd');
  await expect(positions).toHaveValue('insideEnd');
});

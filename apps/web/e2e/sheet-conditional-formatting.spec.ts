import { expect, type Page, test } from '@playwright/test';

import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

test.use({ viewport: { width: 1512, height: 806 } });

const cell = (page: Page, name: string) => page.getByRole('gridcell', { name, exact: true });
const pane = (page: Page) => page.getByRole('complementary', { name: 'Conditional Formatting' });

async function menuItem(page: Page, name: string, item?: string) {
  await page.getByRole('button', { name: 'Conditional Formatting', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
  if (item) await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function select(page: Page, from: string, to: string) {
  await cell(page, from).click();
  await cell(page, to).click({ modifiers: ['Shift'] });
}

async function enterAt(page: Page, address: string, values: string) {
  await cell(page, address).click();
  await page.keyboard.type(values);
}

// SHEETS-RIBBON-009, CF-02
test('color scale presets apply their high, middle and low colors in order', async ({ page }) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('-5\n25\n25\n');
  await enterAt(page, 'A5', '61\n');
  await select(page, 'A1', 'A5');
  await menuItem(page, 'Color Scales', 'Green - Yellow - Red Color Scale');
  await cell(page, 'C1').click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(248, 105, 107)');
  await expect(cell(page, 'A2')).toHaveCSS('background-color', 'rgb(255, 235, 132)');
  await expect(cell(page, 'A3')).toHaveCSS('background-color', 'rgb(255, 235, 132)');
  await expect(cell(page, 'A4')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(cell(page, 'A5')).toHaveCSS('background-color', 'rgb(99, 190, 123)');
  await select(page, 'A1', 'A5');
  await menuItem(page, 'Color Scales', 'Red - White Color Scale');
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(252, 252, 255)');
  await expect(cell(page, 'A5')).toHaveCSS('background-color', 'rgb(248, 105, 107)');
});

// SHEETS-RIBBON-009, CF-03, CF-04
test('data bar galleries apply gradient and solid bars around the same zero axis', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('-20\n0\n20\n40\n');
  await select(page, 'A1', 'A5');
  await menuItem(page, 'Data Bars', 'Blue Data Bar');
  const neg = cell(page, 'A1').locator('.cell-data-bar');
  const pos = cell(page, 'A3').locator('.cell-data-bar');
  await expect(neg).toHaveCSS('background-image', /linear-gradient/);
  await expect(pos).toHaveCSS('border-top-style', 'solid');
  await expect(cell(page, 'A2').locator('.cell-data-bar')).toHaveCount(0);
  await expect(cell(page, 'A5').locator('.cell-data-bar')).toHaveCount(0);
  const negative = await neg.boundingBox();
  const positive = await pos.boundingBox();
  if (!negative || !positive) throw new Error('Expected both positive and negative bars');
  expect(negative.x + negative.width).toBeCloseTo(positive.x, 0);
  expect(negative.width).toBeCloseTo(positive.width, 0);
  await menuItem(page, 'Data Bars', 'Solid Blue Data Bar');
  await expect(pos).toHaveCSS('background-image', 'none');
  await expect(neg).toHaveCSS('background-color', 'rgb(255, 0, 0)');
});

// SHEETS-RIBBON-009, CF-01, CF-06, CF-07
test('Manage Rules edits range and operand without changing priority', async ({ page }) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('20\n30\n');
  await enterAt(page, 'B1', '10\n25\n');
  await select(page, 'A1', 'A2');
  await menuItem(page, 'Highlight Cell Rules', 'Greater Than...');
  await pane(page).getByRole('textbox', { name: 'Value', exact: true }).fill('15');
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(255, 199, 206)');
  await menuItem(page, 'Highlight Cell Rules', 'Greater Than...');
  await pane(page).getByRole('textbox', { name: 'Value', exact: true }).fill('15');
  await pane(page).getByRole('button', { name: 'Green Fill with Dark Green Text' }).click();
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(198, 239, 206)');
  const cards = pane(page).getByRole('button', { name: /Edit rule/ });
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('A1:A2');
  await expect(cards.first().locator('.cf-format-preview')).toHaveCSS(
    'background-color',
    'rgb(198, 239, 206)',
  );
  await cards.first().click();
  await pane(page).getByRole('button', { name: 'Pick Apply to' }).click();
  await select(page, 'B1', 'B2');
  await pane(page).getByRole('button', { name: 'Use selection' }).click();
  await pane(page).getByRole('button', { name: 'Pick Value' }).click();
  await cell(page, 'A1').click();
  await pane(page).getByRole('button', { name: 'Use selection' }).click();
  await expect(pane(page).getByRole('textbox', { name: 'Value', exact: true })).toHaveValue(
    '=$A$1',
  );
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(255, 199, 206)');
  await expect(cell(page, 'B2')).toHaveCSS('background-color', 'rgb(198, 239, 206)');
  await expect(cards.first()).toContainText('B1:B2');
  await cell(page, 'C1').click();
  await expect(cards).toHaveCount(0);
  await pane(page).getByRole('combobox', { name: 'Manage Rules in' }).click();
  await pane(page).getByRole('option', { name: 'This sheet' }).click();
  await expect(cards.first()).toContainText('B1:B2');
  await expect(cards.last()).toContainText('A1:A2');
});

// SHEETS-RIBBON-010, CF-10
test('table gallery moves by column and row and Enter applies the focused style', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('Name\nAda\n');
  await enterAt(page, 'B1', 'Score\n3\n');
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Format As Table', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Light 1', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('menuitem', { name: 'Light 2', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Light 9', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const create = page.getByRole('dialog', { name: 'Format As Table' });
  await expect(create).toBeVisible();
  await create.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Table Design' })).toBeVisible();
});

const pink = 'rgb(255, 199, 206)';
const clear = 'rgb(255, 255, 255)';

// SHEETS-RIBBON-009, CF-05
for (const [rule, highlighted] of [
  ['Unique values', ['A3', 'A5']],
  ['Blanks', ['A4']],
  ['No blanks', ['A1', 'A2', 'A3', 'A5']],
  ['Errors', ['A5']],
  ['No errors', ['A1', 'A2', 'A3', 'A4']],
] as const) {
  test(`Highlight Cell Rules applies ${rule}`, async ({ page }) => {
    await newSheetWorkbook(page);
    await page.keyboard.type('7\n7\n3\n');
    await enterAt(page, 'A5', '=1/0\n');
    await select(page, 'A1', 'A5');
    await menuItem(page, 'Highlight Cell Rules', 'Greater Than...');
    await pane(page).getByRole('combobox', { name: 'Highlight cells with' }).click();
    await pane(page).getByRole('option', { name: rule, exact: true }).click();
    await pane(page).getByRole('button', { name: 'Done' }).click();
    await cell(page, 'C1').click();
    for (const address of ['A1', 'A2', 'A3', 'A4', 'A5'] as const) {
      await expect(cell(page, address)).toHaveCSS(
        'background-color',
        highlighted.some((at) => at === address) ? pink : clear,
      );
    }
  });
}

// SHEETS-RIBBON-009, CF-05
test('Next month and both inclusive average choices apply from their rule editors', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('1\n2\n3\n');
  await enterAt(page, 'B1', '=TODAY()\n=DATE(YEAR(TODAY()),MONTH(TODAY())+1,1)\n');
  await select(page, 'B1', 'B2');
  await menuItem(page, 'Highlight Cell Rules', 'A Date Occurring...');
  await pane(page).getByRole('combobox', { name: 'Date', exact: true }).click();
  await pane(page).getByRole('option', { name: 'Next month' }).click();
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'B1')).toHaveCSS('background-color', clear);
  await expect(cell(page, 'B2')).toHaveCSS('background-color', pink);
  await select(page, 'A1', 'A3');
  await menuItem(page, 'Top/Bottom Rules', 'Above Average...');
  await pane(page).getByRole('combobox', { name: 'Highlight Top or Bottom values' }).click();
  await pane(page).getByRole('option', { name: 'Equal or above average' }).click();
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', clear);
  await expect(cell(page, 'A2')).toHaveCSS('background-color', pink);
  await menuItem(page, 'Top/Bottom Rules', 'Below Average...');
  await pane(page).getByRole('combobox', { name: 'Highlight Top or Bottom values' }).click();
  await pane(page).getByRole('option', { name: 'Equal or below average' }).click();
  await pane(page).getByRole('button', { name: 'Green Fill with Dark Green Text' }).click();
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'A1')).toHaveCSS('background-color', 'rgb(198, 239, 206)');
  await expect(cell(page, 'A2')).toHaveCSS('background-color', 'rgb(198, 239, 206)');
  await expect(cell(page, 'A3')).toHaveCSS('background-color', pink);
});

// SHEETS-RIBBON-009, CF-08
test('the rank spins, switches to Percent and ranks the selected values', async ({ page }) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('1\n2\n3\n4\n');
  await select(page, 'A1', 'A4');
  await menuItem(page, 'Top/Bottom Rules', 'Top 10 Items...');
  const rank = pane(page).getByRole('spinbutton', { name: 'Rank' });
  await expect(rank).toHaveValue('10');
  await rank.press('ArrowUp');
  await expect(rank).toHaveValue('11');
  await pane(page).getByRole('combobox', { name: 'Units' }).click();
  await pane(page).getByRole('option', { name: 'Percent' }).click();
  await expect(rank).toHaveAttribute('max', '100');
  await rank.fill('101');
  await expect(pane(page).getByRole('button', { name: 'Done' })).toBeDisabled();
  await rank.fill('50');
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await cell(page, 'C1').click();
  await expect(cell(page, 'A2')).toHaveCSS('background-color', clear);
  await expect(cell(page, 'A3')).toHaveCSS('background-color', pink);
  await expect(cell(page, 'A4')).toHaveCSS('background-color', pink);
});

// SHEETS-RIBBON-009, CF-06
test('Red Border previews, and custom font, border and number formats render on the grid', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('0.5\n');
  await cell(page, 'A1').click();
  await menuItem(page, 'Highlight Cell Rules', 'Greater Than...');
  await pane(page).getByRole('textbox', { name: 'Value', exact: true }).fill('0');
  const redBorder = pane(page).getByRole('button', { name: 'Red Border' });
  await expect(redBorder.locator('.cf-format-preview')).toHaveCSS(
    'border-top-color',
    'rgb(156, 0, 6)',
  );
  await redBorder.click();
  await pane(page).getByRole('button', { name: 'Custom Format' }).click();
  await pane(page).getByRole('combobox', { name: 'Font style' }).click();
  await pane(page).getByRole('option', { name: 'Bold Italic' }).click();
  await pane(page).getByRole('checkbox', { name: 'Underline', exact: true }).check();
  await pane(page).getByRole('checkbox', { name: 'Strikethrough' }).check();
  await pane(page).getByRole('combobox', { name: 'Number format' }).click();
  await pane(page).getByRole('option', { name: 'Percentage' }).click();
  await pane(page).getByRole('button', { name: 'Done' }).click();
  await expect(cell(page, 'A1').locator('.cell-condition-border')).toHaveCSS(
    'border-top-color',
    'rgb(156, 0, 6)',
  );
  const value = cell(page, 'A1').getByText(/50(\.00)?%/);
  await expect(value).toHaveCSS('font-style', 'italic');
  await expect(value).toHaveCSS('font-weight', '600');
  await expect(value).toHaveCSS('text-decoration-line', 'underline line-through');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('0.5');
});

// SHEETS-RIBBON-009, CF-04, CF-09
test('icon menu previews four categories and the selected set draws filled rating icons', async ({
  page,
}) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('0\n50\n');
  await enterAt(page, 'A4', '100\n');
  await select(page, 'A1', 'A4');
  await menuItem(page, 'Icon Sets');
  const menu = page.getByRole('menu', { name: 'Icon Sets', exact: true });
  for (const [name, count] of [
    ['Directional', 7],
    ['Shapes', 5],
    ['Indicators', 3],
    ['Ratings', 5],
  ] as const) {
    await expect(menu.getByRole('group', { name })).toBeVisible();
    await expect(menu.getByRole('group', { name }).getByRole('menuitem')).toHaveCount(count);
  }
  const ratings = menu.getByRole('menuitem', { name: '5 Ratings', exact: true });
  await expect(ratings.locator('svg')).toHaveCount(5);
  await ratings.click();
  await expect(cell(page, 'A1').locator('svg[data-icon-set="fiveRatings"]')).toHaveAttribute(
    'data-index',
    '0',
  );
  await expect(cell(page, 'A2').locator('svg[data-icon-set="fiveRatings"]')).toHaveAttribute(
    'data-index',
    '2',
  );
  await expect(cell(page, 'A3').locator('.cell-condition-icon')).toHaveCount(0);
  await expect(
    cell(page, 'A4').locator('svg[data-icon-set="fiveRatings"] rect[fill="#383838"]'),
  ).toHaveCount(4);
});

// SHEETS-RIBBON-009, CF-07
test('rule cards reorder and closing a changed editor offers to discard', async ({ page }) => {
  await newSheetWorkbook(page);
  await page.keyboard.type('5\n');
  await cell(page, 'A1').click();
  const rulePane = pane(page);
  for (const [operand, format] of [
    ['0', 'Light Red Fill with Dark Red Text'],
    ['1', 'Green Fill with Dark Green Text'],
  ] as const) {
    await menuItem(page, 'Highlight Cell Rules', 'Greater Than...');
    await rulePane.getByRole('textbox', { name: 'Value', exact: true }).fill(operand);
    await rulePane.getByRole('button', { name: format, exact: true }).click();
    await rulePane.getByRole('button', { name: 'Done' }).click();
  }
  const rules = rulePane.getByRole('listitem');
  await rules.first().getByRole('button', { name: 'Move Down' }).click();
  await expect(rules.first()).toContainText('greater than 0');
  await expect(cell(page, 'A1')).toHaveCSS('background-color', pink);
  await rules
    .first()
    .getByRole('button', { name: /Edit rule/ })
    .click();
  await rulePane.getByRole('textbox', { name: 'Apply to' }).fill('B1, D1');
  await rulePane.getByRole('button', { name: 'Close', exact: true }).click();
  const confirm = rulePane.getByRole('alertdialog', { name: 'Before you go' });
  await expect(confirm.getByRole('button', { name: 'Apply changes' })).toBeEnabled();
  await confirm.getByRole('button', { name: 'Discard' }).click();
  await expect(rulePane).toBeHidden();
  await menuItem(page, 'Manage Rules');
  await expect(rules.first()).toContainText('Apply to A1');
});

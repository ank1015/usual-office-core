// The acceptance tests of spec/pages/pages.md.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from './workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Sheets' });
const tab = (page: Page, name: string) => tabs(page).getByRole('tab', { name, exact: true });
const cell = (page: Page, address: string) =>
  page.getByRole('gridcell', { name: address, exact: true });
const ribbon = (page: Page) => page.getByRole('tablist', { name: 'Workbook commands' });
const shown = (page: Page, name: string) => page.frameLocator(`iframe[title="${name}"]`);

async function addPage(page: Page) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();
}

async function writeHtml(page: Page, html: string) {
  const code = page.getByRole('complementary', { name: 'Code' });
  if (!(await code.isVisible()))
    await page.getByRole('button', { name: 'Edit HTML' }).first().click();
  await code.getByRole('textbox', { name: 'Page HTML' }).fill(html);
  await code.getByRole('button', { name: 'Apply' }).click();
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

test('[PAGES-TAB-001] Add adds an HTML artifact, Page1, and opens it', async ({ page }) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Add' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Sheet', 'HTML artifact', 'Document']);
  await menu.getByRole('menuitem', { name: 'HTML artifact' }).click();
  await expect(tab(page, 'Page1')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('grid', { name: 'Sheet' })).toHaveCount(0);
  // Sheet adds a sheet, named as SHEETS-TABS-002 says.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menu', { name: 'Add' }).getByRole('menuitem', { name: 'Sheet' }).click();
  await expect(tab(page, 'Sheet2')).toHaveAttribute('aria-selected', 'true');
  await addPage(page);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Page1', 'Sheet2', 'Page2']);
  // Renamed as a sheet is: Enter keeps the name.
  await tab(page, 'Page2').dblclick();
  const name = tabs(page).getByRole('textbox', { name: 'Sheet name' });
  await name.fill('Summary');
  await name.press('Enter');
  await expect(name).toHaveCount(0);
  await expect(tabs(page).getByRole('tab')).toHaveText(['Sheet1', 'Page1', 'Sheet2', 'Summary']);
});

test('[PAGES-TAB-002] a new page is empty, its code a click away', async ({ page }) => {
  await newSpreadsheet(page);
  await addPage(page);
  await expect(page.getByText('This page is empty.')).toBeVisible();
  await page
    .getByRole('region', { name: 'Page Page1' })
    .getByRole('button', { name: 'Edit HTML' })
    .click();
  await expect(page.getByRole('complementary', { name: 'Code' })).toBeVisible();
});

// Data is step 3's (spec/pages/data.md, PAGES-DATA-005).
test("[PAGES-TAB-003] a page's ribbon is Home, Insert, Design, Data, Code, View and Review", async ({
  page,
}) => {
  await newSpreadsheet(page);
  await addPage(page);
  await expect(ribbon(page).getByRole('tab')).toHaveText([
    'Home',
    'Insert',
    'Design',
    'Data',
    'Code',
    'View',
    'Review',
  ]);
  await expect(ribbon(page).getByRole('tab', { name: 'Home' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('tabpanel').getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(page.getByRole('tabpanel').getByRole('button', { name: 'Redo' })).toBeVisible();
  await ribbon(page).getByRole('tab', { name: 'Code' }).click();
  const edit = page.getByRole('tabpanel').getByRole('button', { name: 'Edit HTML' });
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await writeHtml(page, '<p>Hello</p>');
  await edit.click();
  await expect(page.getByRole('complementary', { name: 'Code' })).toHaveCount(0);

  await ribbon(page).getByRole('tab', { name: 'View', exact: true }).click();
  const desktop = page.getByRole('button', { name: 'Desktop' });
  await expect(desktop).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Phone' }).click();
  await expect(page.getByRole('button', { name: 'Phone' })).toHaveAttribute('aria-pressed', 'true');
  expect((await page.locator('iframe[title="Page1"]').boundingBox())?.width).toBe(390);
  await page.getByRole('button', { name: 'Tablet' }).click();
  expect((await page.locator('iframe[title="Page1"]').boundingBox())?.width).toBe(768);

  await ribbon(page).getByRole('tab', { name: 'Review' }).click();
  await expect(
    page.getByRole('button', { name: 'Changes and History', exact: true }),
  ).toBeVisible();

  // Undo, from the keyboard on the page's tab.
  await page.getByRole('region', { name: 'Page Page1' }).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText('This page is empty.')).toBeVisible();
});

test('[PAGES-TAB-004] its code is applied as one change, and reverted', async ({ page }) => {
  await newSpreadsheet(page);
  await addPage(page);
  await page.getByRole('button', { name: 'Edit HTML' }).first().click();
  const code = page.getByRole('complementary', { name: 'Code' });
  const box = code.getByRole('textbox', { name: 'Page HTML' });
  await expect(code.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await box.fill('<h1>First</h1>');
  await box.press('ControlOrMeta+Enter');
  await expect(shown(page, 'Page1').getByRole('heading', { name: 'First' })).toBeVisible();
  await box.fill('<h1>Second</h1>');
  await code.getByRole('button', { name: 'Revert' }).click();
  // As the page is: its elements given IDs (spec/pages/editing.md, PAGES-EDIT-001).
  await expect(box).toHaveValue('<h1 data-uid="u1">First</h1>');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('This page is empty.')).toBeVisible();
  await expect(box).toHaveValue('');
});

test('[PAGES-TAB-005] a page runs its styles and scripts, with no network', async ({ page }) => {
  await newSpreadsheet(page);
  await addPage(page);
  await writeHtml(
    page,
    `<style>h1 { color: rgb(200, 0, 0); }</style><h1>Made</h1>
<img alt="far" src="https://example.com/x.png" onerror="this.alt = 'not loaded'">
<script>document.querySelector('h1').textContent += ' by script';</script>`,
  );
  const frame = shown(page, 'Page1');
  await expect(frame.getByRole('heading', { name: 'Made by script' })).toHaveCSS(
    'color',
    'rgb(200, 0, 0)',
  );
  await expect(frame.getByRole('img', { name: 'not loaded' })).toBeAttached();
});

test('[PAGES-TAB-006] a page shows what its sheets hold, as they change', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('Revenue');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1200\nCosts');
  await page.keyboard.press('Tab');
  await page.keyboard.type('400\n');
  await addPage(page);
  await writeHtml(
    page,
    `<p>Revenue: <b></b></p>
<table></table>
<p id="read"></p>
<p>Bound: <i data-bind="Sheet1!B1"></i></p>
<p id="absent"></p>
<script>
  usual.onChange(() => usual.getCell('Sheet1!B1').then((cell) => {
    document.querySelector('b').textContent = cell.display;
  }));
  usual.onChange(() => usual.getRange('Sheet1!A1:B2').then((rows) => {
    const table = document.querySelector('table');
    table.replaceChildren(...rows.map((row) => {
      const tr = document.createElement('tr');
      for (const cell of row) tr.insertCell().textContent = cell.display;
      return tr;
    }));
  }));
  usual.onChange(() => usual.getRange('Sheet1!B1:B2').then((rows) => {
    document.getElementById('read').textContent = 'Total ' + rows.reduce((t, [c]) => t + c.value.value, 0);
  }));
  usual.getCell('B1').catch((e) => document.body.append(' refused: ' + e.message));
  // No bindings, no data-bind, no meta (decision 0026).
  document.getElementById('absent').textContent =
    ['getBinding', 'meta'].filter((name) => name in usual).join(', ') || 'none';
</script>`,
  );
  const frame = shown(page, 'Page1');
  await expect(frame.locator('b')).toHaveText('1200');
  await expect(frame.getByRole('row')).toHaveText(['Revenue1200', 'Costs400']);
  await expect(frame.locator('#read')).toHaveText('Total 1600');
  await expect(frame.locator('body')).toContainText('refused: Name the sheet');
  await expect(frame.locator('#absent')).toHaveText('none');
  await expect(frame.locator('i')).toHaveText('');

  await tab(page, 'Sheet1').click();
  await cell(page, 'B1').click();
  await page.keyboard.type('1500\n');
  await tab(page, 'Page1').click();
  await expect(frame.locator('b')).toHaveText('1500');
  await expect(frame.locator('#read')).toHaveText('Total 1900');
});

test('[PAGES-TAB-007] a page is kept with its workbook', async ({ page }) => {
  await newSpreadsheet(page);
  await addPage(page);
  await writeHtml(page, '<h1>Kept</h1>');
  await saved(page);
  await page.reload();
  await expect(tab(page, 'Page1')).toBeVisible();
  await tab(page, 'Page1').click();
  await expect(shown(page, 'Page1').getByRole('heading', { name: 'Kept' })).toBeVisible();
});

test('[PAGES-TAB-008] Full Screen shows the page alone, until Exit full screen or Escape', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await addPage(page);
  await writeHtml(
    page,
    '<h1>Alone</h1><button onclick="this.textContent = \'Clicked\'">Click</button>',
  );
  await page.getByRole('button', { name: 'Close code' }).click();
  const frame = page.locator('iframe[title="Page1"]');
  await shown(page, 'Page1').getByRole('button', { name: 'Click' }).click();

  await ribbon(page).getByRole('tab', { name: 'View', exact: true }).click();
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: 'Full Screen', exact: true })
    .click();
  const exit = page.getByRole('button', { name: 'Exit full screen' });
  await expect(exit).toBeVisible();
  const viewport = page.viewportSize();
  expect(await frame.boundingBox()).toEqual({
    x: 0,
    y: 0,
    width: viewport?.width,
    height: viewport?.height,
  });
  // Over everything else; not the browser's full screen; the page as it was, not started again.
  // What is at the tab bar is the page.
  const bar = await tabs(page).boundingBox();
  expect(
    await page.evaluate(
      ([x, y]) => document.elementFromPoint(x ?? 0, y ?? 0)?.tagName,
      [(bar?.x ?? 0) + 10, (bar?.y ?? 0) + 10],
    ),
  ).toBe('IFRAME');
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(shown(page, 'Page1').getByRole('button', { name: 'Clicked' })).toBeVisible();

  await exit.click();
  await expect(exit).toHaveCount(0);
  await expect(tab(page, 'Page1')).toBeVisible();

  // Escape in the page comes back too.
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: 'Full Screen', exact: true })
    .click();
  await shown(page, 'Page1').getByRole('heading').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toHaveCount(0);
  await expect(shown(page, 'Page1').getByRole('button', { name: 'Clicked' })).toBeVisible();
});

const counter =
  '<button onclick="this.textContent = ++count">0</button><script>let count = 0</script>';

test('[SHEETS-TABS-006] a page keeps its running script after visiting two other tabs', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await addPage(page);
  await writeHtml(
    page,
    counter +
      `<output></output><div style="height:4000px"></div>
    <script>usual.onChange(async () => {
      const value = (await usual.getCell('Sheet1!A1')).display;
      if (value === 'live') { window.focus(); document.querySelector('button').focus(); }
      document.querySelector('output').textContent = value;
    });</script>`,
  );
  const button = shown(page, 'Page1').getByRole('button');
  await button.click();
  await expect(button).toHaveText('1');
  const scroll = () => button.evaluate(() => window.scrollY);
  await button.evaluate(() => window.scrollTo(0, 800));
  await expect.poll(scroll).toBe(800);
  await addPage(page);
  await tab(page, 'Sheet1').click();
  await page.keyboard.type('live\n');
  await expect(page.getByRole('region', { name: 'Page Page1' })).toHaveCount(0);
  const frame = page.getByTitle('Page1', { exact: true });
  await expect(frame).toBeAttached();
  await expect(frame).toBeHidden();
  await expect(shown(page, 'Page1').getByRole('status', { includeHidden: true })).toHaveText(
    'live',
  );
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  await page.emulateMedia({ media: 'print' });
  await expect(frame).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await tab(page, 'Page1').click();
  await expect.poll(scroll).toBe(800);
  await expect(shown(page, 'Page1').getByRole('status')).toHaveText('live');
  await button.click();
  await expect(button).toHaveText('2');
});

test('[SHEETS-TABS-006] the fifth page evicts the least recently shown of four', async ({
  page,
}) => {
  await newSpreadsheet(page);
  for (let n = 1; n <= 4; n++) {
    await addPage(page);
    await writeHtml(page, counter);
    await shown(page, 'Page' + n)
      .getByRole('button')
      .click();
  }
  await tab(page, 'Page1').click();
  await expect(shown(page, 'Page1').getByRole('button')).toHaveText('1');
  await addPage(page);
  await writeHtml(page, counter);
  await expect(shown(page, 'Page5').getByRole('button')).toBeVisible();
  // Page1 was shown again, so Page2 is the oldest.
  await expect(page.getByTitle('Page2', { exact: true })).toHaveCount(0);
  for (const name of ['Page3', 'Page4', 'Page1']) {
    await tab(page, name).click();
    await expect(shown(page, name).getByRole('button')).toHaveText('1');
  }
  await tab(page, 'Page2').click();
  await expect(shown(page, 'Page2').getByRole('button')).toHaveText('0');
});

test('[SHEETS-TABS-006] HTML edited in another window updates the hidden page', async ({
  page,
  context,
}) => {
  await newSpreadsheet(page);
  await addPage(page);
  await writeHtml(page, '<h1>Before</h1>' + counter);
  await shown(page, 'Page1').getByRole('button').click();
  const width = await shown(page, 'Page1')
    .getByRole('button')
    .evaluate(() => innerWidth);
  await saved(page);
  await tab(page, 'Sheet1').click();
  const other = await context.newPage();
  await other.goto(page.url());
  await tab(other, 'Page1').click();
  await ribbon(other).getByRole('tab', { name: 'Code' }).click();
  await writeHtml(other, '<h1>After</h1>' + counter);
  await saved(other);
  await tab(page, 'Page1').click();
  await expect(shown(page, 'Page1').getByRole('heading')).toHaveText('After');
  await expect(shown(page, 'Page1').getByRole('button')).toHaveText('1');

  await tab(page, 'Sheet1').click();
  await writeHtml(
    other,
    '<h2></h2><script>document.querySelector("h2").textContent = innerWidth</script>',
  );
  await saved(other);
  // The structural edit starts a new script, already laid out while the page is hidden.
  const heading = shown(page, 'Page1').getByRole('heading', { includeHidden: true });
  await expect(heading).toHaveText(String(width));
  await tab(page, 'Page1').click();
  await expect(heading).toBeVisible();
});

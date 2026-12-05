// The acceptance tests of spec/pages/data.md that run in the app alone: a page changing cells,
// and the Data tab. "To those who may only view" needs a file shared to view: it is in
// apps/server/e2e/page-data.spec.ts.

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
const panel = (page: Page) => page.getByRole('tabpanel');
const shown = (page: Page) => page.frameLocator('iframe[title="Page1"]');
const pane = (page: Page) => page.getByRole('complementary', { name: 'Data' });

/** A new page after Sheet1, with `html` applied from its code, then the code closed. */
async function pageWith(page: Page, html: string) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();
  await expect(tab(page, 'Page1')).toHaveAttribute('aria-selected', 'true');
  await page
    .getByRole('region', { name: 'Page Page1' })
    .getByRole('button', { name: 'Edit HTML' })
    .click();
  const code = page.getByRole('complementary', { name: 'Code' });
  await code.getByRole('textbox', { name: 'Page HTML' }).fill(html);
  await code.getByRole('button', { name: 'Apply' }).click();
  await code.getByRole('button', { name: 'Close code' }).click();
  await expect(code).toHaveCount(0);
}

async function undo(page: Page) {
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await panel(page).getByRole('button', { name: 'Undo', exact: true }).click();
}

async function redo(page: Page) {
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await panel(page).getByRole('button', { name: 'Redo', exact: true }).click();
}

/** A button per call, each saying in #said how it went; the cells it changes, shown. */
const WRITES = `<button>One</button><button>Many</button><button>Clear</button>
<button>Bare</button><button>Onto page</button>
<p>A1 <b id="a1"></b> A2 <b id="a2"></b> B2 <b id="b2"></b></p>
<p id="said"></p>
<script>
const say = (text) => { document.getElementById('said').textContent = text; };
for (const [id, address] of [['a1', 'Sheet1!A1'], ['a2', 'Sheet1!A2'], ['b2', 'Sheet1!B2']]) {
  usual.onChange(() => usual.getCell(address).then((cell) => {
    document.getElementById(id).textContent = cell.display;
  }));
}
const calls = {
  One: () => usual.setCell('Sheet1!B2', '42'),
  Many: () => usual.setCells([{ address: 'Sheet1!A1', input: 'x' }, { address: 'Sheet1!A2', input: '=B2*2' }]),
  Clear: () => usual.clearRange('Sheet1!A1:B2'),
  Bare: () => usual.setCell('B2', '1'),
  'Onto page': () => usual.setCell('Page1!A1', '1'),
};
for (const button of document.querySelectorAll('button')) {
  button.addEventListener('click', () => calls[button.textContent]().then(
    () => say(button.textContent + ': made'),
    (error) => say(button.textContent + ': ' + error.message),
  ));
}
</script>`;

test('[PAGES-DATA-001] a page changes cells: setCell, setCells, clearRange', async ({ page }) => {
  await newSpreadsheet(page);
  await pageWith(page, WRITES);
  const frame = shown(page);
  const said = frame.locator('#said');

  await frame.getByRole('button', { name: 'One' }).click();
  await expect(said).toHaveText('One: made');
  await expect(frame.locator('#b2')).toHaveText('42');

  await frame.getByRole('button', { name: 'Many' }).click();
  await expect(said).toHaveText('Many: made');
  await expect(frame.locator('#a1')).toHaveText('x');
  await expect(frame.locator('#a2')).toHaveText('84');

  // An address must name a sheet: one naming nothing, or a page, is refused, saying why.
  await frame.getByRole('button', { name: 'Bare' }).click();
  await expect(said).toHaveText('Bare: Name the sheet, as in Sheet1!B2: a page has no cells');
  await frame.getByRole('button', { name: 'Onto page' }).click();
  await expect(said).toHaveText('Onto page: Page1 is a page, which has no cells: name a sheet');
  await expect(frame.locator('#b2')).toHaveText('42');

  // As if typed there: the sheet has them.
  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'A1')).toHaveText('x');
  await expect(cell(page, 'A2')).toHaveText('84');
  await expect(cell(page, 'B2')).toHaveText('42');

  await tab(page, 'Page1').click();
  await frame.getByRole('button', { name: 'Clear' }).click();
  await expect(said).toHaveText('Clear: made');
  await expect(frame.locator('#b2')).toHaveText('');
  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'A1')).toHaveText('');
  await expect(cell(page, 'B2')).toHaveText('');
});

test('[PAGES-DATA-002] only when a person acts: not as it opens, later, in Edit mode, or past 20 a second', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await pageWith(
    page,
    `<p id="opened"></p><p id="later"></p><p id="flood"></p><p id="key">Press k</p>
<button>Later</button><button>Flood</button>
<script>
const say = (id, text) => { document.getElementById(id).textContent = text; };
usual.setCell('Sheet1!A1', 'opened').then(() => say('opened', 'made'), (e) => say('opened', e.message));
document.querySelector('button').addEventListener('click', () => setTimeout(() => {
  usual.setCell('Sheet1!A2', 'later').then(() => say('later', 'made'), (e) => say('later', e.message));
}, 6000));
document.querySelectorAll('button')[1].addEventListener('click', async () => {
  const all = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => usual.setCell('Sheet1!C1', String(i))));
  const refused = all.filter((r) => r.status === 'rejected');
  say('flood', (all.length - refused.length) + ' made, ' + refused.length + ' refused: ' + refused[0].reason.message);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'k') usual.setCell('Sheet1!A3', 'key').then(() => say('key', 'made'), (e) => say('key', e.message));
});
</script>`,
  );
  const frame = shown(page);
  const NOT_ACTING = 'A page changes cells only when someone clicks or types in it';
  // As it opens: refused, and nothing changes.
  await expect(frame.locator('#opened')).toHaveText(NOT_ACTING);

  // Past 20 a second.
  await frame.getByRole('button', { name: 'Flood' }).click();
  await expect(frame.locator('#flood')).toHaveText(
    '20 made, 5 refused: A page changes cells at most 20 times a second',
  );

  // Later than a few seconds after the click (5 seconds, as a browser's user activation lasts).
  await frame.getByRole('button', { name: 'Later' }).click();
  await expect(frame.locator('#later')).toHaveText(NOT_ACTING, { timeout: 10_000 });

  // In Edit mode, a key pressed in the page.
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await panel(page).getByRole('button', { name: 'Edit Page', exact: true }).click();
  await frame.locator('#key').click();
  await page.keyboard.press('k');
  await expect(frame.locator('#key')).toHaveText('A page changes no cells in Edit mode');
  // Out of it, the same key changes the cell.
  await panel(page).getByRole('button', { name: 'Edit Page', exact: true }).click();
  await frame.locator('#key').click();
  await page.keyboard.press('k');
  await expect(frame.locator('#key')).toHaveText('made');

  await tab(page, 'Sheet1').click();
  await expect(cell(page, 'A1')).toHaveText('');
  await expect(cell(page, 'A2')).toHaveText('');
  await expect(cell(page, 'A3')).toHaveText('key');
  await expect(cell(page, 'C1')).toHaveText('19');
});

test('[PAGES-DATA-004] each change is one change, the person’s, undone and seen at once', async ({
  page,
  context,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.type('before\n');
  await pageWith(
    page,
    `<button>Write</button><p id="a1"></p><p id="b1"></p>
<script>
for (const id of ['a1', 'b1']) {
  usual.onChange(() => usual.getCell('Sheet1!' + id.toUpperCase()).then((cell) => {
    document.getElementById(id).textContent = cell.display;
  }));
}
document.querySelector('button').addEventListener('click', () =>
  usual.setCells([{ address: 'Sheet1!A1', input: 'after' }, { address: 'Sheet1!B1', input: '2' }]));
</script>`,
  );
  const frame = shown(page);
  await expect(frame.locator('#a1')).toHaveText('before');
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(cell(other, 'A1')).toHaveText('before');

  await frame.getByRole('button', { name: 'Write' }).click();
  await expect(frame.locator('#a1')).toHaveText('after');
  await expect(frame.locator('#b1')).toHaveText('2');
  // Shown to others at once.
  await expect(cell(other, 'A1')).toHaveText('after');
  await expect(cell(other, 'B1')).toHaveText('2');

  // Undone as one, and redone.
  await undo(page);
  await expect(frame.locator('#a1')).toHaveText('before');
  await expect(frame.locator('#b1')).toHaveText('');
  await expect(cell(other, 'A1')).toHaveText('before');
  await redo(page);
  await expect(frame.locator('#a1')).toHaveText('after');
  await expect(frame.locator('#b1')).toHaveText('2');
  // One more undo is the page's HTML, not half the change.
  await undo(page);
  await undo(page);
  await expect(page.getByText('This page is empty.')).toBeVisible();
});

test('[PAGES-DATA-007] the Data tab opens the Data pane: what the page read and changed, most recent first', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.keyboard.type('1\n');
  await pageWith(
    page,
    `<button>Write</button><p id="done"></p>
<script>
(async () => {
  await usual.getRange('Sheet1!A1:B2');
  await usual.getCell('Sheet1!A1');
  document.getElementById('done').textContent = 'read';
})();
document.querySelector('button').addEventListener('click', async () => {
  await usual.setCell('Sheet1!C1', '9');
  await usual.setCells([{ address: 'Sheet1!C2', input: '1' }, { address: 'Sheet1!C3', input: '2' }]);
  document.getElementById('done').textContent = 'written';
});
</script>`,
  );
  await expect(ribbon(page).getByRole('tab')).toHaveText([
    'Home',
    'Insert',
    'Design',
    'Data',
    'Code',
    'View',
    'Review',
  ]);
  await ribbon(page).getByRole('tab', { name: 'Data' }).click();
  await expect(panel(page).getByRole('button', { name: 'Add Binding' })).toHaveCount(0);
  const dataPane = panel(page).getByRole('button', { name: 'Data Pane' });
  await dataPane.click();
  await expect(dataPane).toHaveAttribute('aria-pressed', 'true');
  await expect(pane(page)).toBeVisible();
  const frame = shown(page);
  await expect(frame.locator('#done')).toHaveText('read');
  const read = pane(page).getByRole('list', { name: 'Read' });
  await expect(read.getByRole('listitem')).toHaveText(['Sheet1!A1', 'Sheet1!A1:B2']);
  // Nothing else: no bindings, no bound elements (decision 0026).
  await expect(pane(page).getByRole('region')).toHaveText([/^Read/, /^Changed/]);
  await expect(pane(page).getByRole('region', { name: 'Changed' })).toContainText('None');

  await frame.getByRole('button', { name: 'Write' }).click();
  await expect(frame.locator('#done')).toHaveText('written');
  await expect(pane(page).getByRole('list', { name: 'Changed' }).getByRole('listitem')).toHaveText([
    'Sheet1!C2, Sheet1!C3',
    'Sheet1!C1',
  ]);

  // Since it started: started again, it has changed nothing yet.
  await ribbon(page).getByRole('tab', { name: 'Code' }).click();
  await panel(page).getByRole('button', { name: 'Reload Page' }).click();
  await expect(pane(page).getByRole('region', { name: 'Changed' })).toContainText('None');
  await expect(read.getByRole('listitem')).toHaveCount(2);

  // Pressed again, it closes.
  await ribbon(page).getByRole('tab', { name: 'Data' }).click();
  await dataPane.click();
  await expect(pane(page)).toHaveCount(0);
});

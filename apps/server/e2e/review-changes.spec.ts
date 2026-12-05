// Show Changes and Version History of a file on the server, in the app served by the real Worker
// (`wrangler dev`): its room, its history (GET /api/files/:id/history), its versions and live
// editing are the server's, and the changes listed are those made here, by the owner in the app
// and by a guest in another browser.

import { type Browser, expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

test.use({ viewport: { width: 1512, height: 806 } });

/** Signs in through the dialog, with the code the test hook gives. */
async function signIn(page: Page, email: string) {
  await page.getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/start')),
    dialog.getByRole('button', { name: 'Next' }).click(),
  ]);
  const { code } = (await response.json()) as { code: string };
  const enter = page.getByRole('dialog', { name: 'Enter code' });
  await enter.getByRole('textbox', { name: /^Code sent to/ }).fill(code);
  await enter.getByRole('button', { name: 'Sign in' }).click();
  await expect(enter).toBeHidden();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function goTo(page: Page, address: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
}

async function saved(page: Page) {
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
}

async function newPage(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1512, height: 806 } });
  return { context, page: await context.newPage() };
}

/** A new spreadsheet with "Start" in A1, backed up on signing in, and open again. */
async function serverFile(page: Page, email: string) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Start\n');
  await saved(page);
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(cell(page, 'A1')).toHaveText('Start');
}

/** Finds a command with the search box and runs it, as anyone can, viewers too. */
async function run(page: Page, command: string) {
  await page.keyboard.press('Alt+KeyQ');
  const search = page.getByRole('combobox', { name: 'Search for tools, help, and more' });
  await search.fill(command);
  await expect(
    page
      .getByRole('listbox', { name: 'Search results' })
      .getByRole('group', { name: 'Actions' })
      .getByRole('option')
      .first(),
  ).toHaveAccessibleName(command);
  await page.keyboard.press('Enter');
}

/** Opens Show Changes (Review › Changes and History › Show Changes). */
async function showChanges(page: Page) {
  await run(page, 'Show Changes');
  await expect(changesPane(page)).toBeVisible();
}

function changesPane(page: Page) {
  return page.getByRole('complementary', { name: 'Changes' });
}

/** Scrolls the pane to its end, with the mouse wheel. */
async function scrollToEnd(page: Page) {
  await cards(page).last().hover();
  await page.mouse.wheel(0, 2000);
}

function cards(page: Page) {
  return changesPane(page).getByRole('list', { name: 'Changes' }).getByRole('listitem');
}

/** Chooses in the pane's filter menu, then in each submenu after it. */
async function filter(page: Page, ...path: string[]) {
  await changesPane(page).getByRole('button', { name: 'Filter changes' }).click();
  for (const name of path) {
    const menu = page.locator('[popover]:popover-open').last();
    await menu
      .getByRole('menuitem', { name, exact: true })
      .or(menu.getByRole('menuitemradio', { name, exact: true }))
      .click();
  }
}

/** Closes the filter menu and its submenu, a level at a time. */
async function closeMenus(page: Page) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('[popover]:popover-open')).toHaveCount(0);
}

function scope(page: Page) {
  return changesPane(page).locator('.x-changes-scope');
}

/** Turns the file's link on, to edit, and gives its address. */
async function editLink(page: Page) {
  await page.getByRole('button', { name: 'Share' }).click();
  const share = page.getByRole('dialog', { name: 'Share "Untitled workbook"' });
  await share.getByRole('combobox', { name: 'Link permission' }).selectOption('edit');
  const link = share.getByRole('switch', { name: 'Anyone with the link' });
  await link.click();
  await expect(link).toBeChecked();
  await share.getByRole('button', { name: 'Copy link' }).click();
  const url = await share.getByRole('textbox', { name: 'Link' }).inputValue();
  await page.keyboard.press('Escape');
  await expect(share).toBeHidden();
  return url;
}

test('Show Changes lists what was done, newest first, filtered, and live from others', async ({
  page,
  browser,
}) => {
  const email = `changes-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await serverFile(page, email);
  await goTo(page, 'B2');
  await page.keyboard.type('one\n');
  await goTo(page, 'B3');
  await page.keyboard.type('=B2&" more"\n');
  await cell(page, 'A1').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: 'Insert 1 row above', exact: true })
    .click();
  await expect(cell(page, 'A2')).toHaveText('Start');
  // Undone: listed as an undo.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('Start');
  await saved(page);

  await showChanges(page);
  const pane = changesPane(page);
  await expect(pane.getByRole('heading', { name: 'Changes' })).toBeVisible();
  await expect(pane.getByRole('button', { name: 'More options' })).toBeVisible();
  await expect(scope(page)).toHaveText('This workbook');
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).nth(0)).toContainText('Undid a change');
  await expect(cards(page).nth(0)).toContainText('Deleted 1 row at row 1');
  await expect(cards(page).nth(1)).toContainText('Inserted 1 row at row 1');
  // A formula: what it showed, the old value empty.
  const formula = cards(page).nth(2);
  await expect(formula).toContainText(email);
  await expect(formula).toContainText('Edited Sheet1 B3');
  await expect(formula.locator('strong')).toHaveText(['Sheet1', 'B3']);
  await expect(formula.locator('[data-value="new"]')).toHaveText('one more');
  await expect(formula.locator('[data-value="old"]')).toHaveText('');
  await expect(cards(page).nth(3)).toContainText('Edited Sheet1 B2');
  await expect(pane).toContainText("We didn't find any more changes.");

  // A card selects where its change was.
  await cards(page).nth(3).click();
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('B2');

  // A guest edits in another browser: their change comes on top, theirs.
  const url = await editLink(page);
  const guest = await newPage(browser);
  await guest.page.goto(url);
  const open = guest.page.getByRole('dialog', { name: 'Open a shared file' });
  await open.getByRole('textbox', { name: 'Your name' }).fill('Robin');
  await open.getByRole('button', { name: 'Open' }).click();
  await expect(cell(guest.page, 'A1')).toHaveText('Start');
  await goTo(guest.page, 'D5');
  await guest.page.keyboard.type('theirs\n');
  await expect(cards(page).first()).toContainText('Robin');
  await expect(cards(page).first()).toContainText('Edited Sheet1 D5');
  await expect(cards(page).first().locator('[data-value="new"]')).toHaveText('theirs');
  await expect(cards(page)).toHaveCount(5);
  // And one's own, as the room places it.
  await goTo(page, 'C7');
  await page.keyboard.type('mine\n');
  await expect(cards(page).first()).toContainText('Edited Sheet1 C7');
  await expect(cards(page).first()).toContainText(email);
  await guest.context.close();

  // Filters: a range (asked of the server), an editor, agents (among those fetched).
  await filter(page, 'Range');
  await page.getByRole('textbox', { name: 'Range' }).fill('B2');
  await page.keyboard.press('Enter');
  await expect(scope(page)).toHaveText('Sheet1!B2');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('Edited Sheet1 B2');
  await filter(page, 'Sheet', 'Sheet1');
  await expect(scope(page)).toHaveText('Sheet1');
  await expect(cards(page)).toHaveCount(6);
  await filter(page, 'Editor', 'Robin');
  await closeMenus(page);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('Robin');
  await filter(page, 'Editor', 'Robin');
  await closeMenus(page);
  await filter(page, 'Edited by agents');
  await expect(cards(page)).toHaveCount(0);
  await expect(pane).toContainText("We didn't find any changes.");
  await filter(page, 'Date', 'Today');
  await filter(page, 'Edited by agents');
  await expect(cards(page)).toHaveCount(6);
  await pane.getByRole('button', { name: 'Filter changes' }).click();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(scope(page)).toHaveText('This workbook');

  // ✕ closes it.
  await pane.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toBeHidden();
});

test('Show Changes fetches older changes, 50 at a time, as it scrolls', async ({ page }) => {
  const email = `pages-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await serverFile(page, email);
  await goTo(page, 'B1');
  for (let i = 1; i <= 55; i++) await page.keyboard.type(`${i}\n`);
  await expect(cell(page, 'B55')).toHaveText('55');
  await saved(page);
  await showChanges(page);
  await expect(cards(page)).toHaveCount(50);
  await expect(cards(page).first()).toContainText('Edited Sheet1 B55');
  await scrollToEnd(page);
  await expect(cards(page)).toHaveCount(55);
  await expect(cards(page).last()).toContainText('Edited Sheet1 B1');
  await expect(changesPane(page)).toContainText("We didn't find any more changes.");
});

test('Show Changes says only that changes are shown for files on the account', async ({ page }) => {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await showChanges(page);
  await expect(changesPane(page).locator('.x-pane-body')).toHaveText(
    'Changes are shown for files saved to your account.',
  );
});

test('Show Changes says in one line when offline or signed out', async ({ page }) => {
  const email = `changes-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await serverFile(page, email);
  await goTo(page, 'B2');
  await page.keyboard.type('one\n');
  await saved(page);

  // Offline; back online, it shows them.
  await page.context().setOffline(true);
  await showChanges(page);
  await expect(changesPane(page).locator('.x-pane-body')).toHaveText(
    "This workbookYou're offline. Changes show when you're back online.",
  );
  await page.context().setOffline(false);
  await expect(cards(page)).toHaveCount(1);

  // Signed out (the session gone), as the server says.
  await changesPane(page).getByRole('button', { name: 'Close' }).click();
  await page.context().clearCookies();
  await showChanges(page);
  await expect(changesPane(page).locator('.x-pane-body')).toHaveText(
    'This workbookSign in to see the changes to this file.',
  );
  await expect(cards(page)).toHaveCount(0);
});

function versionsPane(page: Page) {
  return page.getByRole('complementary', { name: 'Version History' });
}

async function openVersionHistory(page: Page) {
  await run(page, 'Version History');
  await expect(versionsPane(page)).toBeVisible();
}

test("Version History lists the server's versions; restoring one is a change for everyone", async ({
  page,
  browser,
}) => {
  const email = `versions-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await serverFile(page, email);
  await goTo(page, 'A1');
  await page.keyboard.type('Changed\n');
  await saved(page);

  // Another of the owner's browsers has it open too.
  const other = await newPage(browser);
  // This device shares the owner's session and starts with an empty file store.
  await other.context.addCookies(await page.context().cookies());
  await other.page.goto('/');
  await other.page
    .getByRole('table', { name: 'Workbooks' })
    .getByRole('link', { name: 'Untitled workbook' })
    .click();
  await expect(cell(other.page, 'A1')).toHaveText('Changed');

  await openVersionHistory(page);
  const pane = versionsPane(page);
  // No ⋯: the server keeps its versions itself.
  await expect(pane.getByRole('button', { name: 'More options' })).toHaveCount(0);
  const current = pane.getByRole('button', { name: 'Current version' });
  await expect(current).toContainText('Current Version');
  await expect(current).toHaveAttribute('aria-current', 'true');
  // Its editors, from the history.
  await expect(current.getByLabel('Edited by')).toHaveText(email);
  // The version kept when it was backed up.
  const first = pane.getByRole('button', { name: /^Version of / });
  await expect(first).toHaveCount(1);

  // Shown read-only, then restored: one change, for every device, undone by undo.
  await first.click();
  const bar = page.getByRole('region', { name: 'Previous version' });
  await expect(bar).toContainText("You're viewing a previous version.");
  await expect(cell(page, 'A1')).toHaveText('Start');
  await bar.getByRole('button', { name: 'Restore' }).click();
  await expect(bar).toBeHidden();
  await expect(cell(page, 'A1')).toHaveText('Start');
  await expect(cell(other.page, 'A1')).toHaveText('Start');
  await saved(page);
  // Listed as a restore.
  await showChanges(page);
  await expect(cards(page).first()).toContainText('Restored a previous version');
  await expect(cards(page).first()).toContainText(email);
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('Changed');
  await expect(cell(other.page, 'A1')).toHaveText('Changed');
  await other.context.close();
});

test('someone who may only view a file looks at its versions, and cannot restore one', async ({
  page,
  browser,
}) => {
  const email = `owner-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const viewerEmail = `viewer-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await serverFile(page, email);
  // Changed since it was backed up: the backup is an earlier version.
  await goTo(page, 'A1');
  await page.keyboard.type('Changed\n');
  await saved(page);
  await page.getByRole('button', { name: 'Share' }).click();
  const share = page.getByRole('dialog', { name: 'Share "Untitled workbook"' });
  await share.getByRole('textbox', { name: 'Add people by email' }).fill(viewerEmail);
  await share.getByRole('combobox', { name: 'Permission', exact: true }).selectOption('view');
  await share.getByRole('button', { name: 'Send' }).click();
  await expect(share.getByRole('list', { name: 'People with access' })).toContainText(viewerEmail);
  await page.keyboard.press('Escape');

  const viewer = await newPage(browser);
  await viewer.page.goto('/');
  await signIn(viewer.page, viewerEmail);
  await viewer.page.getByRole('button', { name: 'Shared', exact: true }).click();
  await expect(
    viewer.page.getByRole('cell', { name: `Shared by ${email}`, exact: true }),
  ).toBeVisible();
  await viewer.page
    .getByRole('table', { name: 'Workbooks' })
    .getByRole('link', { name: 'Untitled workbook' })
    .click();
  await expect(cell(viewer.page, 'A1')).toHaveText('Changed');
  await openVersionHistory(viewer.page);
  await versionsPane(viewer.page)
    .getByRole('button', { name: /^Version of / })
    .click();
  const bar = viewer.page.getByRole('region', { name: 'Previous version' });
  await expect(bar).toContainText("You're viewing a previous version.");
  await expect(bar.getByRole('button', { name: 'Download' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Restore' })).toHaveCount(0);
  await expect(cell(viewer.page, 'A1')).toHaveText('Start');
  // And sees its changes.
  await bar.getByRole('button', { name: 'Back' }).click();
  await showChanges(viewer.page);
  await expect(cards(viewer.page)).toHaveCount(1);
  await expect(cards(viewer.page).first()).toContainText(`${email}`);
  await expect(cards(viewer.page).first()).toContainText('Edited Sheet1 A1');
  await viewer.page.getByRole('link', { name: 'Back to the workspace' }).click();
  await expect(
    viewer.page.getByRole('cell', { name: `Shared by ${email}`, exact: true }),
  ).toBeVisible();
  await viewer.page.getByRole('button', { name: 'Import', exact: true }).click();
  const importing = viewer.page.getByRole('dialog', { name: 'Import', exact: true });
  await importing.getByRole('radio', { name: 'An existing workbook' }).check();
  await expect(
    importing.getByRole('listbox', { name: 'Workbook' }).getByRole('option'),
  ).toHaveCount(0);
  await viewer.context.close();
});

test('a change on another sheet opens it without the pane starting over; a long change opens to show the rest', async ({
  page,
}) => {
  const email = `cards-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await serverFile(page, email);
  // Twelve edits, enough that the pane scrolls, then all twelve cells cleared in one change.
  await goTo(page, 'G1');
  for (let i = 1; i <= 12; i++) await page.keyboard.type(`${i}\n`);
  await goTo(page, 'G1:G12');
  await page.keyboard.press('Delete');
  await expect(cell(page, 'G12')).toHaveText('');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await page.keyboard.type('Elsewhere\n');
  await saved(page);
  await page.getByRole('tab', { name: 'Sheet1', exact: true }).click();
  await expect(cell(page, 'A1')).toHaveText('Start');

  await showChanges(page);
  await expect(cards(page)).toHaveCount(15);
  // A long change shows a little, and the rest when asked.
  const many = cards(page).filter({ hasText: 'G1:G12' });
  await expect(many.locator('.x-change-cell')).toHaveCount(2);
  await many.getByRole('button', { name: 'Show more' }).click();
  await expect(many.locator('.x-change-cell')).toHaveCount(12);
  await expect(many.getByRole('button', { name: 'Show less' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );

  // Scrolled down, then the change on Sheet2 (the newest) clicked: Sheet2 opens, and the pane
  // stays as it was — no fetch, the same cards, the same place, the long change still open.
  const body = changesPane(page).locator('.x-pane-body');
  await body.evaluate((b) => (b.scrollTop = 120));
  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/history')) asked.push(request.url());
  });
  await body.evaluate((b) => (b.scrollTop = 0));
  await cards(page).first().click();
  await expect(page.getByRole('tab', { name: 'Sheet2', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(cell(page, 'A1')).toHaveText('Elsewhere');
  await expect(cards(page)).toHaveCount(15);
  await expect(many.locator('.x-change-cell')).toHaveCount(12);
  await body.evaluate((b) => (b.scrollTop = 200));
  await cards(page).last().click();
  await expect(page.getByRole('tab', { name: 'Sheet1', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(await body.evaluate((b) => b.scrollTop)).toBeGreaterThan(100);
  expect(asked).toEqual([]);
});

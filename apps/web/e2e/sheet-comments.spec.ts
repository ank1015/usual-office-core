import { newSheetWorkbook, openSheetFixture } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Page, test } from '@playwright/test';

import { insertComment } from './ribbon.ts';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const NOW = new Date('2026-11-28T16:21:00Z');

async function newSpreadsheet(page: Page) {
  await page.clock.setFixedTime(NOW);
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function mark(page: Page, address: string) {
  return page.getByRole('img', { name: `Comment in ${address}`, exact: true });
}

function card(page: Page) {
  return page.getByRole('dialog', { name: 'Comment', exact: true });
}

function messages(page: Page) {
  return card(page).getByRole('article');
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

/** Writes a new thread on a cell, by Insert comment's keys. */
async function comment(page: Page, address: string, text: string) {
  await cell(page, address).click();
  await insertComment(page);
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type(text);
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(mark(page, address)).toBeVisible();
}

test('REV-02 uses the name saved through File Options and closes the comment when selection moves', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your name', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByRole('textbox', { name: 'Your name' }).fill('Jordan');
  await options.getByRole('button', { name: 'OK', exact: true }).click();
  await comment(page, 'A1', 'Check');
  await expect(messages(page).first()).toContainText('Jordan');
  await cell(page, 'A1').hover();
  await page.keyboard.press('ArrowDown');
  await expect(card(page)).toBeHidden();
});

test('Insert comment writes a thread on the cell, marked by a triangle; undo and reload', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await insertComment(page);
  const box = card(page).getByRole('textbox', { name: 'Comment' });
  await expect(box).toBeFocused();
  // Nothing to post yet.
  await expect(card(page).getByRole('button', { name: 'Comment', exact: true })).toBeDisabled();
  await page.keyboard.type('Check this total');
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();

  // The card shows the thread, and the cells have the keyboard back.
  await expect(mark(page, 'B2')).toBeVisible();
  await expect(messages(page)).toHaveCount(1);
  await expect(messages(page).first()).toContainText('You');
  await expect(messages(page).first()).toContainText('4:21 PM');
  await expect(messages(page).first()).toContainText('Check this total');
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();

  // The triangle is in the cell's top-right corner.
  const cellBox = await cell(page, 'B2').boundingBox();
  const markBox = await mark(page, 'B2').boundingBox();
  if (cellBox === null || markBox === null) throw new Error('Not drawn');
  expect(markBox.x + markBox.width).toBeCloseTo(cellBox.x + cellBox.width - 1, 0);
  expect(markBox.y).toBeCloseTo(cellBox.y, 0);
  // The card is beside the cell, on its right.
  const cardBox = await card(page).boundingBox();
  expect(cardBox?.x).toBeGreaterThan(cellBox.x + cellBox.width);
  expect(cardBox?.y).toBeCloseTo(cellBox.y, 0);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(mark(page, 'B2')).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+y');
  await expect(mark(page, 'B2')).toBeVisible();

  await saved(page);
  await page.reload();
  await expect(mark(page, 'B2')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await cell(page, 'B2').click();
  await expect(messages(page).first()).toContainText('Check this total');
});

test('Ctrl+Alt+M opens the card, Ctrl+Enter posts, Escape closes it', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'C3').click();
  await page.keyboard.press('ControlOrMeta+Alt+m');
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  // Enter is a new line; Ctrl+Enter posts.
  await page.keyboard.type('First line');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second line');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(mark(page, 'C3')).toBeVisible();
  await expect(messages(page).first().locator('p')).toHaveText('First line\nSecond line');

  // Escape from the reply box closes the card; the keys go to the cells again.
  await card(page).getByRole('textbox', { name: 'Reply' }).click();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  await page.keyboard.type('7\n');
  await expect(cell(page, 'C3')).toHaveText('7');

  // Escape on a new comment drops it.
  await cell(page, 'D4').click();
  await page.keyboard.press('ControlOrMeta+Alt+m');
  await page.keyboard.type('Never mind');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(mark(page, 'D4')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();

  // Cancel too.
  await page.keyboard.press('ControlOrMeta+Alt+m');
  await card(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
});

test('[SHEETS-REVIEW-003] the grid menu’s Comment on a cell with a thread replies to it', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await comment(page, 'B2', 'Is this right?');
  await page.clock.setFixedTime(new Date('2026-11-28T16:45:00Z'));

  await cell(page, 'B2').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: 'Comment', exact: true })
    .click();
  await page
    .getByRole('menu', { name: 'Comment', exact: true })
    .getByRole('menuitem', { name: 'New Reply', exact: true })
    .click();
  const reply = card(page).getByRole('textbox', { name: 'Reply' });
  await expect(reply).toBeFocused();
  await page.keyboard.type('Yes, checked');
  await page.keyboard.press('ControlOrMeta+Enter');

  await expect(messages(page)).toHaveCount(2);
  await expect(messages(page).nth(1)).toContainText('Yes, checked');
  await expect(messages(page).nth(1)).toContainText('4:45 PM');
  // Still one thread on the cell.
  await expect(mark(page, 'B2')).toHaveCount(1);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(messages(page)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+y');
  await expect(messages(page)).toHaveCount(2);
  await saved(page);
  await page.reload();
  await cell(page, 'B2').click();
  await expect(messages(page)).toHaveCount(2);
  await expect(messages(page).nth(1)).toContainText('Yes, checked');

  // The menu on a cell with no thread writes a new one.
  await cell(page, 'E5').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: /^New Comment\b/ })
    .click();
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
});

test('hovering a cell with a thread shows its card; moving away hides it', async ({ page }) => {
  await newSpreadsheet(page);
  await comment(page, 'C2', 'Hover me');
  await cell(page, 'A1').click();
  await expect(card(page)).toHaveCount(0);

  await cell(page, 'C2').hover();
  await expect(messages(page).first()).toContainText('Hover me');
  // The keyboard stays with the cells.
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  await cell(page, 'A5').hover();
  await expect(card(page)).toHaveCount(0);

  // A cell without one shows none.
  await cell(page, 'D2').hover();
  await expect(card(page)).toHaveCount(0);
});

test('[SHEETS-REVIEW-003] a message’s menu edits it and deletes it; undo restores the thread', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await comment(page, 'B2', 'Frist');
  await card(page).getByRole('textbox', { name: 'Reply' }).click();
  await page.keyboard.type('A reply');
  await card(page).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(messages(page)).toHaveCount(2);

  // Edit the first message.
  await messages(page).first().getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = card(page).getByRole('textbox', { name: 'Edit comment' });
  await expect(edit).toBeFocused();
  await expect(edit).toHaveValue('Frist');
  await edit.fill('First');
  await card(page).getByRole('button', { name: 'Save' }).click();
  await expect(messages(page).first().locator('p')).toHaveText('First');

  // Delete the reply: at once.
  await messages(page).nth(1).getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(messages(page)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(messages(page)).toHaveCount(2);

  await messages(page).first().getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Delete thread', exact: true }).click();
  await expect(mark(page, 'B2')).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(mark(page, 'B2')).toBeVisible();
  await expect(messages(page)).toHaveCount(2);
  await expect(messages(page).first().locator('p')).toHaveText('First');
  await saved(page);
  await page.reload();
  await cell(page, 'B2').click();
  await expect(messages(page)).toHaveCount(2);
  await expect(messages(page).first().locator('p')).toHaveText('First');
});

test('[SHEETS-REVIEW-002] comment dates stay absolute as time passes', async ({ page }) => {
  await newSpreadsheet(page);
  await comment(page, 'A1', 'Today');
  await page.clock.setFixedTime(new Date('2026-11-24T09:05:00Z'));
  await card(page).getByRole('textbox', { name: 'Reply' }).click();
  await page.keyboard.type('Earlier');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(messages(page).nth(1)).toContainText('9:05 AM');
  await saved(page);

  // The next day.
  await page.clock.setFixedTime(new Date('2026-11-29T08:00:00Z'));
  await page.reload();
  await cell(page, 'A1').click();
  await expect(messages(page).first()).toContainText('November 28, 2026 at 4:21 PM');
  await expect(messages(page).nth(1)).toContainText('November 24, 2026 at 9:05 AM');
});

test.describe('in New York', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('the time is the zone’s', async ({ page }) => {
    await newSpreadsheet(page);
    await comment(page, 'A1', 'Here');
    await expect(messages(page).first()).toContainText('11:21 AM');
  });
});

/** Opens a sheet with frozen rows and columns, from a file. */
async function openFrozen(page: Page) {
  await page.clock.setFixedTime(NOW);
  const sheet = {
    id: 'sheet-1',
    name: 'Sheet1',
    color: null,
    hidden: false,
    layout: {
      rowCount: 1048576,
      columnCount: 16384,
      rows: [],
      columns: [],
      frozenRows: 1,
      frozenColumns: 1,
    },
    cells: [],
    formats: [],
    horizontal: [],
    vertical: [],
    links: [],
    comments: [],
    tables: [],
    charts: [],
    filter: null,
    merges: [],
  };
  const file = { format: 'usual-office/workbook', version: 1, sheets: [sheet] };
  await openSheetFixture(page, JSON.stringify(file));
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

async function cornerOf(page: Page, address: string) {
  const at = await cell(page, address).boundingBox();
  const triangle = await mark(page, address).boundingBox();
  if (at === null || triangle === null) throw new Error('Not drawn');
  return {
    right: at.x + at.width - 1 - (triangle.x + triangle.width),
    top: triangle.y - at.y,
  };
}

test('the triangle is drawn in the pane that holds the cell, and on a merged cell’s corner', async ({
  page,
}) => {
  await openFrozen(page);
  await comment(page, 'A1', 'Corner pane');
  await comment(page, 'A8', 'Left pane');
  await comment(page, 'C1', 'Top pane');
  await comment(page, 'C8', 'Main pane');
  for (const address of ['A1', 'A8', 'C1', 'C8']) {
    expect(await cornerOf(page, address)).toEqual({ right: 0, top: 0 });
  }

  // Scrolled, the frozen ones stay; the others go with their cells.
  await page.getByRole('grid', { name: 'Sheet' }).evaluate((el) => el.scrollTo(150, 100));
  await expect(mark(page, 'A1')).toBeVisible();
  expect(await cornerOf(page, 'A1')).toEqual({ right: 0, top: 0 });
  expect(await cornerOf(page, 'C8')).toEqual({ right: 0, top: 0 });

  // A merged cell's is at the merged area's top-right.
  await page.getByRole('grid', { name: 'Sheet' }).evaluate((el) => el.scrollTo(0, 0));
  await cell(page, 'E3').click();
  await cell(page, 'F4').click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Merge & Center', exact: true }).click();
  await comment(page, 'E3', 'Merged');
  expect(await cornerOf(page, 'E3')).toEqual({ right: 0, top: 0 });
  const merged = await cell(page, 'E3').boundingBox();
  expect(merged?.width).toBe(128);
});

test('[SHEETS-REVIEW-003] comment actions and a reply box with send and ✕', async ({ page }) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await insertComment(page);
  const box = card(page).getByRole('textbox', { name: 'Comment' });
  await expect(box).toHaveAttribute('placeholder', '@mention or comment');
  const send = card(page).getByRole('button', { name: 'Comment', exact: true });
  await expect(send).toHaveAttribute('title', /^Post comment \((Ctrl|⌘)\+Enter\)$/);
  await expect(send).toBeDisabled();
  await page.keyboard.type('Total');
  await expect(send).toBeEnabled();
  // Send is Excel's green once there is something to post.
  await expect(send).toHaveCSS('color', 'rgb(15, 124, 65)');
  await send.click();

  const first = messages(page).first();
  await first.getByRole('button', { name: 'More options' }).click();
  await expect(card(page).getByRole('menuitem')).toHaveText([
    'Link to comment',
    'Edit comment',
    'Resolve thread',
    'Delete thread',
  ]);
  await page.keyboard.press('Escape');

  // The reply box shows its buttons while it has the keyboard.
  const reply = card(page).getByRole('textbox', { name: 'Reply' });
  await expect(card(page).getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await reply.click();
  await expect(card(page).getByRole('button', { name: 'Reply', exact: true })).toBeDisabled();
  await expect(card(page).getByRole('button', { name: 'Cancel' })).toBeVisible();
  await page.keyboard.type('Checked');
  await card(page).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(messages(page).nth(1).getByRole('button', { name: 'More options' })).toBeVisible();
  await messages(page).nth(1).getByRole('button', { name: 'More options' }).click();
  await expect(card(page).getByRole('menuitem')).toHaveText(['Edit comment', 'Delete comment']);
});

test('[SHEETS-REVIEW-001] a resolved thread stays in Comments and can reopen', async ({ page }) => {
  await newSpreadsheet(page);
  await comment(page, 'B2', 'Still here');
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Show Comments', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Comments', exact: true });
  await pane.getByRole('button', { name: 'More options', exact: true }).click();
  await pane.getByRole('menuitem', { name: 'Resolve thread', exact: true }).click();
  await expect(pane.getByRole('listitem').getByText('Resolved', { exact: true })).toBeVisible();
  await expect(mark(page, 'B2')).toHaveCSS('border-top-color', 'rgb(160, 160, 160)');
  const filter = pane.getByRole('combobox', { name: 'Filter comments' });
  await filter.selectOption('active');
  await expect(pane.getByText('No comments match this filter.')).toBeVisible();
  await filter.selectOption('resolved');
  await pane.getByRole('button', { name: 'Reopen thread', exact: true }).click();
  await expect(pane.getByText('No comments match this filter.')).toBeVisible();
  await filter.selectOption('all');
  await expect(pane.getByRole('textbox', { name: 'Reply' })).toBeVisible();
  await expect(pane.getByText('Still here')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(pane.getByRole('listitem').getByText('Resolved', { exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+y');
  await expect(pane.getByRole('textbox', { name: 'Reply' })).toBeVisible();
});

test('[SHEETS-REVIEW-002] a comment shows its cell, full date, time and File Options author', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your name', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByLabel('Your name').fill('Morgan Lee');
  await options.getByRole('button', { name: 'OK' }).click();
  await comment(page, 'B2', 'Named review');
  await expect(messages(page).first()).toContainText('Morgan Lee');
  await expect(messages(page).first()).toContainText('B2');
  await expect(messages(page).first()).toContainText(/November 28, 2026.*4:21 PM/);
});

test('[SHEETS-REVIEW-003/008/009] a copied comment link finds a thread after its purple marker moves', async ({
  page,
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await newSpreadsheet(page);
  await comment(page, 'C3', 'Follows this cell');
  await expect(mark(page, 'C3')).toHaveCSS('border-top-color', 'rgb(135, 100, 184)');
  await messages(page).first().getByRole('button', { name: 'More options' }).click();
  await card(page).getByRole('menuitem', { name: 'Link to comment', exact: true }).click();
  await expect(page.getByText('Comment link copied', { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('at=comment%3A');

  await cell(page, 'A3').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: 'Insert', exact: true })
    .click();
  await page
    .getByRole('menu', { name: 'Insert', exact: true })
    .getByRole('menuitem', { name: '1 Row Above', exact: true })
    .click();
  await expect(mark(page, 'C3')).toHaveCount(0);
  await expect(mark(page, 'C4')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(mark(page, 'C3')).toBeVisible();
  await expect(mark(page, 'C4')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+y');
  await expect(mark(page, 'C4')).toBeVisible();
  await saved(page);

  const linked = await page.context().newPage();
  await linked.goto(link);
  const pane = linked.getByRole('complementary', { name: 'Comments', exact: true });
  await expect(linked.getByRole('textbox', { name: 'Name box' })).toHaveValue('C4');
  await expect(pane.getByRole('listitem').filter({ hasText: 'Follows this cell' })).toHaveAttribute(
    'aria-current',
    'true',
  );
});

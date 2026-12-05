import { expect, type Page, test } from '@playwright/test';

import { chooseImport, newSheet } from '../../../spec/acceptance/workbooks.ts';

import { insertComment } from './ribbon.ts';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const NOW = new Date('2026-11-28T16:21:00Z');

async function newSpreadsheet(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await newSheet(page);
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
  await expect(page.getByRole('status')).toHaveText('All changes saved');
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

test('the grid menu’s Comment on a cell with a thread replies to it', async ({ page }) => {
  await newSpreadsheet(page);
  await comment(page, 'B2', 'Is this right?');
  await page.clock.setFixedTime(new Date('2026-11-28T16:45:00Z'));

  await cell(page, 'B2').click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Cell actions' })
    .getByRole('menuitem', { name: 'Comment' })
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
    .getByRole('menuitem', { name: 'Comment' })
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

test('resolving a thread hides it and its triangle; undo brings it back', async ({ page }) => {
  await newSpreadsheet(page);
  await comment(page, 'B3', 'Fix the header');
  await card(page).getByRole('button', { name: 'Resolve' }).click();
  await expect(mark(page, 'B3')).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await cell(page, 'A1').click();
  await cell(page, 'B3').click();
  await expect(card(page)).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(mark(page, 'B3')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+y');
  await expect(mark(page, 'B3')).toHaveCount(0);

  // A new comment on the cell starts a new thread.
  await insertComment(page);
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type('Again');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(mark(page, 'B3')).toBeVisible();
  await expect(messages(page)).toHaveCount(1);
  await saved(page);
  await page.reload();
  await cell(page, 'B3').click();
  await expect(messages(page)).toHaveCount(1);
  await expect(messages(page).first()).toContainText('Again');
});

test('a message’s menu edits it and deletes it; the thread asks first', async ({ page }) => {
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

  // Delete the thread: asked first.
  await messages(page).first().getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const ask = page.getByRole('dialog', { name: 'Delete comment thread' });
  await expect(ask).toContainText('Delete this comment thread?');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(mark(page, 'B2')).toBeVisible();

  await messages(page).first().getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await ask.getByRole('button', { name: 'Delete' }).click();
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

test('times read as Sheets shows them, in the browser’s zone', async ({ page }) => {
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
  await expect(messages(page).first()).toContainText('Yesterday');
  await expect(messages(page).nth(1)).toContainText('Nov 24');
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
  await page.goto('/');
  const chooser = await chooseImport(page);
  const sheet = {
    id: 'sheet-1',
    name: 'Sheet1',
    color: null,
    hidden: false,
    layout: {
      rowCount: 1000,
      columnCount: 26,
      rows: [],
      columns: [],
      frozenRows: 1,
      frozenColumns: 1,
    },
    cells: [],
    formats: [],
    horizontal: [],
    vertical: [],
    merges: [],
  };
  const file = { format: 'usual-office/workbook', version: 2, sheets: [sheet] };
  await chooser.setFiles({
    name: 'Frozen.usheet',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await page
    .getByRole('dialog', { name: 'Import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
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

test('the card is Excel’s: Resolve thread, ⋯, and a reply box with send and ✕', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await cell(page, 'B2').click();
  await insertComment(page);
  const box = card(page).getByRole('textbox', { name: 'Comment' });
  await expect(box).toHaveAttribute('placeholder', 'Start a conversation');
  const send = card(page).getByRole('button', { name: 'Comment', exact: true });
  await expect(send).toHaveAttribute('title', /^Post comment \((Ctrl|⌘)\+Enter\)$/);
  await expect(send).toBeDisabled();
  await page.keyboard.type('Total');
  await expect(send).toBeEnabled();
  // Send is Excel's green once there is something to post.
  await expect(send).toHaveCSS('color', 'rgb(15, 124, 65)');
  await send.click();

  const first = messages(page).first();
  await expect(first.getByRole('button', { name: 'Resolve thread' })).toBeVisible();
  await first.getByRole('button', { name: 'More options' }).click();
  await expect(card(page).getByRole('menuitem')).toHaveText(['Edit comment', 'Delete thread']);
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

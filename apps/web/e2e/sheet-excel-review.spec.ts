import { addGrid, newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';
import { expect, type Page, test } from '@playwright/test';

import { choose, insertComment } from './ribbon.ts';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

async function newSpreadsheet(page: Page, width = 1512) {
  await page.setViewportSize({ width, height: 806 });
  await newSheetWorkbook(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

function tools(page: Page) {
  return page.getByRole('toolbar', { name: 'Review tools' });
}

function menu(page: Page, name: string) {
  return page.getByRole('menu', { name, exact: true });
}

function item(page: Page, menuName: string, name: string) {
  return menu(page, menuName).getByRole('menuitem', { name, exact: true });
}

function commentMark(page: Page, address: string) {
  return page.getByRole('img', { name: `Comment in ${address}`, exact: true });
}

function noteMark(page: Page, address: string) {
  return page.getByRole('img', { name: `Note in ${address}`, exact: true });
}

/** A note's yellow box beside its cell. */
function noteBox(page: Page, address: string) {
  return page.getByRole('note', { name: `Note on ${address}`, exact: true });
}

function card(page: Page) {
  return page.getByRole('dialog', { name: 'Comment', exact: true });
}

function commentsPane(page: Page) {
  return page.getByRole('complementary', { name: 'Comments', exact: true });
}

function nameBox(page: Page) {
  return page.getByRole('textbox', { name: 'Name box' });
}

async function openReview(page: Page) {
  await page.getByRole('tab', { name: 'Review', exact: true }).click();
}

async function select(page: Page, address: string) {
  await nameBox(page).fill(address);
  await page.keyboard.press('Enter');
  if (!address.includes(':')) await expect(nameBox(page)).toHaveValue(address);
}

/** Writes a new thread on a cell, by Insert comment's keys. */
async function comment(page: Page, address: string, text: string) {
  await select(page, address);
  await insertComment(page);
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type(text);
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(commentMark(page, address)).toBeVisible();
}

/** Notes › New Note on a cell: types the note and leaves the box, which saves it. */
async function note(page: Page, address: string, text: string) {
  await select(page, address);
  await choose(page, 'Notes', 'New Note');
  const box = noteBox(page, address).getByRole('textbox', { name: 'Note' });
  await expect(box).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(noteMark(page, address)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
}

test('[SHEETS-REVIEW-006] Review exposes grouped commands and a single Notes dropdown', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const tabs = page.getByRole('tablist', { name: 'Workbook commands' }).getByRole('tab');
  await expect(tabs).toHaveText([
    'Home',
    'Insert',
    'Page Layout',
    'Formulas',
    'Data',
    'Review',
    'View',
    'Help',
    'Draw',
  ]);
  await openReview(page);
  const ribbon = tools(page);
  for (const [group, names] of [
    [
      'Comments',
      ['New Comment', 'Show Comments', 'Previous Comment', 'Next Comment', 'Delete Comment'],
    ],
    ['Changes', ['Show Changes', 'Version History']],
    ['Proofing', ['Spelling', 'Workbook Statistics']],
    ['Notes', ['Notes']],
  ] as const) {
    const controls = ribbon.getByRole('group', { name: group, exact: true });
    for (const name of names)
      await expect(controls.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await ribbon.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(item(page, 'Notes', 'New Note')).toBeVisible();
});

test('[SHEETS-REVIEW-006] the ribbon writes, navigates and deletes comments', async ({ page }) => {
  await newSpreadsheet(page);
  await openReview(page);
  for (const name of ['Previous Comment', 'Next Comment', 'Delete Comment'])
    await expect(tools(page).getByRole('button', { name, exact: true })).toBeDisabled();
  await tools(page).getByRole('button', { name: 'New Comment', exact: true }).click();
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type('On A1');
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(commentMark(page, 'A1')).toBeVisible();

  await select(page, 'C2');
  await tools(page).getByRole('button', { name: 'New Comment', exact: true }).click();
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type('On C2');
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await comment(page, 'B4', 'On B4');

  // Next and Previous go through them in reading order, round, showing each one's card.
  await select(page, 'A1');
  await tools(page).getByRole('button', { name: 'Next Comment', exact: true }).click();
  await expect(nameBox(page)).toHaveValue('C2');
  await expect(card(page)).toContainText('On C2');
  await tools(page).getByRole('button', { name: 'Next Comment', exact: true }).click();
  await expect(nameBox(page)).toHaveValue('B4');
  await tools(page).getByRole('button', { name: 'Next Comment', exact: true }).click();
  await expect(nameBox(page)).toHaveValue('A1');
  await tools(page).getByRole('button', { name: 'Previous Comment', exact: true }).click();
  await expect(nameBox(page)).toHaveValue('B4');
  await expect(card(page)).toContainText('On B4');

  // Delete Comment deletes the selection's threads, and only those; undo brings them back.
  await select(page, 'A3');
  await expect(
    tools(page).getByRole('button', { name: 'Delete Comment', exact: true }),
  ).toBeDisabled();
  await select(page, 'A1:B4');
  await tools(page).getByRole('button', { name: 'Delete Comment', exact: true }).click();
  await expect(commentMark(page, 'A1')).toHaveCount(0);
  await expect(commentMark(page, 'B4')).toHaveCount(0);
  await expect(commentMark(page, 'C2')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(commentMark(page, 'A1')).toBeVisible();
  await expect(commentMark(page, 'B4')).toBeVisible();
});

test('[SHEETS-REVIEW-005] Changes shows saved bylines, values and sheet and range filters', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-28T16:21:00Z'));
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your name', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByLabel('Your name').fill('Morgan Lee');
  await options.getByRole('button', { name: 'OK' }).click();
  await select(page, 'B2');
  await page.keyboard.type('before\n');
  await select(page, 'B2');
  await page.keyboard.type('after\n');
  await addGrid(page);
  await page.keyboard.type('other sheet\n');
  await saved(page);
  await page.reload();
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Show Changes', exact: true }).click();
  const pane = page.getByRole('complementary', { name: 'Changes', exact: true });
  const cards = pane.getByRole('article');
  const edit = cards.filter({ hasText: 'after' });
  await expect(edit).toContainText('Morgan Lee');
  await expect(edit.getByText('Just now')).toHaveAttribute('title', 'November 28, 2026 at 4:21 PM');
  await expect(edit).toContainText('Edited Sheet1 B2');
  await expect(edit.getByRole('group', { name: 'Changed from before to after' })).toBeVisible();
  await expect(cards.filter({ hasText: 'other sheet' })).toBeVisible();
  await edit.getByRole('button', { name: 'B2', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Sheet1', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(nameBox(page)).toHaveValue('B2');

  const openFilters = () => pane.getByRole('button', { name: 'Filter changes' }).click();
  const filters = pane.getByRole('menu', { name: 'Filter changes' });
  await openFilters();
  await filters.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await pane
    .getByRole('menu', { name: 'Sheet', exact: true })
    .getByRole('menuitemradio', { name: 'Sheet1', exact: true })
    .click();
  await expect(cards.filter({ hasText: 'other sheet' })).toHaveCount(0);
  await expect(edit).toBeVisible();
  const rangeMenu = pane.getByRole('menu', { name: 'Range', exact: true });
  const range = rangeMenu.getByRole('textbox', { name: 'Filter by range' });
  async function applyRange(address: string) {
    await openFilters();
    await filters.getByRole('menuitem', { name: 'Range', exact: true }).click();
    await range.fill(address);
    await rangeMenu.getByRole('button', { name: 'Apply', exact: true }).click();
  }
  await applyRange('A1');
  await expect(pane.getByText('No changes to show.')).toBeVisible();
  await applyRange('B2:C5');
  await expect(edit).toBeVisible();

  await cell(page, 'B2').click({ button: 'right' });
  await item(page, 'Cell actions', 'Show Changes').click();
  await expect(pane.getByText('Sheet1 B2', { exact: true })).toBeVisible();
  await expect(edit).toBeVisible();
});

test('[SHEETS-REVIEW-007] Review opens the workbook’s local Version History', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('edited\n');
  await saved(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Version History', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Version History' })).toBeVisible();
});

test('[SHEETS-REVIEW-006] Workbook Statistics opens directly from Proofing', async ({ page }) => {
  await newSpreadsheet(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Workbook Statistics', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Workbook Statistics' })).toBeVisible();
});

test('the Comments pane lists the sheet’s threads by position; a thread selects its cell', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-28T16:21:00Z'));
  await newSpreadsheet(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Show Comments', exact: true }).click();
  const pane = commentsPane(page);
  await expect(pane.getByRole('heading', { name: 'Comments' })).toBeVisible();
  await expect(pane).toContainText('There are no comments in this file.');

  // New writes one on the active cell.
  await select(page, 'C3');
  await pane.getByRole('button', { name: 'New', exact: true }).click();
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type('Third');
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(commentMark(page, 'C3')).toBeVisible();
  await comment(page, 'B1', 'Second');
  await comment(page, 'A1', 'First');

  const threads = pane.getByRole('listitem');
  await expect(threads).toHaveCount(3);
  await expect(threads.nth(0)).toContainText('First');
  await expect(threads.nth(1)).toContainText('Second');
  await expect(threads.nth(2)).toContainText('Third');
  await expect(pane).not.toContainText('There are no comments in this file.');
  // The selected cell's thread is the current one.
  await expect(threads.nth(0)).toHaveAttribute('aria-current', 'true');
  await expect(threads.nth(0)).toContainText('November 28, 2026 at 4:21 PM');
  await expect(threads.nth(2)).not.toContainText('November 28, 2026 at 4:21 PM');

  await threads.nth(2).getByText('Third').click();
  await expect(nameBox(page)).toHaveValue('C3');
  await expect(threads.nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(threads.nth(2)).toContainText('November 28, 2026 at 4:21 PM');

  // A reply in the pane is the thread's.
  await threads.nth(2).getByRole('textbox', { name: 'Reply' }).click();
  await page.keyboard.type('Agreed');
  await threads.nth(2).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(threads.nth(2).getByRole('article')).toHaveCount(2);

  await pane.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toBeHidden();
});

test('[SHEETS-REVIEW-009] a note has a red corner marker and a yellow hover box', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await select(page, 'B2');
  await choose(page, 'Notes', 'New Note');
  const box = noteBox(page, 'B2');
  await expect(box.getByRole('textbox', { name: 'Note' })).toBeFocused();
  await page.keyboard.type('Check the total');
  // Leaving the box saves it.
  await cell(page, 'D6').click();
  await expect(box).toBeHidden();
  await expect(noteMark(page, 'B2')).toBeVisible();

  // The triangle is red, in the cell's top-right corner.
  const cellBox = await cell(page, 'B2').boundingBox();
  const markBox = await noteMark(page, 'B2').boundingBox();
  if (cellBox === null || markBox === null) throw new Error('Not drawn');
  expect(markBox.x + markBox.width).toBeCloseTo(cellBox.x + cellBox.width - 1, 0);
  expect(markBox.y).toBeCloseTo(cellBox.y, 0);
  await expect(noteMark(page, 'B2')).toHaveCSS('border-top-color', 'rgb(209, 52, 56)');

  // Hovering shows it beside the cell, with a line to it; moving away hides it.
  await cell(page, 'B2').hover();
  await expect(box).toHaveText('You: Check the total');
  await expect(box).toHaveCSS('background-color', 'rgb(255, 255, 225)');
  const shown = await box.boundingBox();
  expect(shown?.x).toBeGreaterThan(cellBox.x + cellBox.width);
  await expect(page.locator('.note-arrow')).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
  await cell(page, 'E8').hover();
  await expect(box).toBeHidden();

  // It is the file's: saved, and back after a reload.
  await saved(page);
  await page.reload();
  await expect(noteMark(page, 'B2')).toBeVisible();
  await cell(page, 'B2').hover();
  await expect(noteBox(page, 'B2')).toHaveText('You: Check the total');
});

test('Notes ⌄ has Excel’s eight items; Edit Note and Delete Note change the cell’s note', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Notes' }).click();
  await expect(menu(page, 'Notes').getByRole('menuitem')).toHaveText([
    'New Note',
    'Delete Note',
    'Previous Note',
    'Next Note',
    'Show/Hide Note',
    'Show All Notes',
    'Convert Note to Comment',
    'Convert All Notes',
  ]);
  // As Excel's, with no notes: only what has nothing to act on is disabled.
  for (const name of ['New Note', 'Previous Note', 'Next Note', 'Show All Notes'])
    await expect(item(page, 'Notes', name)).toBeEnabled();
  for (const name of [
    'Delete Note',
    'Show/Hide Note',
    'Convert Note to Comment',
    'Convert All Notes',
  ])
    await expect(item(page, 'Notes', name)).toBeDisabled();
  await page.keyboard.press('Escape');

  await note(page, 'C3', 'First draft');
  // On a cell with a note, New Note is Edit Note.
  await tools(page).getByRole('button', { name: 'Notes' }).click();
  await expect(item(page, 'Notes', 'New Note')).toHaveCount(0);
  await item(page, 'Notes', 'Edit Note').click();
  const box = noteBox(page, 'C3').getByRole('textbox', { name: 'Note' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('You:\nFirst draft');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Final');
  await page.keyboard.press('Escape');
  await cell(page, 'C3').hover();
  await expect(noteBox(page, 'C3')).toHaveText('Final');
  await cell(page, 'F9').hover();

  // Emptied, the note goes.
  await choose(page, 'Notes', 'Edit Note');
  await expect(box).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(noteMark(page, 'C3')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(noteMark(page, 'C3')).toBeVisible();

  await choose(page, 'Notes', 'Delete Note');
  await expect(noteMark(page, 'C3')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(noteMark(page, 'C3')).toBeVisible();
});

test('Previous and Next Note select and show each note in reading order, round', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  // Next Note with no notes does nothing.
  await choose(page, 'Notes', 'Next Note');
  await expect(nameBox(page)).toHaveValue('A1');

  await note(page, 'B5', 'Fifth row');
  await note(page, 'C1', 'Top right');
  await note(page, 'A2', 'Second row');
  await select(page, 'A1');
  await choose(page, 'Notes', 'Next Note');
  await expect(nameBox(page)).toHaveValue('C1');
  await expect(noteBox(page, 'C1')).toHaveText('You: Top right');
  await choose(page, 'Notes', 'Next Note');
  await expect(nameBox(page)).toHaveValue('A2');
  await expect(noteBox(page, 'A2')).toHaveText('You: Second row');
  await expect(noteBox(page, 'C1')).toBeHidden();
  await choose(page, 'Notes', 'Next Note');
  await expect(nameBox(page)).toHaveValue('B5');
  await choose(page, 'Notes', 'Next Note');
  await expect(nameBox(page)).toHaveValue('C1');
  await choose(page, 'Notes', 'Previous Note');
  await expect(nameBox(page)).toHaveValue('B5');
  await expect(noteBox(page, 'B5')).toHaveText('You: Fifth row');
  // Moving on hides it.
  await cell(page, 'E3').click();
  await expect(noteBox(page, 'B5')).toBeHidden();
});

test('[SHEETS-REVIEW-004] Show/Hide Note works independently of checked Show All Notes', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await note(page, 'B2', 'One');
  await note(page, 'D4', 'Two');

  await select(page, 'B2');
  await choose(page, 'Notes', 'Show/Hide Note');
  await cell(page, 'F8').click();
  await expect(noteBox(page, 'B2')).toHaveText('You: One');
  await expect(noteBox(page, 'D4')).toBeHidden();
  await select(page, 'B2');
  await choose(page, 'Notes', 'Show/Hide Note');
  await cell(page, 'F8').click();
  await expect(noteBox(page, 'B2')).toBeHidden();

  await choose(page, 'Notes', 'Show All Notes');
  await expect(noteBox(page, 'B2')).toHaveText('You: One');
  await expect(noteBox(page, 'D4')).toHaveText('You: Two');
  await expect(page.locator('.note-arrow')).toHaveCount(2);
  await select(page, 'B2');
  await choose(page, 'Notes', 'Show/Hide Note');
  await expect(noteBox(page, 'B2')).toBeHidden();
  await expect(noteBox(page, 'D4')).toBeVisible();
  await choose(page, 'Notes', 'Show/Hide Note');
  await expect(noteBox(page, 'B2')).toBeVisible();

  await tools(page).getByRole('button', { name: 'Notes' }).click();
  await expect(
    menu(page, 'Notes').getByRole('menuitemradio', { name: 'Show All Notes' }),
  ).toBeChecked();
  await menu(page, 'Notes').getByRole('menuitemradio', { name: 'Show All Notes' }).click();
  await expect(noteBox(page, 'B2')).toBeHidden();
  await expect(noteBox(page, 'D4')).toBeHidden();
});

test('Convert Note to Comment and Convert All Notes make threads of notes, as one change', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-28T16:21:00Z'));
  await newSpreadsheet(page);
  await openReview(page);
  await note(page, 'A1', 'Alpha');
  await note(page, 'B2', 'Beta');
  await note(page, 'C3', 'Gamma');

  await select(page, 'A1');
  await choose(page, 'Notes', 'Convert Note to Comment');
  await expect(noteMark(page, 'A1')).toHaveCount(0);
  await expect(commentMark(page, 'A1')).toBeVisible();
  await expect(card(page).getByRole('article')).toHaveCount(1);
  await expect(card(page).getByRole('article')).toContainText('You');
  await expect(card(page).getByRole('article')).toContainText('Alpha');

  await choose(page, 'Notes', 'Convert All Notes');
  for (const address of ['B2', 'C3']) {
    await expect(noteMark(page, address)).toHaveCount(0);
    await expect(commentMark(page, address)).toBeVisible();
  }
  await select(page, 'C3');
  await expect(card(page).getByRole('article')).toContainText('Gamma');
  await tools(page).getByRole('button', { name: 'Notes' }).click();
  await expect(item(page, 'Notes', 'Convert All Notes')).toBeDisabled();
  await page.keyboard.press('Escape');

  // One undo puts both notes back.
  await page.keyboard.press('ControlOrMeta+z');
  for (const address of ['B2', 'C3']) {
    await expect(noteMark(page, address)).toBeVisible();
    await expect(commentMark(page, address)).toHaveCount(0);
  }
  await expect(commentMark(page, 'A1')).toBeVisible();
});

test('Convert All Notes takes every sheet’s notes', async ({ page }) => {
  await newSpreadsheet(page);
  await openReview(page);
  await note(page, 'B2', 'On the first sheet');
  await addGrid(page);
  await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
  await note(page, 'C3', 'On the second sheet');
  await choose(page, 'Notes', 'Convert All Notes');
  await expect(commentMark(page, 'C3')).toBeVisible();
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await expect(commentMark(page, 'B2')).toBeVisible();
  await expect(noteMark(page, 'B2')).toHaveCount(0);
});

test('[SHEETS-REVIEW-004] the grid’s Notes submenu edits, shows, converts and deletes', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const cellMenu = () => page.getByRole('menu', { name: 'Cell actions' });
  const notesMenu = () => page.getByRole('menu', { name: 'Notes', exact: true });
  const openNotes = () => cellMenu().getByRole('menuitem', { name: 'Notes', exact: true }).click();
  await cell(page, 'B2').click({ button: 'right' });
  await expect(cellMenu().getByRole('menuitem', { name: 'Show Changes' })).toBeVisible();
  await expect(cellMenu().getByRole('menuitem', { name: 'Delete Note' })).toHaveCount(0);
  await expect(cellMenu().getByRole('menuitem', { name: 'Show/Hide Note' })).toHaveCount(0);
  await cellMenu().getByRole('menuitem', { name: 'New Note' }).click();
  await expect(noteBox(page, 'B2').getByRole('textbox', { name: 'Note' })).toBeFocused();
  await page.keyboard.type('From the menu');
  await page.keyboard.press('Escape');
  await expect(noteMark(page, 'B2')).toBeVisible();

  await cell(page, 'B2').click({ button: 'right' });
  await expect(cellMenu().getByRole('menuitem', { name: 'New Note' })).toHaveCount(0);
  await expect(cellMenu().getByRole('menuitem', { name: 'New Comment' })).toHaveCount(0);
  await openNotes();
  await notesMenu().getByRole('menuitem', { name: 'Show/Hide Note' }).click();
  await cell(page, 'E5').click();
  await expect(noteBox(page, 'B2')).toHaveText('You: From the menu');

  await cell(page, 'B2').click({ button: 'right' });
  await openNotes();
  await notesMenu().getByRole('menuitem', { name: 'Edit Note' }).click();
  await expect(noteBox(page, 'B2').getByRole('textbox', { name: 'Note' })).toBeFocused();
  await page.keyboard.type(', edited');
  await page.keyboard.press('Escape');
  await expect(noteBox(page, 'B2')).toHaveText('You: From the menu, edited');

  await cell(page, 'B2').click({ button: 'right' });
  await openNotes();
  await expect(
    notesMenu().getByRole('menuitem', { name: 'Convert Note', exact: true }),
  ).toBeEnabled();
  await notesMenu().getByRole('menuitem', { name: 'Delete Note' }).click();
  await expect(noteMark(page, 'B2')).toHaveCount(0);
  await expect(noteBox(page, 'B2')).toHaveCount(0);
});

test('the search finds Review’s commands and runs them', async ({ page }) => {
  await newSpreadsheet(page);
  const search = page.getByRole('combobox', { name: 'Search for tools, help, and more' });
  const actions = page
    .getByRole('listbox', { name: 'Search results' })
    .getByRole('group', { name: 'Actions' })
    .getByRole('option');
  async function finds(searches: [string, string][]) {
    for (const [query, name] of searches) {
      await search.fill(query);
      await expect(actions.first()).toHaveAccessibleName(name);
    }
  }
  await finds([
    ['new comment', 'New Comment'],
    ['show comments', 'Show Comments'],
    ['show changes', 'Show Changes'],
    ['workbook statistics', 'Workbook Statistics'],
    ['new note', 'New Note'],
    ['next note', 'Next Note'],
    ['previous note', 'Previous Note'],
    ['show all notes', 'Show All Notes'],
  ]);
  await search.fill('show comments');
  await expect(actions.first()).toContainText('Review');
  await page.keyboard.press('Enter');
  await expect(commentsPane(page)).toBeVisible();
  await commentsPane(page).getByRole('button', { name: 'Close' }).click();
  await search.fill('new note');
  await page.keyboard.press('Enter');
  await expect(noteBox(page, 'A1').getByRole('textbox', { name: 'Note' })).toBeFocused();
  await page.keyboard.type('A note');
  await page.keyboard.press('Escape');
  await comment(page, 'A1', 'A comment');

  // What acts on a comment or a note is found once there is one.
  await finds([
    ['next comment', 'Next Comment'],
    ['previous comment', 'Previous Comment'],
    ['delete comment', 'Delete Comment'],
    ['edit note', 'Edit Note'],
    ['delete note', 'Delete Note'],
    ['show/hide note', 'Show/Hide Note'],
    ['convert note to comment', 'Convert Note to Comment'],
    ['convert all notes', 'Convert All Notes'],
  ]);
  await search.fill('delete note');
  await page.keyboard.press('Enter');
  await expect(noteMark(page, 'A1')).toHaveCount(0);
});

test('narrow, Review’s groups go into ⋯ from the right', async ({ page }) => {
  await newSpreadsheet(page, 420);
  await openReview(page);
  await expect(tools(page).getByRole('group', { name: 'Comments' })).toBeVisible();
  await expect(tools(page).getByRole('group', { name: 'Notes' })).toBeHidden();
  await tools(page).getByRole('button', { name: 'More options' }).click();
  const more = menu(page, 'More options');
  await more.getByRole('menuitem', { name: 'Notes', exact: true }).click();
  await expect(menu(page, 'Notes').getByRole('menuitem', { name: 'New Note' })).toBeVisible();
});

test('[SHEETS-REVIEW-004] a new note uses the local author and its box moves and resizes', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Your name', exact: true }).click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await options.getByLabel('Your name').fill('Morgan Lee');
  await options.getByRole('button', { name: 'OK' }).click();
  await openReview(page);
  await select(page, 'B2');
  await choose(page, 'Notes', 'New Note');
  const box = noteBox(page, 'B2');
  const input = box.getByRole('textbox', { name: 'Note' });
  await expect(input).toHaveValue('Morgan Lee:\n');

  async function drag(name: string, dx: number, dy: number) {
    const handle = await box.getByRole('button', { name, exact: true }).boundingBox();
    if (!handle) throw new Error('Missing note handle');
    const { x, y } = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
    await expect(input).toBeFocused();
  }

  const original = await box.boundingBox();
  if (!original) throw new Error('Missing note box');
  await drag('Move Note', 50, 30);
  const moved = await box.boundingBox();
  expect(moved).toEqual({ ...original, x: original.x + 50, y: original.y + 30 });
  await drag('Resize Note', 60, 20);
  expect(await box.boundingBox()).toEqual({
    x: moved?.x,
    y: moved?.y,
    width: 270,
    height: 170,
  });
  await page.keyboard.type('Check this');
  await page.keyboard.press('Escape');
  await choose(page, 'Notes', 'Show/Hide Note');
  await expect(box).toHaveText('Morgan Lee: Check this');
  expect(await box.boundingBox()).toEqual({ x: moved?.x, y: moved?.y, width: 270, height: 170 });
  await saved(page);
  await page.reload();
  await cell(page, 'B2').hover();
  await expect(box).toHaveText('Morgan Lee: Check this');
});

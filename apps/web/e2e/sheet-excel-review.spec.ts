// Review, as Excel for the web's (spec/reference/excel, 70–74, 78): its split buttons and their
// menus, the Comments pane, notes on the grid, the grid menu's note items and Show Changes, and
// the search finding them all.

import { expect, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { choose, insertComment } from './ribbon.ts';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

async function newSpreadsheet(page: Page, width = 1512) {
  await page.setViewportSize({ width, height: 806 });
  await page.goto('/');
  await newSheet(page);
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
  await choose(page, 'Notes options', 'New Note');
  const box = noteBox(page, address).getByRole('textbox', { name: 'Note' });
  await expect(box).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(noteMark(page, address)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Cell input' })).toBeFocused();
}

async function saved(page: Page) {
  await expect(page.getByRole('status')).toHaveText('All changes saved');
}

test('Review follows Data, with Excel’s split buttons; Spelling, Accessibility and Protection left out', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const tabs = page.getByRole('tablist', { name: 'Workbook commands' }).getByRole('tab');
  await expect(tabs).toHaveText(['Home', 'Insert', 'Page Layout', 'Formulas', 'Data', 'Review']);
  await openReview(page);
  for (const name of ['Comment', 'Changes and History', 'Spelling and Statistics', 'Notes']) {
    await expect(tools(page).getByRole('button', { name, exact: true })).toBeVisible();
    await expect(tools(page).getByRole('button', { name: `${name} options` })).toBeVisible();
  }
  for (const name of ['Accessibility', 'Protection', 'Spelling'])
    await expect(tools(page).getByRole('button', { name, exact: true })).toHaveCount(0);
  // In Excel's order, left to right.
  const xs = [];
  for (const name of ['Comment', 'Changes and History', 'Spelling and Statistics', 'Notes'])
    xs.push((await tools(page).getByRole('button', { name, exact: true }).boundingBox())?.x ?? 0);
  expect(xs).toEqual(xs.toSorted((a, b) => a - b));
});

test('Comment ⌄: New Comment, Show Comments; Previous, Next and Delete only with comments', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Comment options' }).click();
  await expect(menu(page, 'Comment').getByRole('menuitem')).toHaveText([
    'New Comment',
    'Show Comments',
    'Previous Comment',
    'Next Comment',
    'Delete Comment',
  ]);
  await expect(item(page, 'Comment', 'New Comment')).toBeEnabled();
  await expect(item(page, 'Comment', 'Show Comments')).toBeEnabled();
  for (const name of ['Previous Comment', 'Next Comment', 'Delete Comment'])
    await expect(item(page, 'Comment', name)).toBeDisabled();
  await item(page, 'Comment', 'New Comment').click();
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type('On A1');
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(commentMark(page, 'A1')).toBeVisible();

  // The main part writes a new comment too.
  await select(page, 'C2');
  await tools(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(card(page).getByRole('textbox', { name: 'Comment' })).toBeFocused();
  await page.keyboard.type('On C2');
  await card(page).getByRole('button', { name: 'Comment', exact: true }).click();
  await comment(page, 'B4', 'On B4');

  // Next and Previous go through them in reading order, round, showing each one's card.
  await select(page, 'A1');
  await choose(page, 'Comment options', 'Next Comment');
  await expect(nameBox(page)).toHaveValue('C2');
  await expect(card(page)).toContainText('On C2');
  await choose(page, 'Comment options', 'Next Comment');
  await expect(nameBox(page)).toHaveValue('B4');
  await choose(page, 'Comment options', 'Next Comment');
  await expect(nameBox(page)).toHaveValue('A1');
  await choose(page, 'Comment options', 'Previous Comment');
  await expect(nameBox(page)).toHaveValue('B4');
  await expect(card(page)).toContainText('On B4');

  // Delete Comment deletes the selection's threads, and only those; undo brings them back.
  await select(page, 'A3');
  await tools(page).getByRole('button', { name: 'Comment options' }).click();
  await expect(item(page, 'Comment', 'Delete Comment')).toBeDisabled();
  await page.keyboard.press('Escape');
  await select(page, 'A1:B4');
  await choose(page, 'Comment options', 'Delete Comment');
  await expect(commentMark(page, 'A1')).toHaveCount(0);
  await expect(commentMark(page, 'B4')).toHaveCount(0);
  await expect(commentMark(page, 'C2')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(commentMark(page, 'A1')).toBeVisible();
  await expect(commentMark(page, 'B4')).toBeVisible();
});

test('Changes and History ⌄: Show Changes and Version History', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('first\n');
  await saved(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Changes and History options' }).click();
  await expect(menu(page, 'Changes and History').getByRole('menuitem')).toHaveText([
    'Show Changes',
    'Version History',
  ]);
  await expect(item(page, 'Changes and History', 'Show Changes')).toBeEnabled();
  await item(page, 'Changes and History', 'Version History').click();
  const versions = page.getByRole('complementary', { name: 'Version History' });
  await expect(versions.getByRole('button', { name: 'Current version' })).toBeVisible();
});

test('Spelling and Statistics ⌄ has Workbook Statistics, which its main part opens too', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Spelling and Statistics options' }).click();
  await expect(menu(page, 'Spelling and Statistics').getByRole('menuitem')).toHaveText([
    'Workbook Statistics',
  ]);
  await item(page, 'Spelling and Statistics', 'Workbook Statistics').click();
  const dialog = page.getByRole('dialog', { name: 'Workbook Statistics' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(dialog).toBeHidden();
  await tools(page).getByRole('button', { name: 'Spelling and Statistics', exact: true }).click();
  await expect(dialog).toBeVisible();
});

test('the Comments pane lists the sheet’s threads by position; a thread selects its cell', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await choose(page, 'Comment options', 'Show Comments');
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

  await threads.nth(2).getByText('Third').click();
  await expect(nameBox(page)).toHaveValue('C3');
  await expect(threads.nth(2)).toHaveAttribute('aria-current', 'true');

  // A reply in the pane is the thread's.
  await threads.nth(2).getByRole('textbox', { name: 'Reply' }).click();
  await page.keyboard.type('Agreed');
  await threads.nth(2).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(threads.nth(2).getByRole('article')).toHaveCount(2);

  await pane.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toBeHidden();
});

test('a note: New Note types it in a yellow box, marked by a red triangle; hovering shows it', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await select(page, 'B2');
  await tools(page).getByRole('button', { name: 'Notes', exact: true }).click();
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
  await expect(box).toHaveText('Check the total');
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
  await expect(noteBox(page, 'B2')).toHaveText('Check the total');
});

test('Notes ⌄ has Excel’s eight items; Edit Note and Delete Note change the cell’s note', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await tools(page).getByRole('button', { name: 'Notes options' }).click();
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
  await tools(page).getByRole('button', { name: 'Notes options' }).click();
  await expect(item(page, 'Notes', 'New Note')).toHaveCount(0);
  await item(page, 'Notes', 'Edit Note').click();
  const box = noteBox(page, 'C3').getByRole('textbox', { name: 'Note' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('First draft');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Final');
  await page.keyboard.press('Escape');
  await cell(page, 'C3').hover();
  await expect(noteBox(page, 'C3')).toHaveText('Final');
  await cell(page, 'F9').hover();

  // Emptied, the note goes.
  await choose(page, 'Notes options', 'Edit Note');
  await expect(box).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(noteMark(page, 'C3')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(noteMark(page, 'C3')).toBeVisible();

  await choose(page, 'Notes options', 'Delete Note');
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
  await choose(page, 'Notes options', 'Next Note');
  await expect(nameBox(page)).toHaveValue('A1');

  await note(page, 'B5', 'Fifth row');
  await note(page, 'C1', 'Top right');
  await note(page, 'A2', 'Second row');
  await select(page, 'A1');
  await choose(page, 'Notes options', 'Next Note');
  await expect(nameBox(page)).toHaveValue('C1');
  await expect(noteBox(page, 'C1')).toHaveText('Top right');
  await choose(page, 'Notes options', 'Next Note');
  await expect(nameBox(page)).toHaveValue('A2');
  await expect(noteBox(page, 'A2')).toHaveText('Second row');
  await expect(noteBox(page, 'C1')).toBeHidden();
  await choose(page, 'Notes options', 'Next Note');
  await expect(nameBox(page)).toHaveValue('B5');
  await choose(page, 'Notes options', 'Next Note');
  await expect(nameBox(page)).toHaveValue('C1');
  await choose(page, 'Notes options', 'Previous Note');
  await expect(nameBox(page)).toHaveValue('B5');
  await expect(noteBox(page, 'B5')).toHaveText('Fifth row');
  // Moving on hides it.
  await cell(page, 'E3').click();
  await expect(noteBox(page, 'B5')).toBeHidden();
});

test('Show/Hide Note keeps one shown; Show All Notes shows them all, and hides them again', async ({
  page,
}) => {
  await newSpreadsheet(page);
  await openReview(page);
  await note(page, 'B2', 'One');
  await note(page, 'D4', 'Two');

  await select(page, 'B2');
  await choose(page, 'Notes options', 'Show/Hide Note');
  await cell(page, 'F8').click();
  await expect(noteBox(page, 'B2')).toHaveText('One');
  await expect(noteBox(page, 'D4')).toBeHidden();
  await select(page, 'B2');
  await choose(page, 'Notes options', 'Show/Hide Note');
  await cell(page, 'F8').click();
  await expect(noteBox(page, 'B2')).toBeHidden();

  await choose(page, 'Notes options', 'Show All Notes');
  await expect(noteBox(page, 'B2')).toHaveText('One');
  await expect(noteBox(page, 'D4')).toHaveText('Two');
  await expect(page.locator('.note-arrow')).toHaveCount(2);
  await tools(page).getByRole('button', { name: 'Notes options' }).click();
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
  await choose(page, 'Notes options', 'Convert Note to Comment');
  await expect(noteMark(page, 'A1')).toHaveCount(0);
  await expect(commentMark(page, 'A1')).toBeVisible();
  await expect(card(page).getByRole('article')).toHaveCount(1);
  await expect(card(page).getByRole('article')).toContainText('You');
  await expect(card(page).getByRole('article')).toContainText('Alpha');

  await choose(page, 'Notes options', 'Convert All Notes');
  for (const address of ['B2', 'C3']) {
    await expect(noteMark(page, address)).toHaveCount(0);
    await expect(commentMark(page, address)).toBeVisible();
  }
  await select(page, 'C3');
  await expect(card(page).getByRole('article')).toContainText('Gamma');
  await tools(page).getByRole('button', { name: 'Notes options' }).click();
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
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Sheet2' })).toHaveAttribute('aria-selected', 'true');
  await note(page, 'C3', 'On the second sheet');
  await choose(page, 'Notes options', 'Convert All Notes');
  await expect(commentMark(page, 'C3')).toBeVisible();
  await page.getByRole('tab', { name: 'Sheet1' }).click();
  await expect(commentMark(page, 'B2')).toBeVisible();
  await expect(noteMark(page, 'B2')).toHaveCount(0);
});

test('the grid’s menu has New Note, Edit Note, Delete Note, Show/Hide Note and Show Changes', async ({
  page,
}) => {
  await newSpreadsheet(page);
  const cellMenu = () => page.getByRole('menu', { name: 'Cell actions' });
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
  await cellMenu().getByRole('menuitem', { name: 'Show/Hide Note' }).click();
  await cell(page, 'E5').click();
  await expect(noteBox(page, 'B2')).toHaveText('From the menu');

  await cell(page, 'B2').click({ button: 'right' });
  await cellMenu().getByRole('menuitem', { name: 'Edit Note' }).click();
  await expect(noteBox(page, 'B2').getByRole('textbox', { name: 'Note' })).toBeFocused();
  await page.keyboard.type(', edited');
  await page.keyboard.press('Escape');
  await expect(noteBox(page, 'B2')).toHaveText('From the menu, edited');

  await cell(page, 'B2').click({ button: 'right' });
  await cellMenu().getByRole('menuitem', { name: 'Delete Note' }).click();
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
    ['version history', 'Version History'],
    ['workbook statistics', 'Workbook Statistics'],
    ['new note', 'New Note'],
    ['next note', 'Next Note'],
    ['previous note', 'Previous Note'],
    ['show all notes', 'Show All Notes'],
  ]);
  await search.fill('show comments');
  await expect(actions.first()).toContainText('Review › Comment');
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
  await more.getByRole('menuitem', { name: 'Notes options', exact: true }).click();
  await expect(menu(page, 'Notes').getByRole('menuitem', { name: 'New Note' })).toBeVisible();
});

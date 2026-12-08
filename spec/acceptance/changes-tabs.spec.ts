// spec/changes "The log" for a document tab in the app: each edit and each undo is a change of
// the workbook's log, which another page with the tab open follows.
import { expect, type Page, test } from '@playwright/test';

import { newDocument, paragraphs, text } from './doc-fixtures.ts';

const saved = (page: Page) =>
  expect(page.getByRole('status').first()).toHaveText('Saved to this device');

/** Types at the end of the paragraph with this text. */
async function typeAfter(page: Page, paragraph: string, typed: string) {
  await text(page).getByText(paragraph, { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(typed);
}

test('[CHANGE-LOG-002, CHANGE-LOG-004] two pages editing one document keep both edits, and an undo is a change the other follows', async ({
  page,
  context,
}) => {
  await newDocument(page);
  await page.keyboard.insertText('First');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Second');
  await saved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(paragraphs(other)).toHaveText(['First', 'Second']);

  // Different paragraphs at once: neither edit is lost.
  await typeAfter(page, 'First', ' one');
  await typeAfter(other, 'Second', ' two');
  for (const p of [page, other])
    await expect(paragraphs(p)).toHaveText(['First one', 'Second two']);

  // Undone here, the other page shows it undone.
  await page.keyboard.press('Escape');
  await text(page).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraphs(page)).toHaveText(['First', 'Second two']);
  await expect(paragraphs(other)).toHaveText(['First', 'Second two']);
  await saved(other);

  // Each page's record of the tab is the log's: opened again, it is as both pages show it.
  await other.close();
  await page.reload();
  await expect(paragraphs(page)).toHaveText(['First', 'Second two']);
});

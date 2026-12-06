// Using the editor's ribbon, as Excel for the web's, in browser tests: by the names a person
// reads on it (spec/sheets/ribbon.md).

import type { Locator, Page } from '@playwright/test';

/** Home's controls. */
export function home(page: Page) {
  return page.getByRole('toolbar', { name: 'Formatting' });
}

export async function undo(page: Page) {
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
}

/** Redo, in Undo's menu. */
export async function redo(page: Page) {
  await page.getByRole('button', { name: 'Undo options' }).click();
  await page.getByRole('menu', { name: 'Undo' }).getByRole('menuitem', { name: 'Redo' }).click();
}

/**
 * Opens a dropdown by its button (`Borders options`, `Format`…) and chooses an item in it, then
 * in each submenu after it: `choose(page, 'Format', 'Hide & Unhide', 'Hide Rows')`.
 */
export async function choose(page: Page, button: string, ...items: string[]) {
  await page.getByRole('button', { name: button, exact: true }).click();
  for (const item of items) {
    await page
      .locator('[popover]:popover-open')
      .last()
      .getByRole('menuitem', { name: item, exact: true })
      .or(
        page
          .locator('[popover]:popover-open')
          .last()
          .getByRole('menuitemradio', { name: item, exact: true }),
      )
      .click();
  }
}

/** Use the Home menu to make a filter or take it off. */
export async function toggleFilter(page: Page) {
  await page.getByRole('button', { name: 'Sort & Filter', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Sort & Filter', exact: true })
    .getByRole('menuitemradio', { name: /^(Create )?Filter$/ })
    .click();
}

/** Convert to table, by its keys (Insert › Table is the Insert tab's). */
export async function convertToTable(page: Page) {
  await page.keyboard.press('ControlOrMeta+Alt+KeyT');
}

/** Insert comment, by its keys. */
export async function insertComment(page: Page) {
  await page.keyboard.press('ControlOrMeta+Alt+KeyM');
}

/** Insert link, by its keys. */
export async function insertLink(page: Page) {
  await page.keyboard.press('ControlOrMeta+KeyK');
}

export async function insertChart(page: Page, address: string) {
  const cell = page.getByRole('gridcell', { name: address, exact: true });
  // Right-click used to retain a range when the target cell lay inside it.
  if ((await cell.getAttribute('aria-selected')) !== 'true') await cell.click();
  const search = page.getByRole('combobox', { name: 'Search for tools, help, and more' });
  await search.fill('Insert chart');
  await page.getByRole('option', { name: 'Insert chart', exact: true }).click();
}

/**
 * Chooses an option in one of the dialogs' dropdowns (`Select.tsx`): opens it, then clicks the
 * option by its text.
 */
export async function selectIn(dropdown: Locator, option: string) {
  await dropdown.click();
  await dropdown
    .page()
    .locator('[role="listbox"]:popover-open')
    .getByRole('option', { name: option, exact: true })
    .click();
}

/** The options a dialog's dropdown lists, by their text: opens it, reads them, closes it. */
export async function optionsOf(dropdown: Locator): Promise<string[]> {
  await dropdown.click();
  const list = dropdown.page().locator('[role="listbox"]:popover-open');
  await list.getByRole('option').first().waitFor();
  const texts = await list.getByRole('option').allTextContents();
  await dropdown.press('Escape');
  return texts;
}

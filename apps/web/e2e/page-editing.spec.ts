// Editing a page as it is shown (decision 0022): the page's Home, Insert and Design tabs.

import { expect, type Locator, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

async function newSpreadsheet(page: Page) {
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
}

const ribbon = (page: Page) => page.getByRole('tablist', { name: 'Workbook commands' });
const panel = (page: Page) => page.getByRole('tabpanel');
const shown = (page: Page) => page.frameLocator('iframe[title="Page1"]');
const button = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });

/** A new page, with `html` applied from its code, then the code closed and Home chosen. */
async function pageWith(page: Page, html: string) {
  await newSpreadsheet(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();
  await page
    .getByRole('region', { name: 'Page Page1' })
    .getByRole('button', { name: 'Edit HTML' })
    .click();
  const code = page.getByRole('complementary', { name: 'Code' });
  await code.getByRole('textbox', { name: 'Page HTML' }).fill(html);
  await code.getByRole('button', { name: 'Apply' }).click();
  await code.getByRole('button', { name: 'Close code' }).click();
  await expect(code).toHaveCount(0);
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
}

/** Turns Edit mode on and selects an element of the page, by clicking it. */
async function select(page: Page, element: Locator) {
  const edit = button(page, 'Edit Page');
  await expect(edit).toHaveAttribute('aria-pressed', 'false');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await element.click();
  await expect(button(page, 'Delete Element')).toBeEnabled();
}

test('Home changes the selected element, and undo puts it back', async ({ page }) => {
  await pageWith(page, '<h1 style="font-weight: 400">Title</h1><p>Body</p>');
  const heading = shown(page).getByRole('heading', { name: 'Title' });
  await expect(heading).toBeVisible();
  // Nothing selected: the element's controls are off.
  await expect(button(page, 'Bold')).toBeDisabled();
  await select(page, heading);

  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Bold').click();
  await expect(heading).toHaveCSS('font-weight', '700');
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');

  await panel(page).getByRole('button', { name: 'Font Size list' }).click();
  await page.getByRole('menuitemradio', { name: '40', exact: true }).click();
  await expect(heading).toHaveCSS('font-size', '40px');
  await expect(panel(page).getByRole('combobox', { name: 'Font Size' })).toHaveValue('40');

  // A size typed.
  const size = panel(page).getByRole('combobox', { name: 'Font Size' });
  await size.fill('22');
  await size.press('Enter');
  await expect(heading).toHaveCSS('font-size', '22px');

  await button(page, 'Text Color options').click();
  await page
    .getByRole('dialog', { name: 'Text Color' })
    .getByRole('menuitemradio', { name: 'Blue', exact: true })
    .click();
  await expect(heading).toHaveCSS('color', 'rgb(0, 112, 192)');

  await button(page, 'Center').click();
  await expect(heading).toHaveCSS('text-align', 'center');
  await expect(button(page, 'Center')).toHaveAttribute('aria-pressed', 'true');

  await button(page, 'Corners').click();
  await page.getByRole('menuitemradio', { name: 'Medium' }).click();
  await expect(heading).toHaveCSS('border-top-left-radius', '8px');

  await button(page, 'Undo').click();
  await expect(heading).toHaveCSS('border-top-left-radius', '0px');
  await button(page, 'Undo').click();
  await expect(heading).not.toHaveCSS('text-align', 'center');
  await button(page, 'Undo').click();
  await expect(heading).not.toHaveCSS('color', 'rgb(0, 112, 192)');
  await button(page, 'Undo').click();
  await expect(heading).toHaveCSS('font-size', '40px');
  await button(page, 'Undo').click();
  await button(page, 'Undo').click();
  await expect(heading).toHaveCSS('font-weight', '400');
  await button(page, 'Redo').click();
  await expect(heading).toHaveCSS('font-weight', '700');
});

test('Delete Element takes the selected element out of the page', async ({ page }) => {
  await pageWith(page, '<h1>Title</h1><p>Body</p>');
  await select(page, shown(page).getByText('Body'));
  await button(page, 'Delete Element').click();
  await expect(shown(page).getByText('Body')).toHaveCount(0);
  await expect(button(page, 'Delete Element')).toBeDisabled();
  await expect(shown(page).getByRole('heading', { name: 'Title' })).toBeVisible();
});

test('Insert adds elements after the selected one, and values from sheets', async ({ page }) => {
  await newSpreadsheet(page);
  await page.keyboard.type('Revenue');
  await page.keyboard.press('Tab');
  await page.keyboard.type('1200\n');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Add' })
    .getByRole('menuitem', { name: 'HTML artifact' })
    .click();

  // Into an empty page: at its end, Edit mode then on.
  await ribbon(page).getByRole('tab', { name: 'Insert' }).click();
  await button(page, 'Heading').click();
  const heading = shown(page).getByRole('heading', { name: 'Heading' });
  await expect(heading).toBeVisible();
  await button(page, 'Divider').click();
  await expect(shown(page).getByRole('separator')).toBeAttached();

  // After the selected heading, before the divider.
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await expect(button(page, 'Edit Page')).toHaveAttribute('aria-pressed', 'true');
  await heading.click();
  await expect(button(page, 'Delete Element')).toBeEnabled();
  await ribbon(page).getByRole('tab', { name: 'Insert' }).click();
  await button(page, 'Text').click();
  await expect(shown(page).locator('body > *')).toHaveText(['Heading', 'Text', '']);
  // What was inserted is selected.
  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await expect(button(page, 'Delete Element')).toBeEnabled();
  await ribbon(page).getByRole('tab', { name: 'Insert' }).click();

  await button(page, 'Value from Sheet').click();
  const dialog = page.getByRole('dialog', { name: 'Value from Sheet' });
  const address = dialog.getByRole('textbox', { name: 'Cell' });
  await address.fill('B1');
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Name the sheet, as in Sheet1!B2.');
  await address.fill('Sheet1!B1');
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(shown(page).getByText('1200')).toBeVisible();

  await button(page, 'Table from Sheet').click();
  const tableDialog = page.getByRole('dialog', { name: 'Table from Sheet' });
  await tableDialog.getByRole('textbox', { name: 'Range' }).fill('Sheet1!A1:B1');
  await tableDialog.getByRole('button', { name: 'Insert' }).click();
  await expect(shown(page).getByRole('row')).toHaveText(['Revenue1200']);

  // An image too big is refused, and says so.
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Image').click();
  await (
    await chooser
  ).setFiles({
    name: 'big.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
  });
  await expect(page.getByRole('alert')).toContainText('up to 2 MB');

  const small = page.waitForEvent('filechooser');
  await button(page, 'Image').click();
  await (
    await small
  ).setFiles({
    name: 'dot.png',
    mimeType: 'image/png',
    // A 1 × 1 PNG.
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(shown(page).getByRole('img', { name: 'dot.png' })).toBeAttached();
});

test("Design changes the page's own background, text colour, font and width", async ({ page }) => {
  await pageWith(page, '<h1>Title</h1>');
  const body = shown(page).locator('body');
  await ribbon(page).getByRole('tab', { name: 'Design' }).click();

  await button(page, 'Background Color options').click();
  await page
    .getByRole('dialog', { name: 'Background Color' })
    .getByRole('menuitemradio', { name: 'Light Green' })
    .click();
  await expect(body).toHaveCSS('background-color', 'rgb(146, 208, 80)');

  await button(page, 'Text Color options').click();
  await page
    .getByRole('dialog', { name: 'Text Color' })
    .getByRole('menuitemradio', { name: 'Dark Red' })
    .click();
  await expect(body).toHaveCSS('color', 'rgb(192, 0, 0)');

  await panel(page).getByRole('button', { name: 'Font list' }).click();
  await page.getByRole('menuitemradio', { name: 'Serif' }).click();
  await expect(body).toHaveCSS('font-family', 'Georgia, serif');
  await expect(panel(page).getByRole('combobox', { name: 'Font' })).toHaveValue('Serif');

  await button(page, 'Width').click();
  await page.getByRole('menuitemradio', { name: 'Narrow' }).click();
  await expect(body).toHaveCSS('max-width', '720px');
  await button(page, 'Width').click();
  await page.getByRole('menuitemradio', { name: 'Full' }).click();
  await expect(body).toHaveCSS('max-width', 'none');

  await ribbon(page).getByRole('tab', { name: 'Home' }).click();
  await button(page, 'Undo').click();
  await expect(body).toHaveCSS('max-width', '720px');
});

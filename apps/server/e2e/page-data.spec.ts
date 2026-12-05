// A page changing cells of a file on the server (spec/pages/data.md), through the real Worker
// (`wrangler dev`): the change is the person's in the file's history (PAGES-DATA-004), a guest who
// may edit changes cells from it as the owner sees, and one who may only view cannot
// (PAGES-DATA-002).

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

const tab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab', { name, exact: true });
const shown = (page: Page) => page.frameLocator('iframe[title="Page1"]');

async function saved(page: Page) {
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
}

async function newPage(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1512, height: 806 } });
  return { context, page: await context.newPage() };
}

/** Counts each click on its button into Sheet1!A1, saying how it went. */
const COUNTER = `<button>Count</button><p id="a1"></p><p id="said"></p>
<script>
usual.onChange(() => usual.getCell('Sheet1!A1').then((cell) => {
  document.getElementById('a1').textContent = cell.display;
}));
document.querySelector('button').addEventListener('click', async () => {
  const [[a1]] = await usual.getRange('Sheet1!A1');
  usual.setCell('Sheet1!A1', String(Number(a1.value.value || 0) + 1)).then(
    () => { document.getElementById('said').textContent = 'made'; },
    (e) => { document.getElementById('said').textContent = e.message; },
  );
});
</script>`;

test("a page's change is the person's, seen by others, and refused to those who only view", async ({
  page,
  browser,
}) => {
  const email = `page-data-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await newSheet(page);
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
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
  await code.getByRole('textbox', { name: 'Page HTML' }).fill(COUNTER);
  await code.getByRole('button', { name: 'Apply' }).click();
  await code.getByRole('button', { name: 'Close code' }).click();
  await saved(page);
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await tab(page, 'Page1').click();

  // The owner's click: in the history, theirs.
  await shown(page).getByRole('button', { name: 'Count' }).click();
  await expect(shown(page).locator('#a1')).toHaveText('1');
  await saved(page);
  await page
    .getByRole('tablist', { name: 'Workbook commands' })
    .getByRole('tab', { name: 'Review' })
    .click();
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: 'Changes and History', exact: true })
    .click();
  const cards = page
    .getByRole('complementary', { name: 'Changes' })
    .getByRole('list', { name: 'Changes' })
    .getByRole('listitem');
  await expect(cards.first()).toContainText('Edited Sheet1 A1');
  await expect(cards.first()).toContainText(email);

  // A guest who may edit: their click changes the cell, the owner sees it.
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

  const guest = await newPage(browser);
  await guest.page.goto(url);
  const open = guest.page.getByRole('dialog', { name: 'Open a shared file' });
  await open.getByRole('textbox', { name: 'Your name' }).fill('Robin');
  await open.getByRole('button', { name: 'Open' }).click();
  await tab(guest.page, 'Page1').click();
  await shown(guest.page).getByRole('button', { name: 'Count' }).click();
  await expect(shown(guest.page).locator('#said')).toHaveText('made');
  await expect(shown(page).locator('#a1')).toHaveText('2');
  await expect(cards.first()).toContainText('Robin');

  // Made to only view: their click changes nothing.
  await page.getByRole('button', { name: 'Share' }).click();
  await share.getByRole('combobox', { name: 'Link permission' }).selectOption('view');
  await page.keyboard.press('Escape');
  await expect(share).toBeHidden();
  // Once the guest's copy knows (its ribbon can no longer be used).
  await expect(guest.page.locator('.x-ribbon-slot')).toHaveAttribute('inert', '');
  await shown(guest.page).getByRole('button', { name: 'Count' }).click();
  await expect(shown(guest.page).locator('#said')).toHaveText('You can only view this file');
  await expect(shown(page).locator('#a1')).toHaveText('2');
  await expect(shown(guest.page).locator('#a1')).toHaveText('2');
  await guest.context.close();
});

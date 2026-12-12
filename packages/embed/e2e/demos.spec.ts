// The embed's demo pages (examples/embed-script/demos.html): the playground opens a workbook each
// of the three ways, two editors on one page follow each other, and a page's own buttons and
// extension drive the editor. Each runs under the strict policy scripts/serve-embed.ts sends.
import { expect, type Page, test } from '@playwright/test';

const documentIn = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });

test('an editor can run its commands as soon as it is ready', async ({ page }) => {
  await page.goto('/');
  const ran = await page.evaluate(async () => {
    await globalThis.editor.ready;
    const ids = (await globalThis.editor.commands()).map((command) => command.id);
    return { bold: ids.includes('home.bold'), ran: await globalThis.editor.run('home.bold') };
  });
  expect(ran).toEqual({ bold: true, ran: true });
});

for (const way of ['mount', 'element', 'frame'] as const)
  test(`the playground opens a spreadsheet with ${way}, with the chrome it was given`, async ({
    page,
  }) => {
    await page.goto('/playground.html');
    await expect(page.locator('#status')).toHaveText(/^Open: /);
    await page
      .getByLabel(way === 'element' ? '<usual-office-workbook>' : `UsualOffice.${way}`)
      .check();
    await page.locator('select[name="file"]').selectOption('/samples/budget.xlsx');
    await page.locator('select[name="ribbon"]').selectOption('none');
    await page.getByLabel('statusBar').uncheck();
    await expect(page.locator('#code')).toContainText(
      way === 'element' ? 'ribbon="none"' : `UsualOffice.${way}(app`,
    );
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.locator('#status')).toHaveText(/^Open: /);
    const editor = way === 'frame' ? page.frameLocator('.stage iframe') : page;
    await expect(editor.getByRole('grid').first()).toBeVisible();
    await expect(editor.getByRole('tab', { name: 'Home', exact: true })).toHaveCount(0);
    await expect(page.locator('#commands option').nth(1)).toBeAttached();
  });

test('two editors on one page show what the other types', async ({ page }) => {
  await page.goto('/together.html');
  await expect(page.locator('#status')).toHaveText(/^Both open/);
  const [ada, grace] = [documentIn(page).first(), documentIn(page).last()];
  await ada.getByText('ALEX MORGAN').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' (Ada)');
  await expect(grace).toContainText('ALEX MORGAN (Ada)');

  // The workbook is in the address and on the device: a reload opens it as it was left.
  await page.reload();
  await expect(page.locator('#status')).toHaveText(/^Both open/);
  await expect(documentIn(page).last()).toContainText('ALEX MORGAN (Ada)');
});

test("a page's own buttons and an extension drive the editor", async ({ page }) => {
  await page.goto('/extension.html');
  await expect(page.locator('#status')).toHaveText(/^Open: /);
  await expect(page.locator('#commands')).toContainText('home.bold  Mod+Shift+B');
  await expect(page.locator('#commands')).toContainText('acme.snippets.signature  Mod+Alt+S');

  await documentIn(page).getByText('INVOICE #2026-114', { exact: true }).click();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Sign it' }).first().click();
  await expect(documentIn(page)).toContainText('Ada Lovelace, Analytical Engines Ltd.');
  await expect(page.locator('#status')).toHaveText('Ran acme.snippets.signature');
  await expect(page.locator('#changes')).toContainText('"own":true');

  // The extension's own ribbon tab, and its command there. (Its group on the Insert tab may be
  // folded into More options where the ribbon is narrow.)
  await page.getByRole('tab', { name: 'Acme', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Tools' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Count selected words' })).toBeVisible();
});

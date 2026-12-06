import { expect, test, type Page } from '@playwright/test';
import { newSheetWorkbook } from '../../../spec/acceptance/sheet-fixtures.ts';

const pane = (p: Page) => p.getByRole('complementary', { name: 'Manage Protection' });
const cell = (p: Page, a: string) => p.getByRole('gridcell', { name: a, exact: true });
async function review(p: Page) {
  await p.getByRole('tab', { name: 'Review', exact: true }).click();
}
async function formatProtection(p: Page) {
  await p.getByRole('button', { name: 'Format', exact: true }).click();
  await p.getByRole('menuitem', { name: 'Format Cells', exact: true }).click();
  const format = p.getByRole('complementary', { name: 'All formatting options' });
  await format.getByRole('tab', { name: 'Protection', exact: true }).click();
  return format;
}
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  await newSheetWorkbook(page);
});

test('SHEETS-PROTECT-001 hidden formulas, unlocked cells, pause and reload', async ({ page }) => {
  await cell(page, 'A1').click();
  await page.keyboard.type('=6*7\n');
  await cell(page, 'A1').click();
  const format = await formatProtection(page);
  await format.getByRole('checkbox', { name: 'Hidden' }).check();
  await cell(page, 'B1').click();
  await format.getByRole('checkbox', { name: 'Locked' }).uncheck();
  await review(page);
  await page.getByRole('button', { name: 'Manage Protection', exact: true }).click();
  await pane(page).getByRole('switch', { name: 'Protect sheet' }).check();
  await cell(page, 'A1').click();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  await expect(input).toHaveValue('');
  await expect(cell(page, 'A1')).toHaveText('42');
  await page.keyboard.type('x');
  await expect(page.getByRole('alert')).toContainText('This sheet is protected');
  await cell(page, 'B1').click();
  await page.keyboard.type('17\n');
  await expect(cell(page, 'B1')).toHaveText('17');
  await page.getByRole('button', { name: 'Pause Protection' }).click();
  await cell(page, 'A1').click();
  await expect(input).toHaveValue('=6*7');
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  await page.reload();
  await expect(cell(page, 'A1')).toHaveText('42');
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Bold', exact: true })).toBeDisabled();
});

test('SHEETS-PROTECT-001 named password ranges and workbook structure from Review and sheet tab', async ({
  page,
}) => {
  const tab = page.getByRole('tab', { name: 'Sheet1', exact: true });
  await tab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Manage Protection' }).click();
  await pane(page).getByRole('button', { name: 'Add range' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add range' });
  await dialog.getByLabel('Range name').fill('Inputs');
  await dialog.getByLabel('Range', { exact: true }).fill('B1:C2');
  await dialog.getByLabel('Range password (optional)').fill('hello');
  await dialog.getByLabel('Confirm password').fill('hello');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await pane(page).getByRole('switch').check();
  await cell(page, 'B1').click();
  await page.keyboard.press('F2');
  const unlock = page.getByRole('dialog', { name: 'Unlock Range' });
  await unlock.getByLabel('Password').fill('wrong');
  await unlock.getByRole('button', { name: 'OK' }).click();
  await expect(unlock.getByRole('alert')).toContainText('incorrect');
  await unlock.getByLabel('Password').fill('hello');
  await unlock.getByRole('button', { name: 'OK' }).click();
  await expect(unlock).toHaveCount(0);
  await page.keyboard.type('approved\n');
  await expect(cell(page, 'B1')).toHaveText('approved');
  await review(page);
  await page.getByRole('button', { name: 'Protect options' }).click();
  await page.getByRole('menuitemradio', { name: 'Protect Workbook' }).click();
  await page.getByRole('tab', { name: /Sheet1/ }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Rename…', exact: true })).toBeDisabled();
});

test('SHEETS-PROTECT-001 an authorized edit survives closing before the snapshot save', async ({
  page,
  context,
}) => {
  await review(page);
  await page.getByRole('button', { name: 'Manage Protection', exact: true }).click();
  await pane(page).getByRole('switch').check();
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  const reader = await context.newPage();
  await reader.goto(page.url());
  await expect(cell(reader, 'A1')).toBeVisible();

  await page.getByRole('button', { name: 'Pause Protection' }).click();
  await cell(page, 'A1').click();
  const input = page.getByRole('textbox', { name: 'Cell input' });
  await input.fill('Committed while paused');
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1_000);
  await page.evaluate(() => {
    for (const [target, name] of [
      [document, 'visibilitychange'],
      [window, 'pagehide'],
    ] as const)
      target.addEventListener(name, (event: Event) => event.stopImmediatePropagation(), {
        capture: true,
      });
  });
  await input.press('Enter');
  await expect(cell(page, 'A1')).toHaveText('Committed while paused');
  await page.close();

  await reader.reload();
  await expect(cell(reader, 'A1')).toHaveText('Committed while paused');
  await cell(reader, 'A1').click();
  await reader.keyboard.type('x');
  await expect(reader.getByRole('alert')).toContainText('This sheet is protected');
});

test('SHEETS-PROTECT-001 sheet password gates unprotect and pause', async ({ page }) => {
  await review(page);
  await page.getByRole('button', { name: 'Manage Protection', exact: true }).click();
  const manage = pane(page);
  await manage.getByRole('switch').check();
  await manage.getByText('Sheet protection password', { exact: true }).click();
  await manage.getByLabel('Password (optional)', { exact: true }).fill('sheet key');
  await manage.getByLabel('Confirm password').fill('different');
  await manage.getByRole('button', { name: 'Save' }).click();
  await expect(manage.getByRole('alert')).toContainText('do not match');
  await manage.getByLabel('Confirm password').fill('sheet key');
  await manage.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Pause Protection' }).click();
  const auth = page.getByRole('dialog', { name: 'Pause Protection' });
  await auth.getByLabel('Password').fill('bad');
  await auth.getByRole('button', { name: 'OK' }).click();
  await expect(auth.getByRole('alert')).toContainText('incorrect');
  await auth.getByLabel('Password').fill('sheet key');
  await auth.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('button', { name: 'Resume Protection' })).toBeVisible();
  await cell(page, 'A1').click();
  await page.keyboard.type('allowed\n');
  await expect(cell(page, 'A1')).toHaveText('allowed');
  await page.getByRole('button', { name: 'Resume Protection' }).click();
  await manage.getByRole('switch').click();
  const unprotect = page.getByRole('dialog', { name: 'Unprotect Sheet' });
  await expect(unprotect).toBeVisible();
  await unprotect.getByRole('button', { name: 'Cancel' }).click();
  await expect(manage.getByRole('switch')).toBeChecked();
});

test('SHEETS-PROTECT-001 the allowed actions control formatting independently of cell input', async ({
  page,
}) => {
  await review(page);
  await page.getByRole('button', { name: 'Protect options' }).click();
  await page.getByRole('menuitem', { name: 'Protect Sheet', exact: true }).click();
  const manage = pane(page);
  await expect(manage.getByRole('switch')).toBeChecked();
  await manage.getByText('Options', { exact: true }).click();
  await expect(manage.getByRole('checkbox')).toHaveCount(15);
  await expect(manage.getByRole('checkbox', { name: 'Select locked cells' })).toBeChecked();
  await expect(manage.getByRole('checkbox', { name: 'Select unlocked cells' })).toBeChecked();
  await manage.getByRole('checkbox', { name: 'Format cells', exact: true }).check();
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  const bold = page.getByRole('button', { name: 'Bold', exact: true });
  await bold.click();
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await cell(page, 'A1').click();
  await page.keyboard.type('x');
  await expect(page.getByRole('alert')).toContainText('This sheet is protected');
  await expect(cell(page, 'A1')).toHaveText('');
  await manage.getByRole('checkbox', { name: 'Format cells', exact: true }).uncheck();
  await expect(bold).toBeDisabled();
});

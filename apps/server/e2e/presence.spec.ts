// Presence through the real Worker (`wrangler dev`), its rooms passing it on (decision 0018): two
// browsers with one file of the server's open see where the other is, and Claude, an agent
// connected with OAuth, is seen where its scripts open the file and where they write.
//
// The marks are a picture of where the others are, kept out of the accessibility tree on purpose
// (`aria-hidden`: a screen reader would read them out at every move), so they cannot be found by
// role: the names by their text, the outlines, the pointer and the dots by the app's classes.

import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';

import { newSheet } from '../../../spec/acceptance/workbooks.ts';

import { CLAUDE_CALLBACK, connectApp } from './oauth.ts';
import { inFile, runOk } from './run.ts';

const VIEW = { width: 1512, height: 806 };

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

function cell(page: Page, address: string) {
  return page.getByRole('gridcell', { name: address, exact: true });
}

async function goTo(page: Page, address: string) {
  await page.getByRole('textbox', { name: 'Name box' }).fill(address);
  await page.keyboard.press('Enter');
}

async function saved(page: Page) {
  await expect(page.getByRole('status').first()).toHaveText('All changes saved');
}

async function newPage(browser: Browser) {
  const context = await browser.newContext({ viewport: VIEW });
  return { context, page: await context.newPage() };
}

/** A tab, clicked on its name (its right end opens its menu). */
async function openTab(page: Page, name: string) {
  await page.getByRole('tab', { name }).click({ position: { x: 8, y: 8 } });
  await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
}

const grid = (page: Page) => page.getByRole('grid', { name: 'Sheet' });
const outlines = (page: Page, kind: 'person' | 'read' | 'write') =>
  grid(page).locator(`.presence-outline[data-kind="${kind}"]`);
const dots = (page: Page, sheet: string) =>
  page.getByRole('tab', { name: sheet }).locator('.presence-dot');

const near = (a: number, b: number) => Math.abs(a - b) <= 2;

/** Whether `mark` lies around the cells `from` to `to` (each within a pixel or two). */
async function around(mark: Locator, from: Locator, to: Locator) {
  const [box, first, last] = await Promise.all([
    mark.boundingBox(),
    from.boundingBox(),
    to.boundingBox(),
  ]);
  if (box === null || first === null || last === null) return false;
  return (
    near(box.x, first.x) &&
    near(box.y, first.y) &&
    near(box.x + box.width, last.x + last.width) &&
    near(box.y + box.height, last.y + last.height)
  );
}

test.use({ viewport: VIEW });

test('people and Claude on one file see where each other is', async ({
  page,
  browser,
  baseURL,
}) => {
  const email = `presence-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await page.goto('/');
  await newSheet(page);
  await expect(grid(page)).toBeVisible();
  for (const row of [
    ['Region', 'Q1', 'Q2', 'Q3'],
    ['North', '120', '135', '150'],
    ['South', '90', '96', '101'],
    ['East', '140', '150', '149'],
  ]) {
    for (const [i, value] of row.entries()) {
      await page.keyboard.type(value);
      await page.keyboard.press(i === row.length - 1 ? 'Enter' : 'Tab');
    }
  }
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Sheet2' })).toBeVisible();
  await openTab(page, 'Sheet1');
  await saved(page);
  await page.getByRole('link', { name: 'Back to the workspace' }).click();
  await signIn(page, email);
  const backup = page.getByRole('dialog', { name: 'Back up your files' });
  await backup.getByRole('button', { name: 'Back up' }).click();
  await expect(backup).toBeHidden();
  await page.getByRole('link', { name: 'Untitled workbook' }).click();
  await expect(cell(page, 'A1')).toHaveText('Region');

  // Robin, a guest by a link that edits.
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
  await expect(cell(guest.page, 'A1')).toHaveText('Region');

  // Robin's selection, outlined in their colour, their name by its active cell's corner.
  await goTo(guest.page, 'C2:D4');
  const robin = outlines(page, 'person');
  await expect(robin).toHaveCount(1);
  await expect.poll(() => around(robin, cell(page, 'C2'), cell(page, 'D4'))).toBe(true);
  const tag = grid(page).getByText('Robin', { exact: true });
  await expect(tag).toHaveCSS('opacity', '1');
  // And the owner's in Robin's, by the name of their address.
  await goTo(page, 'A5');
  await expect(grid(guest.page).getByText(email.split('@')[0] ?? '', { exact: true })).toHaveCSS(
    'opacity',
    '1',
  );
  // A while after Robin moved, the name folds to a square on the corner.
  await expect(tag).toHaveCSS('opacity', '0', { timeout: 6000 });

  // Robin's mouse over E3, where it is in the owner's grid too.
  const e3 = await cell(guest.page, 'E3').boundingBox();
  if (e3 === null) throw new Error('E3 is not drawn');
  for (let step = 0; step <= 4; step++) {
    await guest.page.mouse.move(e3.x + 8 + step * 8, e3.y + 4 + step * 2);
  }
  const pointer = grid(page).locator('.presence-pointer[data-shown="true"]');
  await expect(pointer).toHaveCount(1);
  await expect(pointer.getByText('Robin', { exact: true })).toBeVisible();
  const here = await cell(page, 'E3').boundingBox();
  await expect
    .poll(async () => {
      const tip = await pointer.boundingBox();
      return (
        tip !== null &&
        here !== null &&
        tip.x >= here.x &&
        tip.x <= here.x + here.width &&
        tip.y >= here.y &&
        tip.y <= here.y + here.height
      );
    })
    .toBe(true);

  // Robin on the other sheet: their marks leave this one, a dot on its tab says where they are,
  // and the tab keeps its width.
  const sheet2 = page.getByRole('tab', { name: 'Sheet2' });
  const width = (await sheet2.boundingBox())?.width;
  await openTab(guest.page, 'Sheet2');
  await expect(dots(page, 'Sheet2')).toHaveCount(1);
  await expect(robin).toHaveCount(0);
  expect((await sheet2.boundingBox())?.width).toBe(width);
  await openTab(guest.page, 'Sheet1');
  await expect(dots(page, 'Sheet2')).toHaveCount(0);
  await expect(robin).toHaveCount(1);

  // Claude, signed in with OAuth as claude.ai's connector is, its code going back to claude.ai:
  // Claude's for sure, so drawn with its mark. Where its script opened the file (the first tab's
  // top-left), outlined dashed; where it writes, solid, on the cells it changed; on another
  // sheet, only a dot on its tab.
  const files = await page.request.get('/api/files');
  const { files: list } = (await files.json()) as { files: { id: string; name: string }[] };
  const file = list.find((f) => f.name === 'Untitled workbook')?.id ?? '';
  const claude = await connectApp(page, baseURL, 'Claude', CLAUDE_CALLBACK);
  await runOk(claude, inFile(file, "return wb.range('Sheet1!B2:D4').values;"));
  const read = outlines(page, 'read');
  await expect(read).toHaveCount(1);
  await expect.poll(() => around(read, cell(page, 'A1'), cell(page, 'A1'))).toBe(true);
  await expect(grid(page).getByText('Claude', { exact: true })).toBeVisible();
  await expect(grid(page).locator('.presence-pointer-name[data-brand="claude"] svg')).toBeVisible();
  await expect(outlines(guest.page, 'read')).toHaveCount(1);

  await runOk(claude, inFile(file, "wb.range('Sheet1!E1').setValues([['Q4'], [170]]);"));
  await expect(cell(page, 'E2')).toHaveText('170');
  const write = outlines(page, 'write');
  await expect(write).toHaveCount(1);
  await expect.poll(() => around(write, cell(page, 'E1'), cell(page, 'E2'))).toBe(true);
  // Done with the cells: a few seconds on, its outline is gone, its cursor and name stay.
  await expect(write).toHaveAttribute('data-done', 'true', { timeout: 6000 });
  await expect(write).toHaveCSS('opacity', '0');
  await expect(grid(page).getByText('Claude', { exact: true })).toBeVisible();

  await runOk(claude, inFile(file, "wb.range('Sheet2!A1:B2').setValues([[1, 2], [3, 4]]);"));
  await expect(dots(page, 'Sheet2')).toHaveCount(1);
  await expect(grid(page).locator('.presence-outline:not([data-kind="person"])')).toHaveCount(0);
  await expect(grid(page).getByText('Claude', { exact: true })).toHaveCount(0);
  await claude.close();

  // Robin closes the file: their marks go.
  await guest.context.close();
  await expect(robin).toHaveCount(0);
  await expect(grid(page).getByText('Robin', { exact: true })).toHaveCount(0);
});

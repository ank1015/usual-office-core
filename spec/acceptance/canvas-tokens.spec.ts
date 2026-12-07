// The Tokens tab (spec/canvas/tokens.md CANVAS-TOKEN-012, -013), in the app.
import { readFileSync } from 'node:fs';

import { type Page, expect, test } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 806 } });

type Stored = { frames: { id: string; html: string }[]; themes?: { name: string }[] };

/** The shown canvas tab's file as last saved. */
function stored(page: Page): Promise<Stored | undefined> {
  const tab = decodeURIComponent(new URL(page.url()).hash.split('/')[3]?.split('?')[0] ?? '');
  return page.evaluate(
    (id) =>
      new Promise<Stored | undefined>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const get = db.transaction('documents').objectStore('documents').get(id);
          get.addEventListener('error', () => reject(get.error));
          get.addEventListener('success', () => {
            db.close();
            const record = get.result as { content?: string } | undefined;
            resolve(record?.content ? (JSON.parse(record.content) as Stored) : undefined);
          });
        });
      }),
    tab,
  );
}

const themed = async (page: Page) =>
  (await stored(page))?.frames.filter((f) => f.html.includes('data-uo-theme="dark"')).length ?? 0;

async function newCanvas(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
}

test('CANVAS-TOKEN-013: picking the dark row with two frames selected themes both, one undo step', async ({
  page,
}) => {
  await newCanvas(page);
  const stage = page.getByRole('region', { name: 'Stage' });
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  for (const x of [120, 420]) {
    await page.getByRole('button', { name: 'Frame', exact: true }).click();
    await page.mouse.move(box.x + x, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(box.x + x + 240, box.y + 300, { steps: 4 });
    await page.mouse.up();
  }
  const rows = page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem');
  await expect(rows).toHaveCount(2);
  await rows.nth(0).click();
  await rows.nth(1).click({ modifiers: ['Shift'] });
  await expect(rows.and(page.locator('[aria-selected="true"]'))).toHaveCount(2);

  await page.getByRole('tab', { name: 'Tokens' }).click();
  await page.getByRole('button', { name: 'Add Theme' }).click();
  const name = page.getByRole('textbox', { name: 'Theme name' });
  await name.fill('dark');
  await name.press('Enter');
  const themes = page.getByRole('listbox', { name: 'Themes' });
  await themes.getByRole('option', { name: 'dark' }).click();
  await expect(themes.getByRole('option', { name: 'dark' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect.poll(() => themed(page)).toBe(2);

  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo/ }).click();
  await expect.poll(() => themed(page)).toBe(0);
  expect((await stored(page))?.themes?.map((t) => t.name)).toEqual(['dark']);
});

test('CANVAS-TOKEN-013: adding a radius token opens the dialog named radius-1 with 8px', async ({
  page,
}) => {
  await newCanvas(page);
  await page.getByRole('tab', { name: 'Tokens' }).click();
  await page.getByRole('button', { name: 'Add Token' }).click();
  await page.getByRole('menuitem', { name: 'Radius' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Token' });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('radius-1');
  await expect(dialog.getByRole('textbox', { name: 'Value' })).toHaveValue('8');
  await expect(dialog.getByRole('combobox', { name: 'Unit' })).toHaveValue('px');
});

test('CANVAS-TOKEN-012: the Tokens menu copies as CSS, Tailwind and Markdown, and exports a .md file', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newCanvas(page);
  await page.getByRole('tab', { name: 'Tokens' }).click();
  await page.getByRole('button', { name: 'Token Options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Copy as CSS' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Add Token' }).click();
  await page.getByRole('menuitem', { name: 'Color' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Token' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('primary');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();

  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const copyAs = async (item: string) => {
    await page.getByRole('button', { name: 'Token Options' }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  await copyAs('Copy as CSS');
  await expect.poll(clipboard).toBe(':root{--primary:#111111}');
  await copyAs('Copy as Tailwind');
  await expect.poll(clipboard).toBe('@theme {\n  --color-primary: #111111;\n}');
  await copyAs('Copy as Markdown');
  await expect.poll(clipboard).toContain('| `--primary` | `#111111` |');
  const markdown = await clipboard();

  await copyAs('Export…');
  const exporting = page.getByRole('dialog', { name: 'Export Tokens' });
  await exporting.getByRole('combobox', { name: 'Format' }).selectOption('md');
  const download = page.waitForEvent('download');
  await exporting.getByRole('button', { name: 'Export', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/ tokens\.md$/);
  expect(readFileSync(await file.path(), 'utf8')).toBe(markdown);
  await expect(exporting).toBeHidden();
});

test("CANVAS-TOKEN-013: the New Token dialog is a labelled dialog at the panels' scale", async ({
  page,
}) => {
  await newCanvas(page);
  await page.getByRole('tab', { name: 'Tokens' }).click();
  await page.getByRole('button', { name: 'Add Token' }).click();
  await page.getByRole('menuitem', { name: 'Color' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Token' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS('font-size', '12px');
  await expect(dialog.getByRole('heading', { name: 'New Token' })).toHaveCSS('font-size', '13px');
  const create = dialog.getByRole('button', { name: 'Create' });
  await expect(create).toHaveCSS('height', '28px');
  await expect(create).toHaveCSS('background-color', 'rgb(119, 25, 170)');
});

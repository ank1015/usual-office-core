// Keyboard shortcuts are commands a host can rebind (docs/vision.md, layer 4): the harness
// (apps/web/harness/src/keymap.tsx) gives `WorkbookEditor` a `keymap` and an extension with keys and ribbon
// groups, which a canvas's menubar shows.
import { expect, type Page, test } from '@playwright/test';

/** A new workbook with a document, then a tab of each of `kinds`: its ID. */
async function newWorkbook(page: Page, ...kinds: string[]): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  const book = /#\/book\/([^/]+)/.exec(page.url())?.[1];
  if (!book) throw new Error(`No workbook in ${page.url()}`);
  for (const kind of kinds) {
    const previous = page.url();
    await page.getByRole('button', { name: 'Add Document', exact: true }).click();
    await page.getByRole('menuitem', { name: `New ${kind}`, exact: true }).click();
    await expect.poll(() => page.url()).not.toBe(previous);
  }
  // Back at the document: the harness opens the tab last shown.
  await tab(page, 'Document 1').click();
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  return decodeURIComponent(book);
}

const keymap = [
  // Bold moves to ⌘⇧B / Ctrl+Shift+B: its own ⌘B no longer bolds.
  { keys: 'Mod+Shift+B', command: 'home.bold' },
  // Italic has no keys, and ⌘U / Ctrl+U is freed: neither does anything.
  { keys: [], command: 'home.italic' },
  { keys: 'Mod+U', command: null },
];

async function open(page: Page, book: string) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(
    `/harness/keymap.html?book=${book}&keymap=${encodeURIComponent(JSON.stringify(keymap))}`,
  );
}

const tab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: 'Documents' }).getByRole('tab', { name, exact: true });
const pressed = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).first();
const calls = (page: Page) => page.getByRole('status', { name: 'Host calls' });

test('a rebound shortcut runs its command in a document and a sheet, and a removed one does nothing', async ({
  page,
}) => {
  const book = await newWorkbook(page, 'Sheet');
  await open(page, book);

  // A document: the old keys do nothing, the new ones bold.
  await tab(page, 'Document 1').click();
  const text = page.getByRole('textbox', { name: 'Document', exact: true });
  await text.click();
  await page.keyboard.insertText('Shortcuts');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.press('ControlOrMeta+i');
  await page.keyboard.press('ControlOrMeta+u');
  // Keys pressed in order: had any of them acted, the next would see it.
  await page.keyboard.press('ControlOrMeta+Shift+b');
  await expect(pressed(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');
  await expect(pressed(page, 'Italic')).toHaveAttribute('aria-pressed', 'false');
  await expect(pressed(page, 'Underline')).toHaveAttribute('aria-pressed', 'false');
  await expect(text.getByRole('paragraph')).toHaveText(['Shortcuts']);

  // The host sees the keys in effect; a shortcut no control has is a command too.
  const keysOf = (id: string) =>
    page.evaluate(
      (wanted) => window.keymapEditor?.commands.list().find((c) => c.id === wanted)?.keys,
      id,
    );
  expect(await keysOf('home.bold')).toEqual(['Mod+Shift+B']);
  expect(await keysOf('home.italic')).toEqual([]);
  expect(await keysOf('home.underline')).toEqual([]);
  expect(await keysOf('acme.stamp')).toEqual(['Mod+Alt+J']);
  expect(await keysOf('home.align-left')).toEqual(['Mod+L']);
  // Run as its keys would: Mod+E centres the paragraph.
  expect(await page.evaluate(() => window.keymapEditor?.commands.run('home.center'))).toBe(true);
  await expect(text.getByRole('paragraph')).toHaveCSS('text-align', 'center');

  // Keyboard Shortcuts lists Bold's keys now, and no Italic.
  await page.keyboard.press('ControlOrMeta+/');
  const dialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  await dialog.getByRole('textbox', { name: 'Search shortcuts' }).fill('bold');
  const bold = dialog.getByRole('term').filter({ hasText: /^Bold$/ });
  await expect(bold).toHaveCount(1);
  await expect(bold.locator('xpath=following-sibling::dd')).toContainText('Shift');
  await dialog.getByRole('textbox', { name: 'Search shortcuts' }).fill('italic');
  await expect(dialog.getByText('No matching shortcuts')).toBeVisible();
  await page.keyboard.press('Escape');

  // A sheet: the same.
  await tab(page, 'Sheet1').click();
  const cell = page.getByRole('gridcell', { name: 'A1', exact: true });
  await cell.click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await cell.click();
  await page.keyboard.press('ControlOrMeta+b');
  await expect(pressed(page, 'Bold')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ControlOrMeta+Shift+b');
  await expect(pressed(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');
  expect(await keysOf('home.bold')).toEqual(['Mod+Shift+B']);
  // Its search box's hint is the keys it has.
  await expect(
    page.getByRole('combobox', { name: 'Search for tools, help, and more' }).first(),
  ).toHaveAttribute('placeholder', /\((Option|Alt) \+ Q\)$/);
});

test("an extension's keys run its command, and its groups show on a canvas's menubar", async ({
  page,
}) => {
  const book = await newWorkbook(page, 'Canvas');
  await open(page, book);

  // Its keys, in a document.
  await tab(page, 'Document 1').click();
  await page.getByRole('textbox', { name: 'Document', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+Alt+j');
  await expect(calls(page)).toHaveText('stamp doc');
  // Its canvas-only group is not on a document's ribbon.
  await expect(page.getByRole('tab', { name: 'Acme', exact: true })).toHaveCount(0);

  // A canvas has a menubar: the Insert group is at the end of Insert, under its name.
  await page.getByRole('tablist', { name: 'Documents' }).getByRole('tab').last().click();
  const menus = page.getByRole('menubar', { name: 'Menus' });
  await expect(menus).toBeVisible();
  await menus.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  const insert = page.getByRole('menu', { name: 'Insert' });
  await expect(insert.getByText('Acme', { exact: true })).toBeVisible();
  await insert.getByRole('menuitem', { name: /^Stamp/ }).click();
  await expect(calls(page)).toHaveText(['stamp doc', 'stamp canvas'].join('\n'));

  // A group for a menu the bar has not is a menu of its own, before Help.
  const names = menus.getByRole('menuitem');
  await expect(names.filter({ hasText: /^(Acme|Help)$/ })).toHaveText(['Acme', 'Help']);
  await menus.getByRole('menuitem', { name: 'Acme', exact: true }).click();
  await page
    .getByRole('menu', { name: 'Acme' })
    .getByRole('menuitem', { name: 'Canvas Tool' })
    .click();
  await expect(calls(page)).toHaveText(
    ['stamp doc', 'stamp canvas', 'canvas tool canvas'].join('\n'),
  );

  // Its keys work on the canvas too; a canvas's own commands are listed with theirs.
  await page.getByRole('region', { name: 'Stage' }).click();
  await page.keyboard.press('ControlOrMeta+Alt+j');
  await expect(calls(page)).toContainText('stamp canvas\ncanvas tool canvas\nstamp canvas');
  const undo = await page.evaluate(() =>
    window.keymapEditor?.commands.list().find((c) => c.id === 'edit.undo'),
  );
  expect(undo?.keys).toEqual(['Mod+Z']);
});

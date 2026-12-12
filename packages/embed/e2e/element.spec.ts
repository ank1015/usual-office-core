// The editor in `<usual-office-workbook>`'s shadow root (examples/embed-script/element.html)
// works as it does in the page: the caret goes where a click is, shortcuts act, menus, dialogs
// and the right-click menu open where they belong and are styled, the handle reads the
// selection; in a document, a sheet, a presentation and a canvas. The page's rules and the
// editor's do not meet.
import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test';

import type { EmbedEditor } from '../src/index.ts';

test.use({ viewport: { width: 1512, height: 900 } });

type Workbook = HTMLElement & { editor: EmbedEditor };

const documentText = (page: Page) => page.getByRole('textbox', { name: 'Document', exact: true });
const bold = (page: Page) => page.getByRole('button', { name: 'Bold', exact: true });

/** The element's page, once its editor shows `ready`. */
async function open(page: Page, query = '') {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || /Content Security Policy/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto(`/element.html${query}`);
  await expect(page.locator('#status')).toHaveText('Ready');
  return errors;
}

/** Lets the page read the clipboard where the browser lets a test grant it: Chromium by its
 * permissions, Firefox by its preferences (playwright.config.ts). WebKit asks the person, so a
 * test there does not read it. */
async function clipboard({
  context,
  browserName,
}: {
  context: BrowserContext;
  browserName: string;
}) {
  if (browserName === 'chromium')
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  return browserName !== 'webkit';
}

/** What the element's editor says is selected. */
function selected(page: Page) {
  return page.evaluate(() =>
    (document.querySelector('usual-office-workbook') as Workbook).editor.selection(),
  );
}

/** The box of an element, which must be shown. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator} is not shown`);
  return box;
}

/** A new tab of a kind, from the tab bar's Add Document menu. */
async function addTab(page: Page, item: string) {
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

/** Whether a popover or dialog is drawn by the editor's stylesheet: in the viewport, near
 * `near`, with a background of its own. */
async function expectStyledNear(shown: Locator, near: Locator) {
  await expect(shown).toBeVisible();
  const box = await boxOf(shown);
  const from = await boxOf(near);
  expect(box.width).toBeGreaterThan(60);
  expect(box.width).toBeLessThan(900);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  expect(Math.abs(box.x - from.x)).toBeLessThan(400);
  expect(Math.abs(box.y - (from.y + from.height))).toBeLessThan(80);
  const background = await shown.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(background).not.toBe('rgba(0, 0, 0, 0)');
}

test('a document: the caret where clicked, typing, shortcuts, undo and the selection', async ({
  page,
}) => {
  const errors = await open(page);
  const text = documentText(page);
  const name = text.getByText('ALEX MORGAN', { exact: true });
  await expect(name).toBeVisible();

  // A click after the name puts the caret at its end: what is typed goes there.
  const box = await boxOf(name);
  await page.mouse.click(box.x + box.width + 2, box.y + box.height / 2);
  await page.keyboard.type('!');
  await expect(text).toContainText('ALEX MORGAN!');
  const end = await selected(page);
  expect(end).toMatchObject({ kind: 'doc', focus: { at: 12 }, anchor: { at: 12 } });

  // A click in the middle of the name puts it there.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(async () => {
      const now = await selected(page);
      return now?.kind === 'doc' ? now.focus.at : -1;
    })
    .toBeGreaterThan(2);
  const middle = await selected(page);
  expect(middle?.kind === 'doc' && middle.focus.at).toBeLessThan(10);
  if (end?.kind === 'doc')
    expect(middle).toMatchObject({ focus: { paragraph: end.focus.paragraph } });

  // Shift+Home selects to the line's start; the handle reads the text selected.
  await page.mouse.click(box.x + box.width + 2, box.y + box.height / 2);
  await page.keyboard.press('Shift+Home');
  await expect
    .poll(async () => (await selected(page))?.kind === 'doc' && (await selected(page)))
    .toMatchObject({ text: 'ALEX MORGAN!' });

  // ⌘B makes the name bold or not, the ribbon shows it, and ⌘Z takes it back.
  const was = await bold(page).getAttribute('aria-pressed');
  const now = was === 'true' ? 'false' : 'true';
  await page.keyboard.press('ControlOrMeta+b');
  await expect(bold(page)).toHaveAttribute('aria-pressed', now);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(bold(page)).toHaveAttribute('aria-pressed', was ?? 'false');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(text).not.toContainText('ALEX MORGAN!');
  await expect(text).toContainText('ALEX MORGAN');
  expect(errors).toEqual([]);
});

test('a document: a ribbon menu, a dialog and the right-click menu open styled in place', async ({
  page,
}) => {
  const errors = await open(page);
  const text = documentText(page);
  const name = text.getByText('ALEX MORGAN', { exact: true });
  await name.click();

  // A ribbon dropdown opens under its button, drawn by the editor's stylesheet.
  const options = page.getByRole('button', { name: 'Line Spacing', exact: true });
  await options.click();
  const menu = page.locator('[popover]:popover-open').last();
  await expectStyledNear(menu, options);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  // A dialog opens in the middle, styled, and closes.
  await page.getByRole('button', { name: 'Paragraph Options', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Paragraph' });
  await expect(dialog).toBeVisible();
  const box = await boxOf(dialog);
  expect(box.width).toBeLessThan(1000);
  expect(box.x).toBeGreaterThan(50);
  expect(await dialog.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
    'rgba(0, 0, 0, 0)',
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();

  // The right-click menu opens at the pointer. Right-clicked again if a slow browser gave the
  // first to its own menu (the dialog was still closing).
  const at = await boxOf(name);
  const context = page
    .getByRole('menu')
    .filter({ has: page.getByRole('menuitem', { name: /Copy/ }) });
  await expect(async () => {
    await page.mouse.click(at.x + 10, at.y + at.height / 2, { button: 'right' });
    await expect(context).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const shown = await boxOf(context);
  expect(Math.abs(shown.x - (at.x + 10))).toBeLessThan(40);
  expect(await context.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
    'rgba(0, 0, 0, 0)',
  );
  await page.keyboard.press('Escape');
  await expect(context).toBeHidden();

  // A button's tooltip shows over it.
  await bold(page).hover();
  await expect(page.locator('.x-tooltip')).toHaveText(/^Bold/);
  await page.mouse.move(at.x, at.y + 300);

  // The keys the editor hears on the page: ⌘H opens Find and Replace; ⌃⌥ shows key tips.
  await name.click();
  await page.keyboard.press('ControlOrMeta+h');
  const replace = page.getByRole('dialog', { name: 'Find and Replace' });
  await expect(replace).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(replace).toBeHidden();
  await name.click();
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
  await page.keyboard.press(mac ? 'Control+Alt' : 'Meta+Alt');
  const tips = page.getByLabel('Ribbon key tips').locator('kbd');
  await expect(tips.first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tips).toHaveCount(0);

  // A link inserted with ⌘K shows its card when the pointer is over it, styled, by the link.
  const email = text.getByText(/^alex\.morgan@example\.com/);
  const mail = await boxOf(email);
  await page.mouse.click(mail.x + mail.width + 4, mail.y + mail.height / 2);
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('ControlOrMeta+k');
  const insert = page.getByRole('dialog', { name: 'Insert Link' });
  await expect(insert).toBeVisible();
  await insert.getByRole('textbox', { name: 'Address' }).fill('https://example.com/');
  await insert.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(insert).toBeHidden();
  const link = text.getByRole('link').first();
  await expect(link).toBeVisible();
  await link.hover();
  await expectStyledNear(page.getByRole('dialog', { name: 'Link', exact: true }), link);
  await page.mouse.move(at.x, at.y + 300);
  await page.keyboard.press('Escape');

  // Text selected with the pointer brings the mini toolbar, whose buttons act on it.
  const line = text.getByText(/^Software Engineer, Contoso/);
  const from = await boxOf(line);
  await page.mouse.move(from.x + 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 120, from.y + from.height / 2, { steps: 5 });
  await page.mouse.up();
  const mini = page.getByRole('toolbar', { name: 'Mini toolbar' });
  await expect(mini).toBeVisible();
  const italic = page.getByRole('button', { name: 'Italic', exact: true });
  await expect(italic.first()).toHaveAttribute('aria-pressed', 'false');
  await mini.getByRole('button', { name: 'Italic', exact: true }).click();
  await expect(italic.first()).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test("a document's print: its pages beside the editor in the shadow root, alone in print", async ({
  page,
}) => {
  const errors = await open(page);
  await documentText(page).getByText('ALEX MORGAN', { exact: true }).click();
  await page.keyboard.press('ControlOrMeta+p');
  const preview = page.getByRole('dialog', { name: 'Print Preview' });
  await expect(preview).toBeVisible();
  // The printed pages are the editor's, in its shadow root: none are added to the page's body.
  const printed = page.locator('section.doc-print');
  await expect(printed).toHaveCount(1);
  expect(
    await page.evaluate(() => ({
      inBody: document.body.querySelectorAll('.doc-print').length,
      inShadow: [
        ...(document.querySelector('usual-office-workbook')?.shadowRoot?.children ?? []),
      ].filter((child) => child.matches('.doc-print')).length,
    })),
  ).toEqual({ inBody: 0, inShadow: 1 });
  await expect(printed).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(printed).toBeVisible();
  await expect(printed).toContainText('ALEX MORGAN');
  await expect(page.locator('.uo-editor')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await preview.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(preview).toBeHidden();
  // The pages' `@page` sizes are an inline `<style>`, which this page's policy refuses, in the
  // page as in a shadow root (each browser says so in its words).
  expect(
    errors.filter(
      (error) =>
        !/Applying inline style|blocked an inline style|Refused to apply a stylesheet/.test(error),
    ),
  ).toEqual([]);
});

test('a sheet: a cell clicked, typed into, Enter, arrows and a formula', async ({ page }) => {
  const errors = await open(page, '?src=&status-bar=true');
  await expect(documentText(page)).toBeVisible();
  await addTab(page, 'New Sheet');
  const grid = page.getByRole('grid').first();
  await expect(grid).toBeVisible();

  await grid.getByRole('gridcell', { name: 'B2', exact: true }).click();
  await expect
    .poll(async () => (await selected(page))?.kind === 'sheet' && (await selected(page)))
    .toMatchObject({ kind: 'sheet', active: 'B2' });
  await page.keyboard.type('12');
  await page.keyboard.press('Enter');
  await expect(grid.getByRole('gridcell', { name: 'B2', exact: true })).toHaveText('12');
  await expect.poll(async () => (await selected(page)) as unknown).toMatchObject({ active: 'B3' });
  await page.keyboard.type('30');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await selected(page)) as unknown).toMatchObject({ active: 'B4' });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await selected(page)) as unknown).toMatchObject({ active: 'D4' });
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await selected(page)) as unknown).toMatchObject({ active: 'B4' });
  await page.keyboard.type('=B2+B3');
  await page.keyboard.press('Enter');
  await expect(grid.getByRole('gridcell', { name: 'B4', exact: true })).toHaveText('42');
  // ⌘Z takes the formula back.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(grid.getByRole('gridcell', { name: 'B4', exact: true })).toHaveText('');

  // ⌘F opens Find and Replace, whose tabs the arrow keys move between.
  await page.keyboard.press('ControlOrMeta+f');
  const find = page.getByRole('tablist', { name: 'Find and Replace' });
  await expect(find).toBeVisible();
  await find.getByRole('tab', { name: 'Find', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(find.getByRole('tab', { name: 'Replace', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(find).toBeHidden();
  expect(errors).toEqual([]);
});

test('a presentation: the title clicked and typed into, and bolded', async ({
  page,
  context,
  browserName,
}) => {
  const readable = await clipboard({ context, browserName });
  const errors = await open(page, '?src=&status-bar=true');
  await expect(documentText(page)).toBeVisible();
  await addTab(page, 'New Presentation');
  const slide = page.getByRole('img', { name: 'Slide', exact: true });
  await expect(slide).toBeVisible();
  const box = await boxOf(slide);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
  const field = page.getByRole('textbox', { name: 'Text', exact: true });
  await expect(field).toBeFocused();
  await page.keyboard.type('Plan for 2027');
  await expect
    .poll(async () => (await selected(page)) as unknown)
    .toMatchObject({
      kind: 'slides',
      objects: [expect.any(String)],
    });
  // Text selected with a drag brings the mini toolbar, whose buttons act on it.
  const y = box.y + box.height * 0.44;
  await page.mouse.move(box.x + box.width * 0.36, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 5 });
  await page.mouse.up();
  const mini = page.getByRole('toolbar', { name: 'Mini toolbar' });
  await expect(mini).toBeVisible();
  await mini.getByRole('button', { name: 'Italic', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Italic', exact: true }).first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('ControlOrMeta+z');
  await expect(field).toBeFocused();

  // ⌘A selects the title's text and ⌘C copies it.
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  if (readable)
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Plan for 2027');
  await page.keyboard.press('ControlOrMeta+b');
  await expect(bold(page)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(bold(page)).toHaveAttribute('aria-pressed', 'false');
  // Escape leaves the text with the title selected.
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();
  await expect(page.locator('.sl-selection')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a canvas: a frame drawn, selected and typed into, under a strict policy', async ({
  page,
  context,
  browserName,
}) => {
  const readable = await clipboard({ context, browserName });
  // The page's policy allows its own scripts and none inline. A canvas's frames take it (they
  // are `srcdoc`), so their runtime is a script of the page's origin; the policy allows inline
  // styles, which a design's are (scripts/serve-embed.ts). Any violation fails the test.
  const errors = await open(page, '?src=&status-bar=true&policy=canvas');
  expect(
    await page.evaluate(async () =>
      (await fetch(location.href)).headers.get('content-security-policy'),
    ),
  ).toMatch(/script-src 'self' 'wasm-unsafe-eval';/);
  await expect(documentText(page)).toBeVisible();
  await addTab(page, 'New Canvas');
  const stage = page.getByRole('region', { name: 'Stage' });
  const box = await boxOf(stage);
  const tools = page.getByRole('toolbar', { name: 'Tools' });
  await tools.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 250, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => (await selected(page)) as unknown)
    .toMatchObject({
      kind: 'canvas',
      frames: [expect.any(String)],
    });
  // The editor's keys, heard on the page: Delete takes the frame away and ⌘Z brings it back.
  await page.keyboard.press('Delete');
  await expect
    .poll(async () => (await selected(page)) as unknown)
    .toMatchObject({ kind: 'canvas', frames: [] });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.cv-frame iframe')).toHaveCount(1);
  await page.mouse.click(box.x + 150, box.y + 150);
  await expect
    .poll(async () => (await selected(page)) as unknown)
    .toMatchObject({ kind: 'canvas', frames: [expect.any(String)] });

  await tools.getByRole('button', { name: 'Text', exact: true }).click();
  await page.mouse.click(box.x + 150, box.y + 150);
  const frame = page.frameLocator('.cv-frame iframe');
  // The runtime is a file of the embed's, not inline.
  await expect(frame.locator('script[data-uo-runtime]')).toHaveAttribute(
    'src',
    /\/vendor\/usual-office\/assets\/canvas-runtime-[\w-]+\.js$/,
  );
  const text = frame.locator('p[data-uo-drawing="text"]');
  await expect(text).toBeFocused();
  await page.keyboard.type('Hello canvas');
  await expect(text).toHaveText('Hello canvas');
  // Escape leaves the text; the frame's element stays picked, and ⌘Z takes the text away.
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => (await selected(page)) as unknown)
    .toMatchObject({
      kind: 'canvas',
      elements: [expect.any(String)],
    });
  // A picture of the text, made from the live frame: copied as PNG.
  await page.keyboard.press('ControlOrMeta+Shift+c');
  if (readable)
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await navigator.clipboard.read()).flatMap((item) => [...item.types]),
        ),
      )
      .toContain('image/png');
  expect(errors).toEqual([]);
});

/** What the page's loud rules would change of an element. */
const style = (locator: Locator) =>
  locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.color, background: s.backgroundColor, border: s.borderTopStyle };
  });

test("the page's rules and the editor's do not meet", async ({ page }) => {
  await open(page, '?loud');
  await expect(documentText(page)).toBeVisible();
  // The page's `button` rule reaches its own buttons only.
  await page.evaluate(() => {
    const own = document.createElement('button');
    own.id = 'own';
    own.textContent = 'The page’s';
    document.querySelector('header')?.append(own);
  });
  expect(await style(page.locator('#own'))).toEqual({
    color: 'rgb(255, 0, 0)',
    background: 'rgb(255, 255, 0)',
    border: 'dashed',
  });
  expect(await style(bold(page))).not.toMatchObject({ color: 'rgb(255, 0, 0)' });
  expect(await style(bold(page))).not.toMatchObject({ border: 'dashed' });
  // Nor its paragraph rule the document's paragraphs, nor its menu rule the editor's menus.
  const paragraph = documentText(page).getByRole('paragraph').first();
  expect(await paragraph.evaluate((el) => getComputedStyle(el).marginLeft)).not.toBe('40px');
  await page.getByRole('button', { name: 'Line Spacing', exact: true }).click();
  const menu = page.locator('[popover]:popover-open').last();
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe(
    'rgb(255, 0, 0)',
  );
  await page.keyboard.press('Escape');

  // The editor's stylesheet changes nothing of the page: its header keeps the page's font.
  const header = page.locator('body > header');
  const font = await header.evaluate((el) => {
    const s = getComputedStyle(el);
    return { family: s.fontFamily, size: s.fontSize, color: s.color, padding: s.paddingLeft };
  });
  expect(font).toEqual({
    family: 'system-ui, sans-serif',
    size: '14px',
    color: 'rgb(0, 0, 0)',
    padding: '12px',
  });
  expect(await page.locator('#status').evaluate((el) => getComputedStyle(el).fontSize)).toBe(
    '14px',
  );
});

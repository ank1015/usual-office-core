// Presence (docs/vision.md, layer 4, phase 5): each kind of tab publishes its selection as the
// person moves, the editor sends it with its author and tab over the host's channel, and draws
// everyone else's on the tab shown, in their colour with their name, changing nothing.
import { expect, type Page, test } from '@playwright/test';

type Kind = 'Document' | 'Sheet' | 'Canvas' | 'Presentation';

/** A new workbook from the workspace, shown at a new tab of `kind` (a document: its first). */
async function newWorkbook(page: Page, kind: Kind): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Document', exact: true })).toBeVisible();
  const book = /#\/book\/([^/]+)/.exec(page.url())?.[1];
  if (!book) throw new Error(`No workbook in ${page.url()}`);
  if (kind !== 'Document') {
    const previous = page.url();
    await page.getByRole('button', { name: 'Add Document', exact: true }).click();
    await page.getByRole('menuitem', { name: `New ${kind}`, exact: true }).click();
    await expect.poll(() => page.url()).not.toBe(previous);
  }
  // The new tab is the one shown, and so the one the harness opens it at.
  await expect(page.getByRole('status')).toHaveText('Saved to this device');
  return decodeURIComponent(book);
}

/** The harness's editor for a new workbook at a tab of `kind`. */
async function harness(page: Page, kind: Kind) {
  const book = await newWorkbook(page, kind);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/harness/presence.html?book=${book}`);
}

type Selected = { kind: string; tab: string } & Record<string, unknown>;
/** What the harness (apps/web/harness/src/presence.tsx) puts on its window. */
type Harness = {
  published: Record<string, unknown>[];
  setPeers: (peers: unknown[]) => void;
  selections: (Selected | null)[];
  /** Set once the editor gives its handle. */
  editorSelection?: () => Selected | undefined;
};

/** What the editor says is selected, three ways: they agree. */
async function selected(page: Page): Promise<Selected | undefined> {
  return page.evaluate(() => {
    const own = window as unknown as Harness;
    // Before the editor gives its handle, nothing is selected yet.
    if (!own.editorSelection) return undefined;
    const handle = JSON.stringify(own.editorSelection());
    const told = JSON.stringify(own.selections.at(-1) ?? undefined);
    const sent = own.published.at(-1);
    if (handle !== told) return { kind: 'disagree', tab: 'on', handle, told };
    if (handle !== JSON.stringify(sent?.['selection']))
      return { kind: 'disagree', tab: 'sent', handle, sent };
    const selection = own.editorSelection();
    if (selection && sent?.['tab'] !== selection.tab) return { kind: 'disagree', tab: 'tab', sent };
    return selection;
  });
}

/** A field of what the editor published last. */
function published(page: Page, field: string) {
  return page.evaluate((f) => (window as unknown as Harness).published.at(-1)?.[f], field);
}

const ada = { id: 'peer-ada', kind: 'person', name: 'Ada Lovelace' };

function setPeers(page: Page, peers: unknown[]) {
  return page.evaluate((p) => (window as unknown as Harness).setPeers(p), peers);
}

/** Ada's marks, by the name the editor gives them. */
const marks = (page: Page) => page.locator('.uo-editor [data-peer="peer-ada"]');

/** Ada is drawn with her name, then not on another tab, then not once she has left. */
async function drawnOnlyHere(page: Page, selection: Selected) {
  await setPeers(page, [{ author: ada, tab: selection.tab, selection }]);
  await expect(marks(page)).toHaveCount(1);
  await expect(marks(page)).toContainText('Ada Lovelace');
  await expect(marks(page).locator('.uo-peer-tag')).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'People in this workbook' }).getByRole('listitem'),
  ).toHaveAccessibleName('Ada Lovelace');

  // Another tab's selection is not drawn here.
  await setPeers(page, [
    { author: ada, tab: 'another-tab', selection: { ...selection, tab: 'another-tab' } },
  ]);
  await expect(marks(page)).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'People in this workbook' })).toBeVisible();

  // Back here, then gone.
  await setPeers(page, [{ author: ada, tab: selection.tab, selection }]);
  await expect(marks(page)).toHaveCount(1);
  await setPeers(page, []);
  await expect(marks(page)).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'People in this workbook' })).toHaveCount(0);
}

test('a document publishes its selection and draws others’ carets', async ({ page }) => {
  await harness(page, 'Document');
  const document = page.getByRole('textbox', { name: 'Document', exact: true });
  await document.click();
  await page.keyboard.insertText('Hello world');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');

  await expect.poll(async () => (await selected(page))?.['text']).toBe('world');
  const mine = await selected(page);
  if (!mine) throw new Error('Nothing selected');
  expect(mine).toMatchObject({ kind: 'doc', anchor: { at: 11 }, focus: { at: 6 }, text: 'world' });
  const paragraph = (mine['anchor'] as { paragraph: string }).paragraph;
  expect(await published(page, 'author')).toMatchObject({
    kind: 'person',
    name: 'You',
  });

  // Ada has "Hello" selected: a highlight and her caret, with her name.
  const hers = {
    kind: 'doc',
    tab: mine.tab,
    anchor: { paragraph, at: 0 },
    focus: { paragraph, at: 5 },
    text: 'Hello',
  };
  await setPeers(page, [{ author: ada, tab: mine.tab, selection: hers }]);
  await expect(marks(page).locator('.uo-peer-highlight').first()).toBeVisible();
  await expect(marks(page).locator('.uo-peer-caret')).toBeVisible();
  await drawnOnlyHere(page, hers);

  // Nothing of it is the document's, nor this person's selection.
  await expect(document.getByRole('paragraph')).toHaveText(['Hello world']);
  expect(await selected(page)).toEqual(mine);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await selected(page))?.['text']).toBe('');
  await expect(document.getByRole('paragraph')).toHaveText(['Hello world']);
});

test('a sheet publishes its ranges and outlines others’', async ({ page }) => {
  await harness(page, 'Sheet');
  const cell = (address: string) => page.getByRole('gridcell', { name: address, exact: true });
  await cell('A1').click();
  await page.keyboard.type('Kept\n');
  await cell('B2').click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');

  await expect.poll(async () => (await selected(page))?.['ranges']).toEqual(['B2:C3']);
  const mine = await selected(page);
  if (!mine) throw new Error('Nothing selected');
  expect(mine).toMatchObject({ kind: 'sheet', active: 'B2', ranges: ['B2:C3'] });
  expect(mine['sheet']).toEqual(expect.any(String));

  const hers = { ...mine, active: 'D5', ranges: ['A1:B2', 'D5'] };
  await setPeers(page, [{ author: ada, tab: mine.tab, selection: hers }]);
  await expect(marks(page).locator('.uo-peer-outline')).toHaveCount(2);
  // A selection of another sheet is not drawn on this one.
  await setPeers(page, [{ author: ada, tab: mine.tab, selection: { ...hers, sheet: 'other' } }]);
  await expect(marks(page)).toHaveCount(0);
  await drawnOnlyHere(page, hers);

  await expect(cell('A1')).toHaveText('Kept');
  expect(await selected(page)).toEqual(mine);
  await expect(page.getByRole('textbox', { name: 'Name box' })).toHaveValue('B2');
});

test('a canvas publishes its frames and outlines others’', async ({ page }) => {
  await harness(page, 'Canvas');
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await expect.poll(async () => (await selected(page))?.kind).toBe('canvas');
  expect(await selected(page)).toMatchObject({ frames: [], elements: [] });

  // A frame drawn is selected.
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  const box = await stage.boundingBox();
  if (!box) throw new Error('No stage');
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 220, { steps: 4 });
  await page.mouse.move(box.x + 400, box.y + 320, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.cv-frame')).toHaveCount(1);
  await expect.poll(async () => (await selected(page))?.['frames']).toHaveLength(1);
  const mine = await selected(page);
  if (!mine) throw new Error('Nothing selected');
  expect(mine).toMatchObject({ kind: 'canvas', page: expect.any(String), elements: [] });

  await setPeers(page, [{ author: ada, tab: mine.tab, selection: mine }]);
  await expect(marks(page).locator('.uo-peer-outline')).toHaveCount(1);
  // On another page of the canvas, it is not drawn.
  await setPeers(page, [{ author: ada, tab: mine.tab, selection: { ...mine, page: 'other' } }]);
  await expect(marks(page)).toHaveCount(0);
  await drawnOnlyHere(page, mine);

  await expect(page.locator('.cv-frame')).toHaveCount(1);
  expect(await selected(page)).toEqual(mine);
  // Pressing the bare stage lets the frame go.
  await stage.click({ position: { x: 40, y: 40 } });
  await expect.poll(async () => (await selected(page))?.['frames']).toEqual([]);
});

test('a presentation publishes its objects and outlines others’', async ({ page }) => {
  await harness(page, 'Presentation');
  const slide = page.getByRole('application', { name: 'Slide editor' });
  await expect(slide).toBeVisible();
  await expect.poll(async () => (await selected(page))?.['slide']).toEqual(expect.any(String));
  expect(await selected(page)).toMatchObject({ kind: 'slides', objects: [] });

  // Tab selects the slide's first object.
  await slide.focus();
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await selected(page))?.['objects']).toHaveLength(1);
  const mine = await selected(page);
  if (!mine) throw new Error('Nothing selected');
  const slides = page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
  await expect(slides).toHaveCount(1);

  await setPeers(page, [{ author: ada, tab: mine.tab, selection: mine }]);
  await expect(marks(page).locator('rect')).toHaveCount(1);
  // On another slide, it is not drawn.
  await setPeers(page, [{ author: ada, tab: mine.tab, selection: { ...mine, slide: 'other' } }]);
  await expect(marks(page)).toHaveCount(0);
  await drawnOnlyHere(page, mine);

  await expect(slides).toHaveCount(1);
  expect(await selected(page)).toEqual(mine);
});

test('the tab sent is the tab shown', async ({ page }) => {
  await harness(page, 'Document');
  await expect.poll(async () => (await selected(page))?.kind).toBe('doc');
  await page.getByRole('button', { name: 'Add Document', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Sheet', exact: true }).click();
  await expect.poll(async () => (await selected(page))?.kind).toBe('sheet');
  const sheet = await selected(page);
  expect(await published(page, 'tab')).toBe(sheet?.tab);
});

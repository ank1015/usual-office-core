// The canvas tab and its stage (spec/canvas/stage.md CANVAS-STAGE-001…035, and
// spec/canvas/import-export.md CANVAS-IO-001, -002), in the app as it ships.
import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 1512, height: 806 } });

/** A new workbook with a canvas tab added and shown. */
async function newCanvas(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  return stage;
}

const tool = (page: Page, name: string) =>
  page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name, exact: true });
const layer = (page: Page, name: string) =>
  page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem', { name: new RegExp(name) });
const zoom = (page: Page) => page.getByRole('textbox', { name: 'Zoom percentage' });

/** Drags on the stage between two points relative to its top-left. */
async function drag(page: Page, stage: Locator, from: [number, number], to: [number, number]) {
  const box = await stage.boundingBox();
  if (!box) throw new Error('The stage is not shown');
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + (from[0] + to[0]) / 2, box.y + (from[1] + to[1]) / 2, { steps: 3 });
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 3 });
  await page.mouse.up();
}

async function click(page: Page, stage: Locator, at: readonly [number, number], shift = false) {
  const box = await stage.boundingBox();
  if (!box) throw new Error('The stage is not shown');
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.click(box.x + at[0], box.y + at[1]);
  if (shift) await page.keyboard.up('Shift');
}

/** Two frames drawn with the Frame tool, at 100 % on an empty page. */
async function twoFrames(page: Page, stage: Locator) {
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  await tool(page, 'Frame').click();
  await drag(page, stage, [400, 100], [600, 250]);
}

test('CANVAS-STAGE-001 a canvas opens as a tab with its menubar, tools, sidebars and zoom', async ({
  page,
}) => {
  await newCanvas(page);
  await expect(page.getByRole('tab', { name: 'Canvas 1' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const menubar = page.getByRole('menubar');
  for (const name of ['File', 'Edit', 'View', 'Insert', 'Object', 'Text', 'Arrange', 'Help'])
    await expect(menubar.getByRole('menuitem', { name, exact: true })).toBeVisible();
  // The floating toolbar: Select (Hand in its menu), Frame, Shapes, Pen, Text and Comment.
  for (const name of ['Select', 'Frame', 'Rectangle', 'Pen', 'Text', 'Comment'])
    await expect(tool(page, name)).toBeVisible();
  await expect(tool(page, 'Select')).toHaveAttribute('aria-pressed', 'true');
  await tool(page, 'Shape Tools').click();
  await page.getByRole('menuitemradio', { name: /^Ellipse/ }).click();
  await expect(tool(page, 'Ellipse')).toHaveAttribute('aria-pressed', 'true');
  await expect(tool(page, 'Rectangle')).toHaveCount(0);
  await tool(page, 'Select Tools').click();
  await page.getByRole('menuitemradio', { name: /^Hand/ }).click();
  await expect(tool(page, 'Hand')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('listbox', { name: 'Pages' }).getByRole('option')).toHaveText([
    'Page 1',
  ]);
  await expect(page.getByRole('tab', { name: 'Layers' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true');
  await expect(zoom(page)).toHaveValue('100%');
});

test('CANVAS-STAGE-002 a menu opens from the menubar and runs its command', async ({ page }) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByRole('menuitem', { name: /^Select All/ }).click();
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Frame 2')).toHaveAttribute('aria-selected', 'true');
});

test('CANVAS-STAGE-008 the Frame tool draws a frame, and one undo takes it away', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await expect(tool(page, 'Select')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox', { name: 'Width' })).toHaveValue('200');
  await expect(page.getByRole('textbox', { name: 'Height' })).toHaveValue('150');
  await stage.press('ControlOrMeta+z');
  await expect(layer(page, 'Frame 1')).toHaveCount(0);
});

test('CANVAS-STAGE-010 ⇧-click adds a frame to the selection and takes it out', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  await click(page, stage, [150, 150]);
  await click(page, stage, [450, 150], true);
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Frame 2')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('textbox', { name: 'X', exact: true })).toHaveAttribute(
    'placeholder',
    'Mixed',
  );
  await click(page, stage, [150, 150], true);
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'false');
  await expect(layer(page, 'Frame 2')).toHaveAttribute('aria-selected', 'true');
});

test('CANVAS-STAGE-010 the Design pane moves the selected frame in one batch', async ({ page }) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  const x = page.getByRole('textbox', { name: 'X', exact: true });
  const before = await x.inputValue();
  await x.fill('500');
  await x.press('Enter');
  await expect(x).toHaveValue('500');
  await stage.press('ControlOrMeta+z');
  await expect(x).toHaveValue(before);
});

test('CANVAS-STAGE-011 a marquee touching one corner selects the frame', async ({ page }) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  await click(page, stage, [700, 500]);
  await expect(layer(page, 'Frame 2')).toHaveAttribute('aria-selected', 'false');
  await drag(page, stage, [700, 400], [580, 230]);
  await expect(layer(page, 'Frame 2')).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'false');
});

test('CANVAS-STAGE-003 the zoom box takes a typed zoom', async ({ page }) => {
  await newCanvas(page);
  await zoom(page).fill('250');
  await zoom(page).press('Enter');
  await expect(zoom(page)).toHaveValue('250%');
  await page.getByRole('button', { name: 'Zoom Out' }).click();
  await expect(zoom(page)).toHaveValue('200%');
});

test('CANVAS-STAGE-004 Zoom to Fit fits one small frame at 125 %', async ({ page }) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [200, 200]);
  await stage.press('Shift+Digit1');
  await expect(zoom(page)).toHaveValue('125%');
});

test('CANVAS-STAGE-029 Full Screen shows the stage alone, and Escape brings the rest back', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await page.getByRole('button', { name: 'Full Screen' }).click();
  await expect(page.getByRole('menubar')).toBeHidden();
  await expect(page.getByRole('toolbar', { name: 'Tools' })).toBeHidden();
  await stage.press('Escape');
  await expect(page.getByRole('menubar')).toBeVisible();
});

test('CANVAS-STAGE-026 a page added and switched to', async ({ page }) => {
  const stage = await newCanvas(page);
  await page.getByRole('button', { name: 'Add Page' }).click();
  const pages = page.getByRole('listbox', { name: 'Pages' }).getByRole('option');
  await expect(pages).toHaveText(['Page 1', 'Page 2']);
  await expect(pages.nth(1)).toHaveAttribute('aria-selected', 'true');
  await pages.first().click();
  await expect(pages.first()).toHaveAttribute('aria-selected', 'true');
  await expect(stage).toBeVisible();
});

test('CANVAS-IO-002 a link to a frame opens its page and selects the frame', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  await page.getByRole('button', { name: 'Add Page' }).click();
  await page.getByRole('listbox', { name: 'Pages' }).getByRole('option').first().click();
  await click(page, stage, [150, 150]);
  await stage.press('ControlOrMeta+l');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\?page=[\w-]+&frame=[\w-]+$/);
  // Elsewhere in the workbook, the link brings the canvas, its page and the frame back.
  await page.getByRole('listbox', { name: 'Pages' }).getByRole('option').nth(1).click();
  await page.goto(link);
  await page.reload();
  await expect(
    page.getByRole('listbox', { name: 'Pages' }).getByRole('option').first(),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
});

test('CANVAS-IO-002 a link to the canvas already shown goes to its frame', async ({ page }) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  const tab = decodeURIComponent(new URL(page.url()).hash.split('/')[3]?.split('?')[0] ?? '');
  await expect.poll(() => storedFrameIds(page, tab)).toHaveLength(1);
  const [frame] = (await storedFrameIds(page, tab)) ?? [];
  await page.getByRole('button', { name: 'Add Page' }).click();
  const pages = page.getByRole('listbox', { name: 'Pages' }).getByRole('option');
  await expect(pages.nth(1)).toHaveAttribute('aria-selected', 'true');
  // A link followed while the canvas shows, as from a comment or another document.
  await page.evaluate((id) => {
    window.location.hash = `${window.location.hash.split('?')[0]}?frame=${id}`;
  }, frame ?? '');
  await expect(pages.first()).toHaveAttribute('aria-selected', 'true');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
});

/** The shown canvas tab's anchors as last saved. */
function savedAnchors(page: Page): Promise<{ id: string; name: string }[]> {
  const tab = decodeURIComponent(new URL(page.url()).hash.split('/')[3]?.split('?')[0] ?? '');
  return page.evaluate(
    (id) =>
      new Promise<{ id: string; name: string }[]>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const get = db.transaction('documents').objectStore('documents').get(id);
          get.addEventListener('error', () => reject(get.error));
          get.addEventListener('success', () => {
            db.close();
            const content = (get.result as { content?: string } | undefined)?.content;
            const file = content
              ? (JSON.parse(content) as { anchors?: { id: string; name: string }[] })
              : {};
            resolve(file.anchors ?? []);
          });
        });
      }),
    tab,
  );
}

test('CANVAS-IO-002 a link to an element selects it and flies to it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 80], [1000, 600]);
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(
    '<!DOCTYPE html><html><head></head><body style="margin:0"><h3 style="margin:20px;width:120px">Pro</h3></body></html>',
  );
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const h3 = page.frameLocator('.cv-frame iframe').locator('h3');
  const at = await h3.boundingBox();
  if (!at) throw new Error('no h3');
  await page.mouse.click(at.x + 20, at.y + at.height / 2);
  await expect(layer(page, 'Pro')).toHaveAttribute('aria-selected', 'true');
  // The element menu's Copy Link (CANVAS-LINK-008) makes the element's anchor. The clipboard is
  // the machine's, which parallel tests share, so the address is made from the saved anchor.
  // A right-click the frame does not answer in time gets the frame's menu: then it is made again.
  let anchor = '';
  await expect(async () => {
    await page.mouse.click(at.x + 20, at.y + at.height / 2);
    await page.mouse.click(at.x + 20, at.y + at.height / 2, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Context menu' });
    await expect(menu.getByRole('menuitem', { name: 'Create Component' })).toBeVisible({
      timeout: 1000,
    });
    await menu.getByRole('menuitem', { name: 'Copy Link', exact: true }).click();
    await expect
      .poll(async () => (anchor = (await savedAnchors(page))[0]?.id ?? ''), { timeout: 3000 })
      .not.toBe('');
  }).toPass();
  const link = `${page.url().split('?')[0]}?at=${anchor}`;
  await page.goto(link);
  await page.reload();
  await expect(layer(page, 'Pro')).toHaveAttribute('aria-selected', 'true');
  // The element, not its frame, is fitted: it sits at the middle of the stage.
  const area = await stage.boundingBox();
  if (!area) throw new Error('The stage is not shown');
  await expect
    .poll(async () => {
      const box = await h3.boundingBox();
      return box ? Math.abs(box.x + box.width / 2 - (area.x + area.width / 2)) : Infinity;
    })
    .toBeLessThan(40);
});

/** How many frames a canvas tab's stored record holds. */
async function storedFrames(page: Page, tab: string): Promise<number> {
  const ids = await storedFrameIds(page, tab);
  return ids === undefined ? -1 : ids.length;
}

/** The ids of a canvas tab's frames as last saved; `undefined` when it has no record. */
function storedFrameIds(page: Page, tab: string): Promise<string[] | undefined> {
  return page.evaluate(
    (id) =>
      new Promise<string[] | undefined>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const get = db.transaction('documents').objectStore('documents').get(id);
          get.addEventListener('error', () => reject(get.error));
          get.addEventListener('success', () => {
            db.close();
            const content = (get.result as { content?: string } | undefined)?.content;
            resolve(
              content
                ? ((JSON.parse(content) as { frames?: { id: string }[] }).frames ?? []).map(
                    (f) => f.id,
                  )
                : undefined,
            );
          });
        });
      }),
    tab,
  );
}

test('CANVAS-IO-001 an edit made just before switching tabs is saved', async ({ page }) => {
  await page.clock.install();
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  await expect(layer(page, 'Frame 1')).toBeVisible();
  await expect(page.getByText('Saved to this device')).toBeVisible();
  const tab = decodeURIComponent(new URL(page.url()).hash.split('/')[3]?.split('?')[0] ?? '');
  // Deleted and left with the clock stopped: the save after paint never runs, so only leaving
  // the tab can save the deletion.
  await page.clock.pauseAt(Date.now() + 1000);
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    const doc = [...document.querySelectorAll('[role="tab"]')].find(
      (t) => t.textContent?.trim() === 'Document 1',
    );
    (doc as HTMLElement).click();
  });
  await expect(page.getByRole('tab', { name: 'Document 1' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect.poll(() => storedFrames(page, tab)).toBe(0);
  await page.clock.resume();
  await page.reload();
  await page.getByRole('tab', { name: 'Canvas 1' }).click();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
  await expect(page.getByRole('tree', { name: 'Layers' }).getByRole('treeitem')).toHaveCount(0);
});

test('CANVAS-IO-001 two browser tabs editing one canvas keep both their frames', async ({
  page,
  context,
}) => {
  const stage = await newCanvas(page);
  const other = await context.newPage();
  await other.goto(page.url());
  const otherStage = other.getByRole('region', { name: 'Stage' });
  await expect(otherStage).toBeVisible();
  // The second tab's frame is saved; the first, told, shows it.
  await tool(other, 'Frame').click();
  await drag(other, otherStage, [400, 100], [600, 250]);
  await expect(layer(page, 'Frame 1')).toBeVisible();
  // Each tab draws one more at once: neither is lost.
  await tool(page, 'Frame').click();
  await tool(other, 'Frame').click();
  await Promise.all([
    drag(page, stage, [100, 300], [250, 450]),
    drag(other, otherStage, [400, 300], [550, 450]),
  ]);
  for (const p of [page, other])
    await expect(p.getByRole('tree', { name: 'Layers' }).getByRole('treeitem')).toHaveCount(3);
  await other.close();
});

test('CANVAS-IO-001 two browser tabs renaming two frames at once keep both names', async ({
  page,
  context,
}) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(layer(other, 'Frame 2')).toBeVisible();
  const rename = async (p: Page, from: string, to: string) => {
    await layer(p, from).getByText(from, { exact: true }).dblclick();
    await p.getByRole('textbox', { name: 'Frame name' }).fill(to);
  };
  await rename(page, 'Frame 1', 'Alpha');
  await rename(other, 'Frame 2', 'Beta');
  await Promise.all([
    page.getByRole('textbox', { name: 'Frame name' }).press('Enter'),
    other.getByRole('textbox', { name: 'Frame name' }).press('Enter'),
  ]);
  for (const p of [page, other]) {
    await expect(layer(p, 'Alpha')).toBeVisible();
    await expect(layer(p, 'Beta')).toBeVisible();
  }
  await other.close();
  await page.reload();
  await expect(layer(page, 'Alpha')).toBeVisible();
  await expect(layer(page, 'Beta')).toBeVisible();
});

test('CANVAS-AGENT-004 a drag on a frame moved meanwhile in another tab is refused and said', async ({
  page,
  context,
}) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(layer(other, 'Frame 1')).toBeVisible();
  const x = page.getByRole('tabpanel', { name: 'Design' }).getByRole('textbox', {
    name: 'X',
    exact: true,
  });
  const x0 = Number(await x.inputValue());
  // The other tab has the frame selected; its nudge below comes without taking the focus, as
  // an agent's or another window's change would.
  await layer(other, 'Frame 1').click();
  await page.bringToFront();
  // Unselected, a press on the frame moves it (CANVAS-STAGE-013).
  await stage.press('Escape');
  const box = await stage.boundingBox();
  if (!box) throw new Error('The stage is not shown');
  // The drag begins here…
  await page.mouse.move(box.x + 200, box.y + 180);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 220, { steps: 4 });
  // …the other tab moves the frame, and this one shows it…
  await other.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
    ),
  );
  await expect(x).toHaveValue(String(x0 + 10));
  // …and the drag lands on a frame that is no longer what it began from.
  await page.mouse.up();
  await expect(page.getByRole('alert')).toHaveText(
    'This frame changed elsewhere while you were editing it. Try again.',
  );
  await expect(x).toHaveValue(String(x0 + 10));
  await other.close();
});

test('CANVAS-AGENT-004 HTML typed while another tab changed the frame is refused once', async ({
  page,
  context,
}) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  const other = await context.newPage();
  await other.goto(page.url());
  await layer(other, 'Frame 1').click();
  await page.bringToFront();
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('<!-- a -->');
  // The other tab moves the frame without taking the focus.
  await other.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
    ),
  );
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText(
    'This frame changed elsewhere while you were editing it. Try again.',
  );
  await expect(code).toHaveValue(/<!-- a -->$/);
  // Typing on goes on from the frame as it is now.
  await page.keyboard.type('<!-- b -->');
  await expect(alert).toBeHidden();
  await expect(code).toHaveValue(/<!-- a --><!-- b -->$/);
  await expect(other.getByRole('tab', { name: 'HTML' })).toBeVisible();
  await other.getByRole('tab', { name: 'HTML' }).click();
  await expect(other.getByRole('textbox', { name: 'Frame HTML' })).toHaveValue(
    /<!-- a --><!-- b -->$/,
  );
  await other.close();
});

test('CANVAS-IO-001 File › New › New Canvas adds the next free "Canvas N"', async ({ page }) => {
  await newCanvas(page);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('tab', { name: 'Canvas 2' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('listbox', { name: 'Pages' }).getByRole('option')).toHaveText([
    'Page 1',
  ]);
});

test('CANVAS-STAGE-009 three clicks and Finish Path make a path; Escape makes nothing', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await tool(page, 'Pen').click();
  for (const at of [
    [100, 100],
    [200, 100],
    [150, 200],
  ] as const)
    await click(page, stage, at);
  await page
    .getByRole('toolbar', { name: 'Pen' })
    .getByRole('button', { name: 'Finish Path' })
    .click();
  await expect(layer(page, 'Vector')).toHaveCount(1);
  await tool(page, 'Pen').click();
  for (const at of [
    [300, 300],
    [400, 300],
    [350, 400],
  ] as const)
    await click(page, stage, at);
  await stage.press('Escape');
  await expect(page.getByRole('toolbar', { name: 'Pen' })).toBeHidden();
  await expect(layer(page, 'Vector')).toHaveCount(1);
});

test('CANVAS-STAGE-027 More Colors… shows its colour on the stage until OK, and Cancel puts it back', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  const background = () => stage.evaluate((el) => getComputedStyle(el).backgroundColor);
  const before = await background();
  await page.getByRole('button', { name: 'Background color' }).click();
  await page.getByRole('menuitem', { name: /^More Colors/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Custom Colors' });
  const hex = dialog.getByRole('textbox', { name: 'Hex' });
  await hex.fill('FF0000');
  await expect.poll(background).toBe('rgb(255, 0, 0)');
  await expect(page.getByRole('textbox', { name: 'Background hex' })).toHaveValue('');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(background).toBe(before);
  await page.getByRole('button', { name: 'Background color' }).click();
  await page.getByRole('menuitem', { name: /^More Colors/ }).click();
  await hex.fill('00FF00');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('textbox', { name: 'Background hex' })).toHaveValue('00FF00');
  await expect.poll(background).toBe('rgb(0, 255, 0)');
});

test.describe('narrow and touch', () => {
  test.use({ viewport: { width: 1000, height: 700 }, hasTouch: true });

  test('CANVAS-STAGE-001 below 1100 px the sidebar opens over the stage for a frame, and Escape closes it', async ({
    page,
  }) => {
    const stage = await newCanvas(page);
    await expect(page.getByRole('tab', { name: 'Design' })).toBeHidden();
    await tool(page, 'Frame').click();
    await drag(page, stage, [100, 100], [300, 250]);
    const sidebar = page.getByRole('complementary', { name: 'Right sidebar' });
    await expect(sidebar.getByRole('textbox', { name: 'Width' })).toHaveValue('200');
    await stage.press('Escape');
    await expect(sidebar).toBeHidden();
    await expect(page.getByRole('tab', { name: 'Design' })).toBeHidden();
    await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  });

  test('CANVAS-STAGE-005 two fingers spread zoom about their midpoint', async ({ page }) => {
    const stage = await newCanvas(page);
    const box = await stage.boundingBox();
    if (!box) throw new Error('The stage is not shown');
    const cx = box.x + box.width / 2,
      cy = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', spread: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints:
          type === 'touchEnd'
            ? []
            : [
                { x: cx - spread, y: cy, id: 1 },
                { x: cx + spread, y: cy, id: 2 },
              ],
      });
    await touch('touchStart', 50);
    for (const spread of [60, 75, 90, 100]) await touch('touchMove', spread);
    await touch('touchEnd', 100);
    await expect(zoom(page)).toHaveValue('200%');
  });
});

test('CANVAS-EDIT-017 a frame fill is added, previewed in More Colors…, stored on OK and removed', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  const fill = page.getByRole('region', { name: 'Fill' });
  const hex = fill.getByRole('textbox', { name: 'Fill hex' });
  // The Frame tool's frame paints its body white.
  await expect(hex).toHaveValue('FFFFFF');
  await fill.getByRole('button', { name: 'Remove fill' }).click();
  await expect(fill.getByRole('button', { name: 'Add fill' })).toBeVisible();
  await fill.getByRole('button', { name: 'Add fill' }).click();
  await expect(hex).toHaveValue('FFFFFF');
  await fill.getByRole('button', { name: 'Fill color' }).click();
  await page.getByRole('menuitem', { name: /^More Colors/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Custom Colors' });
  await dialog.getByRole('textbox', { name: 'Hex' }).fill('FF0000');
  const body = page.frameLocator('.cv-frame iframe').locator('body');
  await expect
    .poll(() => body.evaluate((b) => getComputedStyle(b).backgroundColor))
    .toBe('rgb(255, 0, 0)');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(hex).toHaveValue('FF0000');
  await stage.press('ControlOrMeta+z');
  await expect(hex).toHaveValue('FFFFFF');
});

test('CANVAS-STAGE-002 after a menu command runs, the menu opens again; Escape closes it', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  const edit = page.getByRole('menubar').getByRole('menuitem', { name: 'Edit' });
  await edit.click();
  await page.getByRole('menuitem', { name: /^Undo/ }).click();
  await expect(layer(page, 'Frame 2')).toHaveCount(0);
  await edit.click();
  const menu = page.getByRole('menu', { name: 'Edit' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(layer(page, 'Frame 1')).toHaveCount(1);
});

test('CANVAS-IO-003 File › Export › This Canvas opens the Export dialog with the format chosen', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'This Document' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'This Canvas' }).click();
  await page.getByRole('menuitem', { name: 'Download as SVG (.svg)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await expect(dialog.getByRole('radio', { name: 'SVG' })).toBeChecked();
});

test('CANVAS-STAGE-033 Escape in an open dropdown closes it and leaves the selection', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [300, 250]);
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
  await tool(page, 'Shape Tools').click();
  const menu = page.getByRole('menu', { name: 'Shape Tools' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  // The canvas's own Escape (Select None) did not run.
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
});

test("CANVAS-LINK-010 the design panel shows a linked element's source in its text form", async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Sheet', exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Quarterly');
  await page.keyboard.press('Enter');
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+c');
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await tool(page, 'Frame').click();
  await drag(page, stage, [200, 120], [680, 520]);
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(
    '<!DOCTYPE html><html><head></head><body style="margin:0"><p style="margin:40px;width:200px">Old</p></body></html>',
  );
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const p = page.frameLocator('.cv-frame iframe').locator('p');
  const at = await p.boundingBox();
  if (!at) throw new Error('no p');
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(layer(page, 'Old')).toHaveAttribute('aria-selected', 'true');
  const search = page.getByRole('combobox', { name: /Search/ });
  await search.fill('Paste Link');
  await search.press('Enter');
  await expect(p).toHaveText('Quarterly');
  const link = page
    .getByRole('complementary', { name: 'Right sidebar' })
    .getByRole('region', { name: 'Link' });
  await expect(link.getByRole('link')).toHaveText(/A1/);
});

/**
 * Counts, per sidebar, the components React renders (a render counter on React's devtools
 * hook): a function or class component that did work in a commit, placed by its first element.
 */
async function countRenders(page: Page) {
  await page.addInitScript(() => {
    type Fiber = {
      tag: number;
      flags: number;
      child: Fiber | null;
      sibling: Fiber | null;
      stateNode: unknown;
    };
    const counts: Record<string, number> = {};
    let last = new Set<Fiber>();
    const where = (fiber: Fiber): string => {
      let f: Fiber | null = fiber;
      while (f && f.tag !== 5) f = f.child;
      const el = f?.stateNode;
      if (!(el instanceof Element)) return 'none';
      return el.closest('aside')?.getAttribute('aria-label') ?? 'other';
    };
    // The tags of function, class and memo components; PerformedWork is the flag 1.
    const components = new Set([0, 1, 11, 14, 15]);
    (window as unknown as Record<string, unknown>)['__REACT_DEVTOOLS_GLOBAL_HOOK__'] = {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      onCommitFiberUnmount: () => undefined,
      onPostCommitFiberRoot: () => undefined,
      onScheduleFiberRoot: () => undefined,
      checkDCE: () => undefined,
      onCommitFiberRoot: (_: number, root: { current: Fiber }) => {
        const now = new Set<Fiber>();
        const walk = (start: Fiber | null) => {
          const stack: Fiber[] = start ? [start] : [];
          while (stack.length > 0) {
            const f = stack.pop() as Fiber;
            now.add(f);
            // A fiber kept from the last commit was not rendered again, whatever its flags.
            if (components.has(f.tag) && f.flags & 1 && !last.has(f)) {
              const key = where(f);
              counts[key] = (counts[key] ?? 0) + 1;
            }
            if (f.sibling) stack.push(f.sibling);
            if (f.child) stack.push(f.child);
          }
        };
        walk(root.current);
        last = now;
      },
    };
    (window as unknown as Record<string, unknown>).renders = counts;
  });
  return {
    reset: () =>
      page.evaluate(() => {
        const counts = (window as unknown as { renders: Record<string, number> }).renders;
        for (const key of Object.keys(counts)) delete counts[key];
      }),
    read: () =>
      page.evaluate(() => ({
        ...(window as unknown as { renders: Record<string, number> }).renders,
      })),
  };
}

for (const pane of ['Design', 'HTML'] as const) {
  test(`CANVAS-STAGE-005 panning and zooming render neither sidebar (${pane})`, async ({
    page,
  }) => {
    const renders = await countRenders(page);
    const stage = await newCanvas(page);
    await twoFrames(page, stage);
    await page.getByRole('tab', { name: pane }).click();
    if (pane === 'HTML')
      await expect(page.getByRole('textbox', { name: 'Frame HTML' })).toBeVisible();
    const box = await stage.boundingBox();
    if (!box) throw new Error('The stage is not shown');
    await page.mouse.move(box.x + 700, box.y + 400);
    // The counter sees the editor: the stage renders when it pans.
    await renders.reset();
    await page.mouse.wheel(40, 30);
    await expect.poll(async () => (await renders.read()).other ?? 0).toBeGreaterThan(0);
    await renders.reset();
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 40);
    await page.keyboard.down('ControlOrMeta');
    await page.mouse.wheel(0, -60);
    await page.keyboard.up('ControlOrMeta');
    await expect(zoom(page)).not.toHaveValue('100%');
    const counted = await renders.read();
    expect(counted.other ?? 0).toBeGreaterThan(0);
    expect(counted['Pages and Layers'] ?? 0).toBe(0);
    expect(counted['Right sidebar'] ?? 0).toBe(0);
  });
}

test('CANVAS-STAGE-001 a failure while drawing the editor shows an error, not a blank page', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  // A fault injected where the rulers draw: measuring the stage throws.
  await page.evaluate(() => {
    const measure = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.matches('[aria-label="Stage"]')) throw new Error('Measuring failed.');
      return measure.call(this);
    };
  });
  await stage.press('Shift+R');
  await expect(page.getByRole('alert')).toContainText(
    "This canvas couldn't be shown. Measuring failed.",
  );
  // The rest of the workbook stays.
  await expect(page.getByRole('tab', { name: 'Canvas 1' })).toBeVisible();
});

test('CANVAS-IO-003 leaving the canvas with Export open closes the dialog', async ({ page }) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Canvas' }).click();
  await page.getByRole('menuitem', { name: 'Download as PNG Image (.png)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await expect(dialog).toBeVisible();
  // Back to the workbook's first tab, as the browser's Back button does.
  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Document 1' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Canvas 1' })).toBeVisible();
});

/** A frame filling most of the stage whose HTML is `body`, left unselected. */
async function frameWith(page: Page, stage: Locator, body: string) {
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 80], [1000, 700]);
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(`<!DOCTYPE html><html><head></head><body style="margin:0">${body}</body></html>`);
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  await stage.press('Escape');
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'false');
}

/** Whether a menu shows whole in the window, without scrolling. */
const fits = (menu: Locator) =>
  menu.evaluate((m) => {
    const r = m.getBoundingClientRect();
    return (
      r.top >= 0 &&
      r.bottom <= innerHeight &&
      r.right <= innerWidth &&
      m.scrollHeight <= m.clientHeight
    );
  });

test('CANVAS-EDIT-043 right-click on an element of an unselected frame opens the element menu', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await frameWith(page, stage, '<p style="margin:40px;width:200px">Hello</p>');
  const at = await page.frameLocator('.cv-frame iframe').locator('p').boundingBox();
  if (!at) throw new Error('no p');
  await page.mouse.click(at.x + 20, at.y + at.height / 2, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu.getByRole('menuitem', { name: 'Create Component' })).toBeVisible();
  await expect(layer(page, 'Hello')).toHaveAttribute('aria-selected', 'true');
  // The orders are one submenu; the instance and link items show only where they apply.
  await expect(menu.getByRole('menuitem', { name: 'Bring to Front' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Detach Instance' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Break Link' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Order' }).hover();
  await expect(page.getByRole('menuitem', { name: 'Bring to Front' })).toBeVisible();
  expect(await fits(menu)).toBe(true);
});

test('CANVAS-EDIT-043 the element menu opened low in the window fits it, without scrolling', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await frameWith(
    page,
    stage,
    '<div style="position:absolute;left:40px;bottom:10px;width:200px;height:30px">Low</div>',
  );
  const at = await page.frameLocator('.cv-frame iframe').locator('div').boundingBox();
  if (!at) throw new Error('no div');
  await page.mouse.click(at.x + 20, at.y + at.height / 2, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu.getByRole('menuitem', { name: 'Create Component' })).toBeVisible();
  expect(await fits(menu)).toBe(true);
  // Its rows are compact.
  const row = await menu.getByRole('menuitem', { name: 'Duplicate' }).boundingBox();
  expect(row?.height).toBeLessThanOrEqual(26);
});

test('CANVAS-STAGE-031 the frame menu opened mid-window fits it, without scrolling', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  // A frame whose name label is near the window's middle height.
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 340], [300, 500]);
  const label = page.locator('.cv-label').filter({ hasText: 'Frame 1' });
  const at = await label.boundingBox();
  expect(at && at.y > 300 && at.y < 500).toBe(true);
  await label.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu.getByRole('menuitem', { name: 'Version History…' })).toBeVisible();
  // Not room below: it is moved up rather than scrolled.
  expect(await fits(menu)).toBe(true);
  const row = await menu.getByRole('menuitem', { name: 'Rename' }).boundingBox();
  expect(row?.height).toBeLessThanOrEqual(26);
});

test('CANVAS-STAGE-031 right-click on a frame name label opens the frame menu', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  await stage.press('Escape');
  await page.locator('.cv-label').filter({ hasText: 'Frame 1' }).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await expect(layer(page, 'Frame 1')).toHaveAttribute('aria-selected', 'true');
});

test('CANVAS-EDIT-043 a right-click on a busy frame waits for its answer', async ({ page }) => {
  const stage = await newCanvas(page);
  // The frame's own script keeps it busy 2.5 s at a time: longer than a reply's usual wait.
  await frameWith(
    page,
    stage,
    '<p style="margin:40px;width:200px">Busy</p><script>setInterval(() => { const t = Date.now(); while (Date.now() - t < 2500); }, 2600)</script>',
  );
  const at = await page.frameLocator('.cv-frame iframe').locator('p').boundingBox();
  if (!at) throw new Error('no p');
  await page.mouse.click(at.x + 20, at.y + at.height / 2, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu.getByRole('menuitem', { name: 'Create Component' })).toBeVisible({
    timeout: 6000,
  });
  await expect(menu.getByRole('menuitem', { name: 'Version History…' })).toHaveCount(0);
});

test('CANVAS-STAGE-030 Present opens and closes with no React error, keeping the picked element', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  const stage = await newCanvas(page);
  await frameWith(page, stage, '<p style="margin:40px;width:200px">Hello</p>');
  const at = await page.frameLocator('.cv-frame iframe').locator('p').boundingBox();
  if (!at) throw new Error('no p');
  await page.mouse.click(at.x + 20, at.y + at.height / 2);
  await page.mouse.click(at.x + 20, at.y + at.height / 2);
  await expect(layer(page, 'Hello')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Present' }).click();
  const player = page.getByRole('dialog', { name: 'Prototype' });
  await expect(player).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(player).toBeHidden();
  await expect(layer(page, 'Hello')).toHaveAttribute('aria-selected', 'true');
  expect(errors.filter((e) => /Cannot update a component/.test(e))).toEqual([]);
});

/** What the window shows at a point: the element and the classes of it and its ancestors. */
const topAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      const classes: string[] = [];
      for (let el = document.elementFromPoint(px, py); el; el = el.parentElement)
        classes.push(...el.classList);
      return classes;
    },
    [x, y] as const,
  );

test('CANVAS-STAGE-006 with an element picked, the size badge and rulers give its size', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await frameWith(page, stage, '<p style="margin:40px;width:200px;height:30px">Hello</p>');
  await stage.press('Shift+R');
  const at = await page.frameLocator('.cv-frame iframe').locator('p').boundingBox();
  if (!at) throw new Error('no p');
  await page.mouse.click(at.x + 20, at.y + at.height / 2);
  await page.mouse.click(at.x + 20, at.y + at.height / 2);
  await expect(layer(page, 'Hello')).toHaveAttribute('aria-selected', 'true');
  await expect(stage.getByText(/^\d+ × \d+$/)).toHaveText('200 × 30');
  // The top ruler's shading spans the element.
  const shading = await page.locator('.cv-ruler-top .cv-ruler-extent').boundingBox();
  expect(Math.round(shading?.width ?? 0)).toBe(Math.round(at.width));
});

test('CANVAS-STAGE-006 a frame name label does not draw over another frame', async ({ page }) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [600, 450]);
  // The second frame's label sits over the first frame.
  await tool(page, 'Frame').click();
  await drag(page, stage, [200, 250], [400, 350]);
  await stage.press('Escape');
  const label = await page.locator('.cv-label').filter({ hasText: 'Frame 2' }).boundingBox();
  if (!label) throw new Error('no label');
  const classes = await topAt(page, label.x + 10, label.y + label.height / 2);
  expect(classes).toContain('cv-frame');
  expect(classes).not.toContain('cv-label');
});

test('CANVAS-STAGE-020 a comment popup sits above a ruler guide', async ({ page }) => {
  const stage = await newCanvas(page);
  await tool(page, 'Frame').click();
  await drag(page, stage, [100, 100], [700, 500]);
  await stage.press('Shift+R');
  // A vertical guide at x 300 on the stage, dragged out of the left ruler.
  const box = await stage.boundingBox();
  if (!box) throw new Error('The stage is not shown');
  await page.mouse.move(box.x + 10, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 300, { steps: 4 });
  await page.mouse.move(box.x + 300, box.y + 300, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.cv-guide[data-axis="vertical"]')).toHaveCount(1);
  const guide = await page.locator('.cv-guide[data-axis="vertical"]').boundingBox();
  if (!guide) throw new Error('no guide');
  // The composer opens left of the guide, and so runs across it.
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.mouse.click(guide.x - 150, box.y + 200);
  const composer = page.getByRole('textbox', { name: 'Comment', exact: true });
  await expect(composer).toBeFocused();
  const card = await composer.boundingBox();
  if (!card) throw new Error('no composer');
  expect(card.x < guide.x + 3 && card.x + card.width > guide.x + 3).toBe(true);
  const classes = await topAt(page, guide.x + 3, card.y + card.height / 2);
  expect(classes).not.toContain('cv-guide');
});

test('CANVAS-IO-003 PNG of two frames downloads a zip named after the tab and page', async ({
  page,
}) => {
  const stage = await newCanvas(page);
  await twoFrames(page, stage);
  await stage.press('ControlOrMeta+a');
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'This Canvas' }).click();
  await page.getByRole('menuitem', { name: 'Download as PNG Image (.png)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('Canvas 1 - Page 1.zip');
});

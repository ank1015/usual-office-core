// Linking a canvas element (spec/canvas/links.md, CANVAS-LINK-010), in the app.
import { type BrowserContext, type Page, expect, test } from '@playwright/test';

/** A workbook with a sheet whose A1 holds Quarterly, and a canvas whose `p` is linked to it. */
async function linkedParagraph(page: Page, context: BrowserContext) {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  // A sheet with a value in A1, copied.
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Sheet', exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.keyboard.type('Quarterly');
  await page.keyboard.press('Enter');
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+c');
  // A canvas whose frame has a paragraph.
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await page.mouse.move(box.x + 200, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 680, box.y + 520, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(
    '<!DOCTYPE html><html><head></head><body style="margin:0"><p style="margin:40px;width:200px">Old</p></body></html>',
  );
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const frame = page.frameLocator('.cv-frame iframe');
  const p = await frame.locator('p').boundingBox();
  if (!p) throw new Error('no p');
  await page.mouse.click(p.x + p.width / 2, p.y + p.height / 2);
  await expect(page.getByRole('treeitem', { name: 'Old' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // Paste Link, from the search box.
  const search = page.getByRole('combobox', { name: /Search/ });
  await search.fill('Paste Link');
  await search.press('Enter');
  await expect(frame.locator('p')).toHaveText('Quarterly');
  return frame;
}

test('CANVAS-LINK-010: Paste Link on a selected p of a link to a sheet cell shows the cell text', async ({
  page,
  context,
}) => {
  await linkedParagraph(page, context);
  await expect(page.getByRole('img', { name: /^Linked to / })).toBeVisible();
});

test('CANVAS-LINK-004: a changed source updates the linked text, and Undo does not take it back', async ({
  page,
  context,
}) => {
  const frame = await linkedParagraph(page, context);
  await page
    .getByRole('tab', { name: /^Sheet/ })
    .first()
    .click();
  await expect(page.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await page.getByRole('gridcell', { name: 'A1', exact: true }).click();
  await page.keyboard.type('Annual');
  await page.keyboard.press('Enter');
  await page
    .getByRole('tab', { name: /^Canvas/ })
    .first()
    .click();
  await expect(frame.locator('p')).toHaveText('Annual', { timeout: 1000 });
  await page.getByRole('region', { name: 'Stage' }).click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(frame.locator('p')).not.toHaveText('Quarterly');
});

/** The shown canvas tab's content as last saved. */
function storedContent(page: Page): Promise<string> {
  const tab = decodeURIComponent(new URL(page.url()).hash.split('/')[3]?.split('?')[0] ?? '');
  return page.evaluate(
    (id) =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('usual-office-documents');
        open.addEventListener('error', () => reject(open.error));
        open.addEventListener('success', () => {
          const db = open.result;
          const get = db.transaction('documents').objectStore('documents').get(id);
          get.addEventListener('error', () => reject(get.error));
          get.addEventListener('success', () => {
            db.close();
            resolve((get.result as { content?: string } | undefined)?.content ?? '');
          });
        });
      }),
    tab,
  );
}

test('CANVAS-LINK-004: in Viewing a changed source is shown and not saved; leaving Viewing keeps it', async ({
  page,
  context,
}) => {
  const frame = await linkedParagraph(page, context);
  await expect.poll(() => storedContent(page)).toContain('Quarterly');
  const search = page.getByRole('combobox', { name: /Search/ });
  await search.fill('Viewing Mode');
  await search.press('Enter');
  // Another page changes the source.
  const other = await context.newPage();
  await other.setViewportSize({ width: 1512, height: 806 });
  await other.goto(page.url());
  await other
    .getByRole('tab', { name: /^Sheet/ })
    .first()
    .click();
  await expect(other.getByRole('grid', { name: 'Sheet' })).toBeVisible();
  await other.getByRole('gridcell', { name: 'A1', exact: true }).click();
  await other.keyboard.type('Annual');
  await other.keyboard.press('Enter');
  await expect(frame.locator('p')).toHaveText('Annual');
  // Shown, and not saved: the record keeps the earlier value.
  await page.waitForTimeout(500);
  expect(await storedContent(page)).toContain('Quarterly');
  expect(await storedContent(page)).not.toContain('Annual');
  // Leaving Viewing keeps what it showed.
  await search.fill('Viewing Mode');
  await search.press('Enter');
  await expect.poll(() => storedContent(page)).toContain('Annual');
  await expect(frame.locator('p')).toHaveText('Annual');
});

test('CANVAS-LINK-010: Edit Links to Files lists the link; Break Link breaks every use', async ({
  page,
  context,
}) => {
  await linkedParagraph(page, context);
  const search = page.getByRole('combobox', { name: /Search/ });
  await search.fill('Edit Links to Files');
  await search.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Edit Links to Files' });
  await expect(dialog.getByRole('option', { name: /A1/ })).toBeVisible();
  await expect(dialog.getByText('Up to date')).toBeVisible();
  await dialog.getByRole('button', { name: 'Break Link' }).click();
  await expect(dialog.getByRole('option')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /^Linked to / })).toHaveCount(0);
});

/** The shown canvas tab's anchors as last saved. */
function storedAnchors(page: Page): Promise<{ name: string }[]> {
  const tab = decodeURIComponent(new URL(page.url()).hash.split('/')[3]?.split('?')[0] ?? '');
  return page.evaluate(
    (id) =>
      new Promise<{ name: string }[]>((resolve, reject) => {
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
                ? ((JSON.parse(content) as { anchors?: { name: string }[] }).anchors ?? [])
                : [],
            );
          });
        });
      }),
    tab,
  );
}

/** "Document 1", then a canvas whose frame has an h3 "Pro", picked. */
async function pickedHeading(page: Page, context: BrowserContext, inside = 'Pro', layer = 'Pro') {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await page.mouse.move(box.x + 200, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 680, box.y + 520, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(
    `<!DOCTYPE html><html><head></head><body style="margin:0"><h3 style="margin:40px;width:200px">${inside}</h3></body></html>`,
  );
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const frame = page.frameLocator('.cv-frame iframe');
  const h3 = await frame.locator('h3').boundingBox();
  if (!h3) throw new Error('no h3');
  await page.mouse.click(h3.x + h3.width / 2, h3.y + h3.height / 2);
  await expect(page.getByRole('treeitem', { name: layer })).toHaveAttribute(
    'aria-selected',
    'true',
  );
}

async function copyLink(page: Page) {
  const search = page.getByRole('combobox', { name: /Search/ });
  await search.fill('Copy Link to Element');
  await search.press('Enter');
}

test('CANVAS-LINK-008: Copy Link twice on one element makes one anchor, _Ref1', async ({
  page,
  context,
}) => {
  await pickedHeading(page, context);
  await copyLink(page);
  await expect
    .poll(() => storedAnchors(page))
    .toEqual([expect.objectContaining({ name: '_Ref1' })]);
  await copyLink(page);
  await expect(page.getByRole('status').filter({ hasText: "couldn't" })).toHaveCount(0);
  expect(await storedAnchors(page)).toHaveLength(1);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/\?at=an/);
});

test("CANVAS-LINK-008: the element menu's Copy Link copies the element it was opened on", async ({
  page,
  context,
}) => {
  await pickedHeading(page, context);
  const h3 = await page.frameLocator('.cv-frame iframe').locator('h3').boundingBox();
  if (!h3) throw new Error('no h3');
  await page.mouse.click(h3.x + h3.width / 2, h3.y + h3.height / 2, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await menu.getByRole('menuitem', { name: 'Copy Link', exact: true }).click();
  await expect
    .poll(() => storedAnchors(page))
    .toEqual([expect.objectContaining({ name: '_Ref1' })]);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/\?at=an/);
});

test('CANVAS-LINK-008: pasting the link into a document shows the element text as an inline link', async ({
  page,
  context,
}) => {
  await pickedHeading(page, context);
  await copyLink(page);
  await expect.poll(() => storedAnchors(page)).toHaveLength(1);
  await page.getByRole('tab', { name: 'Document 1' }).click();
  const body = page.getByRole('textbox', { name: /Document/ }).first();
  await body.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Paste Link' }).click();
  await expect(page.getByRole('region', { name: 'Document pages' }).getByText('Pro')).toBeVisible();
});

test('CANVAS-LINK-008: Copy Link never runs the element markup in the app', async ({
  page,
  context,
}) => {
  await pickedHeading(
    page,
    context,
    `Pro<img src="missing.png" alt="" style="width:1px;height:1px" onerror="top.postMessage('ran', '*')">`,
    'h3',
  );
  await page.evaluate(() => {
    (window as unknown as { ran: boolean }).ran = false;
    addEventListener('message', (e) => {
      // Only a handler run in the app's own document posts from the app's window.
      if (e.data === 'ran' && e.source === window)
        (window as unknown as { ran: boolean }).ran = true;
    });
  });
  await copyLink(page);
  await expect.poll(() => storedAnchors(page)).toHaveLength(1);
  // A detached image in the app's document would have failed and run its handler by now.
  const ran = await page
    .waitForFunction(() => (window as unknown as { ran: boolean }).ran, null, { timeout: 1500 })
    .then(
      () => true,
      () => false,
    );
  expect(ran).toBe(false);
});

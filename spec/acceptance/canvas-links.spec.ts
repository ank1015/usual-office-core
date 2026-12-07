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

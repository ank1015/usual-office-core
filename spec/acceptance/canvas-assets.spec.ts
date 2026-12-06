// The component commands and the design panel's component section (spec/canvas/components.md,
// CANVAS-COMP-035): Create Component in the app, the section on the canvas panels' harness page.
import { expect, test } from '@playwright/test';

import { doc, openHarness } from './canvas-panels-fixtures.ts';

test('CANVAS-COMP-035: ⌘⌥K on a .price-card makes a component named "Price Card"', async ({
  page,
}) => {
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
    '<!DOCTYPE html><html><head></head><body style="margin:0"><div class="price-card" style="margin:40px;padding:20px;width:200px"><h3>Pro</h3></div></body></html>',
  );
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const frame = page.frameLocator('.cv-frame iframe');
  const card = await frame.locator('.price-card').boundingBox();
  if (!card) throw new Error('no card');
  // A click on the card's padding picks the card.
  await page.mouse.click(card.x + 8, card.y + 8);
  await page.getByRole('tab', { name: 'Assets' }).click();
  const made = page.getByRole('listitem').filter({ hasText: 'Price Card' });
  // The pick lands once the frame's runtime answers; the command is off until then.
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+Alt+KeyK');
    await expect(made).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(made).toHaveCount(1);
});

test('CANVAS-COMP-035: typing in an instance prop field changes data-uo-props, one undo step per burst', async ({
  page,
}) => {
  await openHarness(page);
  await page.evaluate((html) => {
    const h = window.harness;
    const pageId = h.canvas.pages()[0]?.id ?? '';
    h.apply([
      {
        type: 'addFrame',
        id: 'a',
        page: pageId,
        name: 'A',
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        html,
      },
      {
        type: 'addFrame',
        id: 'b',
        page: pageId,
        name: 'B',
        x: 500,
        y: 0,
        width: 400,
        height: 300,
        html: '<p>b</p>',
      },
    ]);
    const card = h.canvas.select('a', '.card').elements[0] ?? '';
    h.apply([
      { type: 'createComponent', id: 'c1', name: 'Card', from: { frame: 'a', element: card } },
    ]);
    h.apply([{ type: 'insertInstance', frame: 'b', component: 'c1' }]);
    const title = h.canvas.select('b', 'h3').elements[0] ?? '';
    h.session.pick({ frame: 'b', elements: [title] });
    h.show('component-section');
  }, '<div class="card"><h3 data-uo-prop="title">Pro</h3></div>');
  await expect(page.getByText('Instance', { exact: true })).toBeVisible();
  const field = page.getByRole('textbox', { name: 'title' });
  await expect(field).toHaveValue('');
  const props = () =>
    page.evaluate(() => {
      const root = window.harness.canvas.select('b', '.card').elements[0] ?? '';
      return (
        window.harness.canvas.element('b', root).attributes.find((a) => a.name === 'data-uo-props')
          ?.value ?? null
      );
    });
  await field.fill('Team');
  await field.press('Enter');
  await field.fill('Teams');
  await field.press('Enter');
  await expect.poll(props).toBe('{"title":"Teams"}');
  await page.evaluate(() => window.harness.session.undo());
  await expect.poll(props).toBeNull();
});

test('CANVAS-COMP-035: the main shows its reach, and Make a prop binds the picked element', async ({
  page,
}) => {
  await openHarness(page);
  await page.evaluate((html) => {
    const h = window.harness;
    const pageId = h.canvas.pages()[0]?.id ?? '';
    h.apply([
      { type: 'addFrame', id: 'a', page: pageId, name: 'A', width: 400, height: 300, html },
    ]);
    const card = h.canvas.select('a', '.card').elements[0] ?? '';
    h.apply([
      { type: 'createComponent', id: 'c1', name: 'Card', from: { frame: 'a', element: card } },
    ]);
    const title = h.canvas.select('a', 'h3').elements[0] ?? '';
    h.session.pick({ frame: 'a', elements: [title] });
    h.show('component-section');
  }, doc('<div class="card"><h3 class="card-title">Pro</h3></div>'));
  await expect(page.getByText('No instances yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Make a prop' }).click();
  await expect(page.getByRole('list', { name: 'Props' })).toContainText('card-title');
});

// The component commands and the design panel's component section (spec/canvas/components.md,
// CANVAS-COMP-035): Create Component in the app, the section on the canvas panels' harness page.
import { type Page, expect, test } from '@playwright/test';

import { doc, openHarness } from './canvas-panels-fixtures.ts';

/** A canvas tab with a frame holding a `.price-card`, made a component with ⌘⌥K. */
async function priceCard(page: Page, newWorkbook = true) {
  await page.setViewportSize({ width: 1512, height: 806 });
  if (newWorkbook) {
    await page.goto('/');
    await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await drawFrame(page);
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Frame HTML' });
  await code.fill(
    '<!DOCTYPE html><html><head></head><body style="margin:0"><div class="price-card" style="margin:40px;padding:20px;width:200px"><h3>Pro</h3></div></body></html>',
  );
  await code.blur();
  await page.getByRole('tab', { name: 'Design' }).click();
  const frame = page.frameLocator('.cv-frame:visible iframe');
  const card = await frame.locator('.price-card').first().boundingBox();
  if (!card) throw new Error('no card');
  // A click on the card's padding picks the card.
  await page.mouse.click(card.x + 8, card.y + 8);
  await page.getByRole('tab', { name: 'Assets' }).click();
  const made = page
    .getByRole('list', { name: 'Components' })
    .getByRole('listitem', { name: 'Price Card' });
  // The pick lands once the frame's runtime answers; the command is off until then.
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+Alt+KeyK');
    await expect(made).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(made).toHaveCount(1);
  return { frame, made };
}

/** Draws a frame on the empty stage. */
async function drawFrame(page: Page, at = { x: 200, y: 120 }) {
  const stage = page.getByRole('region', { name: 'Stage' });
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await page.mouse.down();
  await page.mouse.move(box.x + at.x + 480, box.y + at.y + 400, { steps: 6 });
  await page.mouse.up();
}

test('CANVAS-COMP-035: ⌘⌥K on a .price-card makes a component named "Price Card"', async ({
  page,
}) => {
  await priceCard(page);
});

test('CANVAS-COMP-016: Create Component is off for an element that is already a main', async ({
  page,
}) => {
  await priceCard(page);
  await page.getByRole('tab', { name: 'Design' }).click();
  await expect(page.getByRole('region', { name: 'Main' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Object', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /^Create Component/ })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+Alt+KeyK');
  await page.getByRole('tab', { name: 'Assets' }).click();
  await expect(page.getByRole('list', { name: 'Components' }).getByRole('listitem')).toHaveCount(1);
});

test("CANVAS-COMP-034: the Publish Library dialog is at the panels' scale; its New tag no larger than the names", async ({
  page,
}) => {
  await priceCard(page);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish Library' });
  await expect(dialog).toHaveCSS('font-size', '12px');
  await expect(dialog.getByRole('heading', { name: 'Publish Library' })).toHaveCSS(
    'font-size',
    '13px',
  );
  await expect(dialog.getByRole('button', { name: 'Publish', exact: true })).toHaveCSS(
    'height',
    '28px',
  );
  const size = (text: string) =>
    dialog
      .getByText(text, { exact: true })
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
  expect(await size('New')).toBeLessThanOrEqual(await size('Price Card'));
});

test('CANVAS-COMP-034: clicking a card with an element selected inserts an instance right after it', async ({
  page,
}) => {
  const { frame, made } = await priceCard(page);
  await made.click();
  await expect(frame.locator('.price-card')).toHaveCount(2);
  await expect(frame.locator('.price-card').nth(1)).toHaveAttribute('data-uo-instance', /.+/);
});

test('CANVAS-COMP-035: the layers list marks a main and an instance with their own glyphs', async ({
  page,
}) => {
  const { frame, made } = await priceCard(page);
  await made.click();
  await expect(frame.locator('[data-uo-instance]')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Layers' }).click();
  const glyph = (role: string) =>
    page.locator(`[role="treeitem"][data-component="${role}"] .cv-ed-kind use`);
  await expect(glyph('main')).toHaveAttribute('href', /#component$/);
  await expect(glyph('instance')).toHaveAttribute('href', /#instance$/);
});

test('CANVAS-COMP-034: dropping a library card on a frame adopts the component and places an instance there', async ({
  page,
}) => {
  await priceCard(page);
  // Publish Canvas 1's components.
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish Library' });
  await expect(dialog.getByRole('checkbox', { name: 'Price Card' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText(/unpublished change/)).toHaveCount(0);
  // A second canvas tab offers it under Canvas 1.
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('tab', { name: 'Canvas 2' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await drawFrame(page);
  await page.getByRole('tab', { name: 'Assets' }).click();
  const card = page
    .getByRole('list', { name: 'Canvas 1' })
    .getByRole('listitem', { name: 'Price Card' });
  await expect(card).toBeVisible();
  const target = await page.locator('.cv-frame:visible').first().boundingBox();
  if (!target) throw new Error('no frame');
  await card.hover();
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await page.mouse.up();
  const frame = page.frameLocator('.cv-frame:visible iframe');
  await expect(frame.locator('[data-uo-instance]')).toHaveCount(1);
  await expect(frame.locator('.price-card')).toHaveCount(1);
  await expect(
    page.getByRole('list', { name: 'Components' }).getByRole('listitem', { name: 'Price Card' }),
  ).toBeVisible();
});

test('CANVAS-COMP-035: a main with no instances here but linked from another tab says "No instances on this canvas."', async ({
  page,
}) => {
  const { frame } = await priceCard(page);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish Library' });
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText(/unpublished change/)).toHaveCount(0);
  await page.getByRole('tab', { name: 'Design' }).click();
  await expect(page.getByText('No instances yet.')).toBeVisible();

  // Canvas 2 places one from the library.
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('tab', { name: 'Canvas 2' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await drawFrame(page);
  await page.getByRole('tab', { name: 'Assets' }).click();
  await page
    .getByRole('list', { name: 'Canvas 1' })
    .getByRole('listitem', { name: 'Price Card' })
    .click();
  await expect(
    page.frameLocator('.cv-frame:visible iframe').locator('[data-uo-instance]'),
  ).toHaveCount(1);

  await page.getByRole('tab', { name: 'Canvas 1' }).click();
  await expect(page.getByRole('tab', { name: 'Canvas 1' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('tab', { name: 'Design' }).click();
  const card = await frame.locator('.price-card').first().boundingBox();
  if (!card) throw new Error('no card');
  // A click picks the card, whether or not its frame was selected (CANVAS-EDIT-008).
  await page.mouse.click(card.x + 8, card.y + 8);
  await expect(page.getByText('No instances on this canvas.')).toBeVisible();
  await expect(page.getByText('No instances yet.')).toHaveCount(0);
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

test("CANVAS-COMP-035: the main's Description caption sits above its field, apart from the placeholder", async ({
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
    h.session.pick({ frame: 'a', elements: [card] });
    h.show('component-section');
  }, doc('<div class="card"><h3>Pro</h3></div>'));
  const field = page.getByRole('textbox', { name: 'Description' });
  await expect(field).toHaveAttribute('placeholder', 'When should this be used?');
  // Nothing else shares the field's box.
  await expect(field.locator('xpath=..')).toHaveText('');
  const caption = page.getByText('Description', { exact: true });
  const [above, box] = await Promise.all([caption.boundingBox(), field.boundingBox()]);
  expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual(box?.y ?? 0);
});

test('CANVAS-COMP-031: Import from another workbook copies a component with a main', async ({
  page,
}) => {
  await priceCard(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  await expect(page.getByRole('region', { name: 'Stage' })).toBeVisible();
  await page.getByRole('tab', { name: 'Assets' }).click();
  await page.getByRole('button', { name: 'Import from another workbook…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import Components' });
  await expect(dialog.getByRole('combobox', { name: 'Source' })).toHaveValue(/.+/);
  await dialog.getByRole('checkbox', { name: 'Price Card' }).check();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const made = page
    .getByRole('list', { name: 'Components' })
    .getByRole('listitem', { name: 'Price Card' });
  await expect(made).toBeVisible();
  await made.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Go to Main' })).toBeEnabled();
});

test('CANVAS-COMP-035: a drawn rectangle made a component is "Rectangle", and Insert Instance puts the copy beside it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  await drawFrame(page);
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await page.keyboard.press('r');
  await page.mouse.move(box.x + 240, box.y + 160);
  await page.mouse.down();
  await page.mouse.move(box.x + 340, box.y + 240, { steps: 4 });
  await page.mouse.up();
  const frame = page.frameLocator('.cv-frame iframe');
  await expect(frame.locator('[data-uo-drawing="rectangle"]')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Assets' }).click();
  const made = page
    .getByRole('list', { name: 'Components' })
    .getByRole('listitem', { name: 'Rectangle' });
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+Alt+KeyK');
    await expect(made).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.getByRole('tab', { name: 'Design' }).click();
  await expect(page.getByText('Rectangle', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Div', { exact: true })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Assets' }).click();
  await made.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert Instance' }).click();
  const shapes = frame.locator('[data-uo-drawing="rectangle"]');
  await expect(shapes).toHaveCount(2);
  const [main, copy] = await shapes.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top };
    }),
  );
  expect(copy?.left).toBe((main?.right ?? 0) + 40);
  expect(copy?.top).toBe(main?.top);
});

test("CANVAS-COMP-034: dragging a drawn rectangle's card into another frame centres the instance on the pointer and picks it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 806 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New workbook', exact: true }).click();
  await page.getByRole('button', { name: 'Add Document' }).click();
  await page.getByRole('menuitem', { name: 'New Canvas' }).click();
  const stage = page.getByRole('region', { name: 'Stage' });
  await expect(stage).toBeVisible();
  const box = await stage.boundingBox();
  if (!box) throw new Error('no stage');
  await drawFrame(page, { x: 40, y: 80 });
  await page.keyboard.press('r');
  await page.mouse.move(box.x + 80, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + 230, { steps: 4 });
  await page.mouse.up();
  const frames = page.locator('.cv-frame iframe');
  await expect(
    page.frameLocator('.cv-frame iframe').first().locator('[data-uo-drawing="rectangle"]'),
  ).toHaveCount(1);
  await page.getByRole('tab', { name: 'Assets' }).click();
  const made = page
    .getByRole('list', { name: 'Components' })
    .getByRole('listitem', { name: 'Rectangle' });
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+Alt+KeyK');
    await expect(made).toBeVisible({ timeout: 500 });
  }).toPass();

  // A second frame, then the card dragged onto it.
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  await page.mouse.move(box.x + 600, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 940, box.y + 480, { steps: 6 });
  await page.mouse.up();
  await expect(frames).toHaveCount(2);
  // The stage orders its frames by stacking: find the second by what it holds.
  const drop = { x: box.x + 800, y: box.y + 300 };
  await made.hover();
  await page.mouse.down();
  await page.mouse.move(drop.x, drop.y, { steps: 8 });
  await page.mouse.up();

  const holding = async () => {
    const out: {
      main: boolean;
      instance: { x: number; y: number; width: number; height: number } | null;
    }[] = [];
    for (const i of [0, 1]) {
      const frame = page.frameLocator('.cv-frame iframe').nth(i);
      const main = (await frame.locator('[data-uo-component]').count()) > 0;
      const instance = frame.locator('[data-uo-instance]');
      out.push({
        main,
        instance: (await instance.count()) === 1 ? await instance.boundingBox() : null,
      });
    }
    return out;
  };
  // In the other frame, not the main's, centred on the drop point.
  await expect
    .poll(async () => {
      const held = await holding();
      const r = held.find((f) => !f.main)?.instance;
      if (!r || held.some((f) => f.main && f.instance)) return Number.POSITIVE_INFINITY;
      return Math.round(Math.hypot(r.x + r.width / 2 - drop.x, r.y + r.height / 2 - drop.y));
    })
    .toBeLessThanOrEqual(1);
  await page.getByRole('tab', { name: 'Design' }).click();
  await expect(page.getByText('Instance', { exact: true })).toBeVisible();
});

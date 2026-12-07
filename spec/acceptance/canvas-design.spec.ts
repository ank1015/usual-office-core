// The Design pane with elements picked (spec/canvas/editing.md CANVAS-EDIT-010 … -018): what it
// reads and the styles its fields write, in the app.
import { readFile } from 'node:fs/promises';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';

import { canvasWith, clickIn, layerRow } from './canvas-edit-fixture.ts';

const design = (page: Page) => page.getByRole('tabpanel', { name: 'Design' });

/** How many faces the frame's document has for a family once it asks for them. */
const facesIn = (frame: FrameLocator, family: string) =>
  frame
    .locator('body')
    .evaluate((_, name) => document.fonts.load(`16px "${name}"`).then((f) => f.length), family);

const fontBytes = await readFile(
  new URL('../../apps/web/public/fonts/selawkb.woff2', import.meta.url),
);

/** Google Fonts answered locally: each family's stylesheet has one face, the fixture file. */
async function stubGoogleFonts(page: Page) {
  await page.context().route('https://fonts.googleapis.com/**', async (route) => {
    const family = (new URL(route.request().url()).searchParams.get('family') ?? '').split(':')[0];
    await route.fulfill({
      contentType: 'text/css',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: `@font-face { font-family: '${family}'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/test/fixture.woff2) format('woff2'); }`,
    });
  });
  await page.context().route('https://fonts.gstatic.com/**', (route) =>
    route.fulfill({
      contentType: 'font/woff2',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: fontBytes,
    }),
  );
}

/** Types a value into a Design pane field and commits it with Enter. */
async function type(page: Page, name: string, value: string) {
  const field = design(page).getByRole('textbox', { name, exact: true });
  await field.click();
  await field.fill(value);
  await field.press('Enter');
}

/** Expects the primary picked element's stored source, as the HTML tab shows it, to match. */
/** Picks a family in the font picker: opened, searched for `search`, its option clicked. */
async function pickFont(page: Page, search: string, option: string | RegExp) {
  await design(page).getByRole('button', { name: 'Font family' }).click();
  await page.getByRole('combobox', { name: 'Search fonts' }).fill(search);
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click();
}

async function expectSource(page: Page, ...patterns: (RegExp | string)[]) {
  await page.getByRole('tab', { name: 'HTML' }).click();
  const code = page.getByRole('textbox', { name: 'Element HTML' });
  for (const p of patterns)
    await expect(code).toHaveValue(typeof p === 'string' ? new RegExp(escape(p)) : p);
  await page.getByRole('tab', { name: 'Design' }).click();
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test.describe('CANVAS-EDIT design pane', () => {
  test('CANVAS-EDIT-011 differing values read Mixed; one typed value sets all in one step', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<p class="a" style="font-size:14px">One</p><p class="b" style="font-size:16px">Two</p>',
    );
    await clickIn(page, frame, 'p.a');
    await clickIn(page, frame, 'p.b', { shift: true });
    const size = design(page).getByRole('textbox', { name: 'Font size', exact: true });
    await expect(size).toHaveAttribute('placeholder', 'Mixed');
    await type(page, 'Font size', '18');
    await expect(frame.locator('p.a')).toHaveCSS('font-size', '18px');
    await expect(frame.locator('p.b')).toHaveCSS('font-size', '18px');
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(frame.locator('p.a')).toHaveCSS('font-size', '14px');
    await expect(frame.locator('p.b')).toHaveCSS('font-size', '16px');
  });

  test('CANVAS-EDIT-010 a partly locked pick edits the unlocked ones and says so', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<p>One</p><p>Two</p><p data-uo-locked="true">Three</p>',
    );
    await clickIn(page, frame, 'p:nth-child(1)');
    await layerRow(page, 'Two').click({ modifiers: ['ControlOrMeta'] });
    await layerRow(page, 'Three').click({ modifiers: ['ControlOrMeta'] });
    await expect(design(page).getByRole('status')).toHaveText('2 of 3 layers editable');
    await type(page, 'Opacity', '50');
    await expect(frame.locator('p').nth(0)).toHaveCSS('opacity', '0.5');
    await expect(frame.locator('p').nth(1)).toHaveCSS('opacity', '0.5');
    await expect(frame.locator('p').nth(2)).toHaveCSS('opacity', '1');
  });

  test('CANVAS-EDIT-012 typing X places the box that far from its parent', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<div style="position:relative;margin:30px;width:300px;height:200px"><div class="x" style="position:absolute;left:5px;top:5px;width:50px;height:50px;background:#7719aa"></div></div>',
    );
    await clickIn(page, frame, '.x');
    await type(page, 'X', '40');
    await expect(frame.locator('.x')).toHaveCSS('left', '40px');
  });

  test('CANVAS-EDIT-013 fill on a flex row child grows it; Keep ratio sizes the other axis', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div style="display:flex;width:400px"><div class="c" style="width:80px;height:40px;background:#ccc"></div></div><div class="r" style="width:200px;height:100px;background:#7719aa"></div>',
    );
    await clickIn(page, frame, '.c');
    await design(page).getByRole('combobox', { name: 'Width mode' }).selectOption('fill');
    await expect(frame.locator('.c')).toHaveCSS('flex-grow', '1');
    await expectSource(
      page,
      /[^-]width: ?auto/,
      /flex-grow: ?1/,
      /flex-shrink: ?1/,
      /flex-basis: ?0px/,
      /min-width: ?0px/,
    );
    await clickIn(page, frame, '.r');
    await design(page).getByRole('button', { name: 'Keep ratio' }).click();
    await expectSource(page, /aspect-ratio: ?200 \/ 100/);
    await type(page, 'Width', '300');
    await expect(frame.locator('.r')).toHaveCSS('height', '150px');
    await expectSource(page, /[^-]width: ?300px/, /[^-]height: ?auto/, /aspect-ratio: ?200 \/ 100/);
  });

  test('CANVAS-EDIT-013 W reads the rendered size with a stroke, and a typed W is the rendered width', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="b" style="width:300px;height:100px;background:#ccc"></div>',
    );
    await clickIn(page, frame, '.b');
    const width = design(page).getByRole('textbox', { name: 'Width', exact: true });
    await expect(width).toHaveValue('300');
    await design(page).getByRole('button', { name: 'Add stroke' }).click();
    await expect(frame.locator('.b')).toHaveCSS('border-top-width', '1px');
    const box = await frame.locator('.b').boundingBox();
    await expect(width).toHaveValue(String(box?.width));
    await type(page, 'Width', '250');
    await expect.poll(async () => (await frame.locator('.b').boundingBox())?.width).toBe(250);
    await expect(width).toHaveValue('250');
  });

  test('CANVAS-EDIT-014 the alignment grid matches what is seen in a reversed row', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="f" style="display:flex;flex-direction:row-reverse;width:300px;height:120px;background:#eee"><span>A</span><span>B</span></div>',
    );
    await clickIn(page, frame, '.f');
    await design(page).getByRole('button', { name: 'Align top left' }).click();
    await expect(frame.locator('.f')).toHaveCSS('justify-content', /^(flex|flow)-end$/);
    await expectSource(page, /justify-content: ?flex-end/, /align-items: ?flex-start/);
  });

  test('CANVAS-EDIT-015 the horizontal padding pair writes left and right', async ({ page }) => {
    const { frame } = await canvasWith(page, '<div class="p" style="height:60px">Box</div>');
    await clickIn(page, frame, '.p');
    await type(page, 'Horizontal padding', '8');
    await expect(frame.locator('.p')).toHaveCSS('padding-left', '8px');
    await expect(frame.locator('.p')).toHaveCSS('padding-right', '8px');
    await expect(frame.locator('.p')).toHaveCSS('padding-top', '0px');
  });

  test('CANVAS-EDIT-015 clearing padding held by a shorthand stores what is shown', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<div class="p" style="padding:8px">Box</div>');
    await clickIn(page, frame, '.p');
    await type(page, 'Horizontal padding', '');
    await expect(frame.locator('.p')).toHaveCSS('padding-left', '0px');
    await expectSource(page, 'padding-top: 8px', 'padding-bottom: 8px');
    await page.getByRole('tab', { name: 'HTML' }).click();
    await expect(page.getByRole('textbox', { name: 'Element HTML' })).not.toHaveValue(
      /padding-left|padding:/,
    );
  });

  test('CANVAS-EDIT-018 an ellipse reads its radius as 50%, and a typed radius stays a percentage', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="e" style="width:80px;height:60px;border-radius:50%;background:#ccc"></div>',
    );
    await clickIn(page, frame, '.e');
    const radius = design(page).getByRole('textbox', { name: 'Corner radius', exact: true });
    await expect(radius).toHaveValue('50');
    const field = design(page).locator('label', {
      has: page.getByRole('textbox', { name: 'Corner radius', exact: true }),
    });
    await expect(field.locator('.cv-ui-field-unit')).toHaveText('%');
    await type(page, 'Corner radius', '25');
    await expect(frame.locator('.e')).toHaveCSS('border-top-left-radius', '25%');
    await expectSource(page, /border-radius: ?25%/);
  });

  test('CANVAS-EDIT-016 choosing a Google font writes it with its generic family', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="t">Words</p>');
    await clickIn(page, frame, '.t');
    await pickFont(page, 'Inter', 'Inter');
    await expect(design(page).getByRole('button', { name: 'Font family' })).toHaveText('Inter');
    await expect(frame.locator('.t')).toHaveCSS('font-family', /^"?Inter"?, sans-serif$/);
    await expectSource(page, /font-family: ?(&quot;|")Inter(&quot;|"), sans-serif/);
  });

  test('CANVAS-EDIT-016 a Google font chosen in the pane renders in the frame', async ({
    page,
  }) => {
    await stubGoogleFonts(page);
    const { frame } = await canvasWith(page, '<p class="t">Words</p>');
    await clickIn(page, frame, '.t');
    await pickFont(page, 'space mono', 'Space Mono');
    await expect(frame.locator('.t')).toHaveCSS('font-family', /^"?Space Mono"?, monospace$/);
    await expect.poll(() => facesIn(frame, 'Space Mono')).toBeGreaterThan(0);
    // A font the app bundles renders too.
    await pickFont(page, 'Inter', 'Inter');
    await expect.poll(() => facesIn(frame, 'Inter')).toBeGreaterThan(0);
  });

  test('CANVAS-EDIT-016 the font picker searches the families, drawing the rows in view', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="t">Words</p>');
    await clickIn(page, frame, '.t');
    await design(page).getByRole('button', { name: 'Font family' }).click();
    const list = page.getByRole('listbox', { name: 'Font family' });
    await expect(list.getByRole('option', { name: 'Inter', exact: true })).toBeAttached();
    expect(await list.getByRole('option').count()).toBeLessThan(100);
    const search = page.getByRole('combobox', { name: 'Search fonts' });
    await expect(search).toBeFocused();
    await search.fill('mono');
    const second = (await list.getByRole('option').nth(1).textContent()) ?? '';
    expect(second.toLowerCase()).toContain('mono');
    await search.press('ArrowDown');
    await search.press('Enter');
    await expect(list).toHaveCount(0);
    await expect(design(page).getByRole('button', { name: 'Font family' })).toHaveText(second);
    await expect(frame.locator('.t')).toHaveCSS(
      'font-family',
      new RegExp(`^"?${second.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?,`),
    );
  });

  test('CANVAS-EDIT-011 Display and Blend choose from the app menus', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="b" style="width:80px;height:40px"></div>',
    );
    await clickIn(page, frame, '.b');
    const pane = design(page);
    await pane.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('menuitemradio', { name: 'Flex', exact: true }).click();
    await expect(frame.locator('.b')).toHaveCSS('display', 'flex');
    await expect(pane.getByRole('button', { name: 'Display' })).toHaveText('Flex');
    await pane.getByRole('button', { name: 'Blend' }).click();
    await expect(page.getByRole('menuitemradio', { name: 'Normal' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByRole('menuitemradio', { name: 'Multiply' }).click();
    await expect(frame.locator('.b')).toHaveCSS('mix-blend-mode', 'multiply');
  });

  test('CANVAS-EDIT-011 paired fields share the grid: X, W, Gap, Padding, Margin, Opacity, Blend', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="b" style="width:80px;height:40px"></div>',
    );
    await clickIn(page, frame, '.b');
    const pane = design(page);
    await expect(pane.getByRole('textbox', { name: 'Width', exact: true })).toBeVisible();
    await expect(pane.locator('.cv-de-group .cv-ui-field')).toHaveCount(6);
    // The widths of W, H, X, Opacity, Blend and the six Gap, Padding and Margin fields, at once.
    const widths = () =>
      pane.evaluate((el) => {
        const fields = [
          ...['Width', 'Height', 'X', 'Opacity', 'Blend'].map((name) =>
            el.querySelector(`[aria-label="${name}"]`)?.closest('.cv-ui-field'),
          ),
          ...el.querySelectorAll('.cv-de-group .cv-ui-field'),
        ];
        return [...new Set(fields.map((f) => Math.round(f?.getBoundingClientRect().width ?? 0)))];
      });
    await expect.poll(widths).toHaveLength(1);
    expect((await widths())[0]).toBeGreaterThan(80);
    const slider = pane.getByRole('slider', { name: 'Corner radius slider' });
    expect((await slider.boundingBox())?.height).toBeLessThanOrEqual(12);
  });

  test('CANVAS-EDIT-004 a style the canvas refuses is taken off the live element too', async ({
    page,
  }) => {
    // A frame font whose name is longer than a style value may be (CANVAS-EL-016).
    const { frame } = await canvasWith(
      page,
      '<p class="t" style="font-family: serif">Words</p>' +
        "<script>document.fonts.add(new FontFace('Long' + 'a'.repeat(10000), 'local(Arial)'));</script>",
    );
    await clickIn(page, frame, '.t');
    await pickFont(page, 'Longaaa', /^Longa+$/);
    await expect(frame.locator('.t')).toHaveCSS('font-family', 'serif');
  });

  test('CANVAS-EDIT-017 fill on an SVG icon paints its paths and leaves its defs', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<svg class="i" width="80" height="80" viewBox="0 0 24 24"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><path d="M2 2H22V22Z" fill="#333"/><path d="M2 22H12V12Z" fill="#333"/></svg>',
    );
    await clickIn(page, frame, 'svg.i path:first-of-type');
    await layerRow(page, /^svg/).click();
    await expect(layerRow(page, /^svg/)).toHaveAttribute('aria-selected', 'true');
    const hex = design(page).getByRole('textbox', { name: 'Fill hex' });
    await hex.fill('7719AA');
    await hex.press('Enter');
    await expect(frame.locator('path').nth(0)).toHaveCSS('fill', 'rgb(119, 25, 170)');
    await expect(frame.locator('path').nth(1)).toHaveCSS('fill', 'rgb(119, 25, 170)');
    expect(await frame.locator('defs').getAttribute('style')).toBeNull();
    expect(await frame.locator('linearGradient').getAttribute('style')).toBeNull();
  });

  test('CANVAS-EDIT-018 shadows are written as one list; a blur keeps other filters', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="s" style="width:100px;height:100px;background:#fff;filter:saturate(2)"></div>',
    );
    await clickIn(page, frame, '.s');
    const pane = design(page);
    await pane.getByRole('button', { name: 'Add effect' }).click();
    await expect(pane.getByRole('group', { name: 'Drop shadow 1' })).toBeVisible();
    await pane.getByRole('button', { name: 'Add effect' }).click();
    await pane
      .getByRole('group', { name: 'Drop shadow 2' })
      .getByRole('combobox', { name: 'Effect' })
      .selectOption('inner');
    await expect(pane.getByRole('group', { name: 'Inner shadow 2' })).toBeVisible();
    await expectSource(
      page,
      'box-shadow: 0px 4px 4px 0px #00000040, inset 0px 4px 4px 0px #00000040',
    );
    await pane
      .getByRole('group', { name: 'Inner shadow 2' })
      .getByRole('combobox', { name: 'Effect' })
      .selectOption('layerBlur');
    await type(page, 'Layer blur radius', '4');
    await expect(frame.locator('.s')).toHaveCSS('filter', 'saturate(2) blur(4px)');
    await expectSource(page, 'filter: saturate(2) blur(4px)');
  });

  test('CANVAS-EDIT-017 More Colors previews the fill live and stores it once on OK', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="b" style="width:100px;height:100px;background-color:#ffffff"></div>',
    );
    await clickIn(page, frame, '.b');
    await design(page).getByRole('button', { name: 'Fill color' }).click();
    await page.getByRole('menuitem', { name: 'More Colors...' }).click();
    const dialog = page.getByRole('dialog', { name: 'Custom Colors' });
    const hex = dialog.getByRole('textbox', { name: 'Hex' });
    await hex.fill('#00ff00');
    await hex.press('Tab');
    await expect(frame.locator('.b')).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await dialog.getByRole('button', { name: 'OK' }).click();
    await expectSource(page, /background-color: ?#00ff00/i);
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(frame.locator('.b')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  });

  test('CANVAS-TOKEN-014 a token made from a fill binds it in one step; Unlink writes the hex', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="b" style="width:100px;height:100px;background-color:#7719aa"></div>',
    );
    await clickIn(page, frame, '.b');
    const pane = design(page);
    // The token button takes clicks once its field is hovered, as under a real pointer.
    await pane.getByRole('group', { name: 'Fill' }).hover();
    await pane.getByRole('button', { name: 'Fill token' }).click();
    await page.getByRole('menuitem', { name: 'Create Token...' }).click();
    const name = page.getByRole('textbox', { name: 'Token name' });
    await expect(name).toHaveValue('color-1');
    await expect(page.getByRole('textbox', { name: 'Token value' })).toHaveValue('#7719aa');
    await name.press('Enter');
    await expect(pane.getByRole('group', { name: 'Fill' }).getByText('color-1')).toBeVisible();
    await expectSource(page, /background-color: ?var\(--color-1\)/);
    await expect(frame.locator('.b')).toHaveCSS('background-color', 'rgb(119, 25, 170)');
    await pane.getByRole('button', { name: 'Unlink token' }).click();
    await expectSource(page, /background-color: ?#7719aa/i);
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await clickIn(page, frame, '.b');
    await expectSource(page, /background-color: ?var\(--color-1\)/);
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await clickIn(page, frame, '.b');
    // The token and its binding went in one step.
    await expectSource(page, /background-color: ?#7719aa/i);
    await pane.getByRole('group', { name: 'Fill' }).hover();
    await pane.getByRole('button', { name: 'Fill token' }).click();
    await expect(page.getByRole('menuitem', { name: /^color-1/ })).toHaveCount(0);
  });

  test('CANVAS-TOKEN-014 a vector fill bound to a token shows the token', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<svg class="i" width="80" height="80" viewBox="0 0 24 24"><path d="M2 2H22V22Z" fill="#7719aa"/></svg>',
    );
    await clickIn(page, frame, 'svg.i path');
    await layerRow(page, /^svg/).click();
    await expect(layerRow(page, /^svg/)).toHaveAttribute('aria-selected', 'true');
    const pane = design(page);
    await pane.getByRole('group', { name: 'Fill' }).hover();
    await pane.getByRole('button', { name: 'Fill token' }).click();
    await page.getByRole('menuitem', { name: 'Create Token...' }).click();
    await page.getByRole('textbox', { name: 'Token name' }).press('Enter');
    await expect(frame.locator('path')).toHaveAttribute('style', /fill: ?var\(--color-1\)/);
    await expect(pane.getByRole('group', { name: 'Fill' }).getByText('color-1')).toBeVisible();
    await expect(pane.getByRole('button', { name: 'Unlink token' })).toBeVisible();
  });

  test('CANVAS-EDIT-033 Replace by URL refuses a data: URL with inline_data', async ({ page }) => {
    const { frame } = await canvasWith(
      page,
      '<img class="pic" width="60" height="40" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2260%22 height=%2240%22%3E%3Crect width=%2260%22 height=%2240%22 fill=%22red%22/%3E%3C/svg%3E">',
    );
    await clickIn(page, frame, 'img.pic');
    await design(page).getByRole('button', { name: 'Replace image' }).click();
    const dialog = page.getByRole('dialog', { name: 'Replace Image' });
    await dialog.getByRole('textbox', { name: 'Image URL' }).fill('data:image/png;base64,AAAA');
    await dialog.getByRole('button', { name: 'Replace' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(/^inline_data/);
  });

  test('CANVAS-EDIT-016 while text is edited, the fields read the selected run', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<p class="t" style="font-size:16px">Small <span style="font-size:32px">big</span></p>',
    );
    await clickIn(page, frame, 'p.t', { clickCount: 2 });
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(1);
    const size = design(page).getByRole('textbox', { name: 'Font size', exact: true });
    await clickIn(page, frame, 'p.t span', { clickCount: 2 });
    await expect(size).toHaveValue('32');
    await clickIn(page, frame, 'p.t', { clickCount: 1 });
    const small = await frame.locator('p.t').boundingBox();
    if (!small) throw new Error('no p');
    await page.mouse.dblclick(small.x + 10, small.y + small.height / 2);
    await expect(size).toHaveValue('16');
  });
});

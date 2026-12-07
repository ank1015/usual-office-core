// Element editing in the canvas tab (spec/canvas/editing.md CANVAS-EDIT-008 … -045): picking,
// double-click, grips, drags, the text toolbar, the layers panel's element rows, the HTML tab,
// the element commands and the context menu, in the app.
import { expect, test } from '@playwright/test';

import { addFrame, canvasWith, clickIn, dragTo, layerRow } from './canvas-edit-fixture.ts';

test.describe('CANVAS-EDIT element editing', () => {
  test('CANVAS-EDIT-008 a click picks the element, Shift+click adds, Tab walks siblings', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<ul style="padding:20px"><li>One</li><li>Two</li><li>Three</li></ul>',
    );
    await clickIn(page, frame, 'li:nth-child(1)');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await expect(layerRow(page, 'One')).toHaveAttribute('aria-selected', 'true');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
    await expect(layerRow(page, 'One')).toHaveAttribute('aria-selected', 'true');
    // Tab walks the Layers rows, front first (CANVAS-EDIT-041): from the first item, the last.
    await page.keyboard.press('Tab');
    await expect(layerRow(page, 'Three')).toHaveAttribute('aria-selected', 'true');
    await clickIn(page, frame, 'li:nth-child(2)', { shift: true });
    await expect(page.locator('.cv-ed-picked')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(0);
  });

  test('CANVAS-EDIT-009 a double-click on a paragraph starts text editing with the toolbar', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p style="padding:8px">Hello words</p>');
    await clickIn(page, frame, 'p', { clickCount: 2 });
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(1);
    await expect(page.getByRole('toolbar', { name: 'Text formatting' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(0);
  });

  test('CANVAS-EDIT-037 Delete removes the picked element; Mod+D duplicates it', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p><p class="b">Two</p>');
    await clickIn(page, frame, 'p.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+d');
    await expect(frame.locator('p.a')).toHaveCount(2);
    await page.keyboard.press('Backspace');
    await expect(frame.locator('p.a')).toHaveCount(1);
    await expect(frame.locator('p.b')).toHaveCount(1);
  });

  test('CANVAS-EDIT-041 the eye on an element row hides it', async ({ page }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p><p class="b">Two</p>');
    await clickIn(page, frame, 'p.a');
    const row = layerRow(page, 'One');
    await row.hover();
    await row.getByRole('button', { name: 'Hide' }).click();
    await expect(frame.locator('p.a')).toBeHidden();
    await row.getByRole('button', { name: 'Show' }).click();
    await expect(frame.locator('p.a')).toBeVisible();
  });

  test('CANVAS-EDIT-020 a refused HTML edit shows its message and leaves the frame', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p>');
    await clickIn(page, frame, 'p.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.getByRole('tab', { name: 'HTML' }).click();
    const code = page.getByRole('textbox', { name: 'Element HTML' });
    await code.fill('<p class="a"><div>Two</div></p>');
    await code.blur();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(code).toHaveValue('<p class="a"><div>Two</div></p>');
    await expect(frame.locator('p.a')).toHaveText('One');
    await expect(frame.locator('div')).toHaveCount(0);
  });

  test('CANVAS-EDIT-020 the HTML tab wraps a long line at the panel edge', async ({ page }) => {
    const words = 'word '.repeat(60);
    const { frame } = await canvasWith(page, `<p class="long" style="margin:0">${words}</p>`);
    await clickIn(page, frame, '.long');
    await page.getByRole('tab', { name: 'HTML' }).click();
    const code = page.getByRole('textbox', { name: 'Element HTML' });
    await expect(code).toHaveValue(/word word/);
    const { scroll, client } = await code.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    expect(scroll).toBeLessThanOrEqual(client);
  });

  test('CANVAS-EDIT-020 changing the tag keeps the field in use, and the typing is one step', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p>');
    await clickIn(page, frame, 'p.a');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.getByRole('tab', { name: 'HTML' }).click();
    const code = page.getByRole('textbox', { name: 'Element HTML' });
    await code.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('<h2 class="a">One</h2>');
    await expect(frame.locator('h2.a')).toHaveText('One');
    // The element has a new id; the field is the same one, still typed in.
    await expect(code).toBeFocused();
    for (let i = 0; i < '</h2>'.length; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.type(' more');
    await expect(frame.locator('h2.a')).toHaveText('One more');
    await expect(code).toBeFocused();
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(frame.locator('p.a')).toHaveText('One');
    await expect(frame.locator('h2')).toHaveCount(0);
  });

  test('CANVAS-EDIT-041 dragging a row into a p shows no drop; into a div moves it there', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="box" data-uo-name="Box" style="padding:12px;min-height:30px"><span>Inside</span></div><p class="para">Para</p><h2 class="h">Head</h2>',
    );
    await clickIn(page, frame, 'h2');
    const head = layerRow(page, 'Head');
    await expect(head).toHaveAttribute('aria-selected', 'true');
    await dragTo(page, head, layerRow(page, 'Para'));
    await expect(layerRow(page, 'Para')).not.toHaveAttribute('data-drop', 'into');
    const box = layerRow(page, /^Box/);
    const target = await box.boundingBox();
    if (!target) throw new Error('no div row');
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 4 });
    await expect(box).toHaveAttribute('data-drop', 'into');
    await page.mouse.up();
    await expect(frame.locator('div.box > h2')).toHaveCount(1);
  });

  test('CANVAS-EDIT-041 dropping a row on another frame moves the element there', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p class="a">One</p><p class="b">Two</p>');
    const first = (await page.locator('.cv-frame').first().getAttribute('data-frame')) ?? '';
    const other = await addFrame(
      page,
      '<div class="home">Home</div>',
      { x: 760, y: 120 },
      { x: 1000, y: 320 },
    );
    await page.locator(`[data-row="${first}"]`).click();
    await clickIn(page, frame, 'p.b');
    await expect(layerRow(page, 'Two')).toHaveAttribute('aria-selected', 'true');
    await dragTo(page, layerRow(page, 'Two'), page.locator(`[data-row="${other.id}"]`));
    await page.mouse.up();
    await expect(other.frame.locator('p.b')).toHaveText('Two');
    await expect(frame.locator('p.b')).toHaveCount(0);
    await expect(frame.locator('p.a')).toHaveCount(1);
  });

  test('CANVAS-EDIT-042 linking "example.com" on a button writes an https href', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<button class="go">Go</button>');
    await clickIn(page, frame, 'button.go');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+Shift+u');
    const dialog = page.getByRole('dialog', { name: 'Link' });
    await dialog.getByRole('textbox', { name: 'Address' }).fill('example.com');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('tab', { name: 'HTML' }).click();
    await expect(page.getByRole('textbox', { name: 'Element HTML' })).toHaveValue(
      /href="https:\/\/example\.com"/,
    );
    await expect(frame.locator('[href="https://example.com"]')).toHaveCount(1);
    await page.getByRole('tab', { name: 'Design' }).click();
    await page.getByRole('region', { name: 'Stage' }).focus();
    await clickIn(page, frame, 'button.go');
    await page.keyboard.press('ControlOrMeta+Shift+u');
    await expect(dialog.getByRole('textbox', { name: 'Address' })).toHaveValue(
      'https://example.com',
    );
    await dialog.getByRole('button', { name: 'Remove' }).click();
    await expect(frame.locator('[href]')).toHaveCount(0);
    await expect(frame.locator('button.go')).toHaveText('Go');
  });

  test('CANVAS-EDIT-039 a pasted copy whose id clashes carries its #id rules renamed', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<p id="hero">Hero</p><style>#hero { color: rgb(119, 25, 170); }</style>',
    );
    await clickIn(page, frame, '#hero');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(frame.locator('#hero-copy')).toHaveText('Hero');
    await expect(frame.locator('#hero-copy')).toHaveCSS('color', 'rgb(119, 25, 170)');
  });

  test('CANVAS-EDIT-039 a copy styled through an ancestor keeps its look in another frame', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="wrap" style="padding:20px"><div class="card">Card <b class="t">T</b></div></div>' +
        '<style>.wrap .card { color: rgb(255, 0, 0); } .wrap .card .t { color: rgb(0, 0, 255); }' +
        ' .card { color: rgb(0, 128, 0); }</style>',
    );
    const other = await addFrame(
      page,
      '<p class="here">Here</p>',
      { x: 760, y: 120 },
      { x: 1100, y: 400 },
    );
    // A click picks the card; a double-click would edit its text (CANVAS-EDIT-009).
    await clickIn(page, frame, '.card');
    await expect(layerRow(page, 'div .card')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ControlOrMeta+c');
    await clickIn(page, other.frame, '.here');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(other.frame.locator('.card')).toHaveCSS('color', 'rgb(255, 0, 0)');
    await expect(other.frame.locator('.card .t')).toHaveCSS('color', 'rgb(0, 0, 255)');
  });

  test('CANVAS-EDIT-041 ellipses, groups and auto layout frames have their own icons; a main shows its component name', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div data-uo-drawing="ellipse" data-uo-name="Ellipse" style="position:absolute;left:300px;top:10px;width:40px;height:40px;border-radius:50%;background:#ccc"></div>' +
        '<div data-uo-name="Group"><p>In group</p></div>' +
        '<div data-uo-name="Frame" style="display:flex;flex-direction:column"><p>In frame</p></div>' +
        '<div class="price-card" style="margin:20px;padding:20px;width:120px"><h3>Pro</h3></div>',
    );
    const card = await frame.locator('.price-card').boundingBox();
    if (!card) throw new Error('no card');
    await page.mouse.click(card.x + 8, card.y + 8);
    await expect(layerRow(page, 'div .price-card')).toHaveAttribute('aria-selected', 'true');
    const icon = (name: string | RegExp) => layerRow(page, name).locator('svg.cv-ed-kind');
    await expect(icon('Ellipse')).toHaveAttribute('data-kind', 'ellipse');
    await expect(icon('Group')).toHaveAttribute('data-kind', 'group');
    await expect(icon('Frame')).toHaveAttribute('data-kind', 'autoLayoutColumn');
    await page.keyboard.press('ControlOrMeta+Alt+KeyK');
    const main = layerRow(page, 'Price Card');
    await expect(main).toHaveAttribute('data-component', 'main');
    await expect(main.locator('.cv-row-name')).toHaveCSS('color', 'rgb(151, 71, 255)');
    // Renaming the row renames the component.
    await main.locator('.cv-row-name').dblclick();
    const name = page.getByRole('textbox', { name: 'Layer name' });
    await name.fill('Plan card');
    await name.press('Enter');
    await expect(layerRow(page, 'Plan card')).toHaveAttribute('data-component', 'main');
  });

  test('CANVAS-EDIT-041 Frame Selection of absolute layers makes a row with the frame icon', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="a" style="position:absolute;left:20px;top:20px;width:40px;height:40px;background:#c00"></div>' +
        '<div class="b" style="position:absolute;left:100px;top:20px;width:40px;height:40px;background:#00c"></div>',
    );
    await clickIn(page, frame, '.a');
    await expect(layerRow(page, 'div .a')).toHaveAttribute('aria-selected', 'true');
    await clickIn(page, frame, '.b', { shift: true });
    await expect(layerRow(page, 'div .b')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ControlOrMeta+Alt+KeyG');
    await expect(frame.locator('[data-uo-name="Frame"]')).toHaveAttribute(
      'data-uo-drawing',
      'group',
    );
    await expect(layerRow(page, 'Frame').locator('svg.cv-ed-kind')).toHaveAttribute(
      'data-kind',
      'frame',
    );
  });

  test('CANVAS-EDIT-039 a floating copy pasted into a smaller frame is centred in it, one step', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="box" style="position:absolute;left:400px;top:300px;width:60px;height:40px;background:#c00"></div>',
    );
    await clickIn(page, frame, '.box');
    await expect(layerRow(page, 'div .box')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ControlOrMeta+c');
    const other = await addFrame(
      page,
      '<p class="here">Here</p>',
      { x: 700, y: 120 },
      { x: 940, y: 320 },
    );
    await clickIn(page, other.frame, '.here');
    await page.keyboard.press('ControlOrMeta+v');
    const box = other.frame.locator('.box');
    // The frame is 240 × 200 and wholly in view: the 60 × 40 box at its centre.
    await expect(box).toHaveCSS('left', '90px');
    await expect(box).toHaveCSS('top', '80px');
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(box).toHaveCount(0);
  });

  test('CANVAS-PROTO-010 a pasted frame that navigates to itself navigates to its copy', async ({
    page,
  }) => {
    await canvasWith(page, '<p>Start</p>');
    const id = (await page.locator('.cv-frame').first().getAttribute('data-frame')) ?? '';
    await page.getByRole('tab', { name: 'HTML' }).click();
    const code = page.getByRole('textbox', { name: 'Frame HTML' });
    await code.fill(
      `<!DOCTYPE html><html><head></head><body style="margin:0"><a data-uo-action="navigate:${id}">Again</a><b data-uo-action="navigate:elsewhere">Out</b></body></html>`,
    );
    await code.blur();
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(page.locator('.cv-frame')).toHaveCount(2);
    const copy = await page
      .locator('.cv-frame')
      .evaluateAll(
        (els, was) => els.map((e) => e.getAttribute('data-frame')).find((x) => x !== was),
        id,
      );
    await expect(code).toHaveValue(new RegExp(`navigate:${copy}"`));
    await expect(code).toHaveValue(/navigate:elsewhere/);
  });

  test('CANVAS-EDIT-006 Cmd+click on an http link opens it in a new tab', async ({ page }) => {
    await page
      .context()
      .route('https://example.test/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<p>Out</p>' }),
      );
    const { frame } = await canvasWith(
      page,
      '<p style="padding:20px"><a href="https://example.test/page">Away</a></p>',
    );
    const popup = page.waitForEvent('popup');
    await page.keyboard.down('ControlOrMeta');
    await clickIn(page, frame, 'a');
    await page.keyboard.up('ControlOrMeta');
    const opened = await popup;
    await opened.waitForLoadState();
    expect(opened.url()).toBe('https://example.test/page');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(0);
  });

  test('CANVAS-EDIT-006 Cmd+click on a javascript: link follows nothing and picks', async ({
    page,
  }) => {
    let opened = false;
    page.on('popup', () => (opened = true));
    page.on('dialog', () => (opened = true));
    const { frame } = await canvasWith(
      page,
      '<p style="padding:20px"><a href="javascript:alert(1)">Run</a></p>',
    );
    await page.keyboard.down('ControlOrMeta');
    await clickIn(page, frame, 'a');
    await page.keyboard.up('ControlOrMeta');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    expect(opened).toBe(false);
  });

  test('CANVAS-EDIT-006 Cmd+click on a link to a page of this canvas shows that page', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p style="padding:20px"><a>Go</a></p>');
    const pages = page.getByRole('listbox', { name: 'Pages' }).getByRole('option');
    await page.getByRole('button', { name: 'Add Page' }).click();
    await expect(pages.nth(1)).toHaveAttribute('aria-selected', 'true');
    const address = page.url();
    await pages.first().click();
    await expect(pages.first()).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('treeitem', { name: /Frame 1/ }).click();
    await page.getByRole('tab', { name: 'HTML' }).click();
    const code = page.getByRole('textbox', { name: 'Frame HTML' });
    await code.fill(
      `<!DOCTYPE html><html><head></head><body style="margin:0"><p style="padding:20px"><a href="${address}">Go</a></p></body></html>`,
    );
    await code.blur();
    await page.getByRole('tab', { name: 'Design' }).click();
    await expect(frame.locator('a[href]')).toBeVisible();
    await page.keyboard.down('ControlOrMeta');
    await clickIn(page, frame, 'a');
    await page.keyboard.up('ControlOrMeta');
    await expect(pages.nth(1)).toHaveAttribute('aria-selected', 'true');
  });

  test('CANVAS-EDIT-007 Cmd+wheel over a frame whose text is edited zooms the stage', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<p style="padding:8px">Hello</p>');
    await clickIn(page, frame, 'p', { clickCount: 2 });
    await expect(page.locator('.cv-frame[data-uo-editing]')).toHaveCount(1);
    const zoom = page.getByRole('textbox', { name: 'Zoom percentage' });
    const before = await zoom.inputValue();
    const box = await frame.locator('p').boundingBox();
    if (!box) throw new Error('no p');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -300);
    await page.keyboard.up('Control');
    await expect(zoom).not.toHaveValue(before);
  });

  test('CANVAS-EDIT-001 View › Outlines outlines elements in frames; a tool sets their cursor', async ({
    page,
  }) => {
    const { frame } = await canvasWith(page, '<div><p>One</p><span>Two</span></div>');
    const outlines = () =>
      frame
        .locator('body')
        .evaluate(() =>
          [...document.body.querySelectorAll('*')].map((el) => getComputedStyle(el).outlineStyle),
        );
    const view = page.getByRole('menubar').getByRole('menuitem', { name: 'View' });
    await view.click();
    await page.getByRole('menuitemcheckbox', { name: /^Outlines/ }).click();
    await expect.poll(outlines).toEqual(['solid', 'solid', 'solid']);
    await expect(page.locator('.cv-frame iframe')).toBeVisible();
    await view.click();
    await page.getByRole('menuitemcheckbox', { name: /^Outlines/ }).click();
    await expect.poll(outlines).toEqual(['none', 'none', 'none']);
    const cursor = () => frame.locator('p').evaluate((el) => getComputedStyle(el).cursor);
    await page
      .getByRole('toolbar', { name: 'Tools' })
      .getByRole('button', { name: 'Frame', exact: true })
      .click();
    await expect.poll(cursor).toBe('crosshair');
    await page
      .getByRole('toolbar', { name: 'Tools' })
      .getByRole('button', { name: 'Select', exact: true })
      .click();
    await expect.poll(cursor).toBe('auto');
  });

  test('CANVAS-EDIT-039 with clipboard reading allowed, a copied heading pastes as a heading', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { frame } = await canvasWith(page, '<h1 style="margin:8px">Title</h1>');
    await clickIn(page, frame, 'h1');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(frame.locator('h1')).toHaveCount(2);
    await expect(page.locator('.cv-frame')).toHaveCount(1);
  });

  test('CANVAS-EDIT-039 a copied element keeps its own style element when pasted', async ({
    page,
  }) => {
    const { frame } = await canvasWith(
      page,
      '<div class="box"><style>.box b { color: rgb(1, 2, 3); }</style><b>Bold</b></div>',
    );
    await clickIn(page, frame, '.box');
    await expect(page.locator('.cv-ed-picked')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(frame.locator('.box')).toHaveCount(2);
    await expect(frame.locator('.box > style')).toHaveCount(2);
  });

  test('CANVAS-EDIT-033 a pasted picture is named Image, at its size, centred on the stage', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { stage, frame } = await canvasWith(page, '<p class="here">Here</p>');
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(40, 30);
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.fillRect(0, 0, 40, 30);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    });
    await clickIn(page, frame, '.here');
    await page.keyboard.press('ControlOrMeta+v');
    const img = frame.locator('img');
    await expect(img).toHaveCSS('width', '40px');
    await expect(img).toHaveCSS('height', '30px');
    await expect(layerRow(page, 'Image')).toHaveAttribute('aria-selected', 'true');
    const s = await stage.boundingBox();
    const b = await img.boundingBox();
    if (!s || !b) throw new Error('no box');
    expect(b.x + b.width / 2).toBeCloseTo(s.x + s.width / 2, -1);
    // The centre of the stage's area above the floating toolbar's 70 px.
    expect(b.y + b.height / 2).toBeCloseTo(s.y + (s.height - 70) / 2, -1);
  });

  test('CANVAS-EDIT-033 pasted HTML with a data: picture lands, its picture an asset; copied into another canvas it still shows', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { frame } = await canvasWith(page, '<p class="here">Here</p>');
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await page.evaluate(async (data) => {
      const html = `<p>Pasted</p><img class="pic" alt="dot" src="data:image/png;base64,${data}">`;
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob(['Pasted'], { type: 'text/plain' }),
        }),
      ]);
    }, png);
    await clickIn(page, frame, '.here');
    await page.keyboard.press('ControlOrMeta+v');
    const pic = frame.locator('img.pic');
    await expect(pic).toHaveCount(1);
    await expect.poll(() => pic.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
    await page.getByRole('tab', { name: 'HTML' }).click();
    await expect(page.getByRole('textbox', { name: 'Element HTML' })).toHaveValue(/src="asset:/);
    await page.getByRole('tab', { name: 'Design' }).click();
    // Copied with its asset into a new canvas of the same workbook.
    await clickIn(page, frame, 'img.pic');
    await page.keyboard.press('ControlOrMeta+c');
    await page.getByRole('button', { name: 'Add Document' }).click();
    await page.getByRole('menuitem', { name: 'New Canvas' }).click();
    const stage = page.getByRole('region', { name: 'Stage' });
    await expect(stage).toBeVisible();
    await expect(page.locator('.cv-frame:visible')).toHaveCount(0);
    await page.getByRole('button', { name: 'Frame', exact: true }).click();
    const box = await stage.boundingBox();
    if (!box) throw new Error('no stage');
    await page.mouse.move(box.x + 200, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + 300, { steps: 4 });
    await page.mouse.move(box.x + 600, box.y + 420, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('.cv-frame:visible')).toHaveCount(1);
    await stage.focus();
    await page.keyboard.press('ControlOrMeta+v');
    const copy = page.frameLocator('.cv-frame:visible iframe').locator('img.pic');
    await expect(copy).toHaveCount(1);
    await expect.poll(() => copy.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  });

  test('CANVAS-EDIT-039 with clipboard reading allowed, a copied frame pastes as a frame', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await canvasWith(page, '<p>Frame</p>');
    await page.getByRole('region', { name: 'Stage' }).focus();
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    const frames = page.locator('.cv-frame');
    await expect(frames).toHaveCount(2);
    const sizes = await frames.evaluateAll((els) =>
      els.map((e) => [(e as HTMLElement).style.width, (e as HTMLElement).style.height]),
    );
    expect(sizes[1]).toEqual(sizes[0]);
    await expect(page.getByRole('treeitem', { name: /Pasted HTML/ })).toHaveCount(0);
  });
});

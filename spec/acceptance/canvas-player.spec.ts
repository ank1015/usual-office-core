// The acceptance tests of the prototype player (spec/canvas/prototypes.md, CANVAS-PROTO-001 to
// -019, and CANVAS-STAGE-030), on the canvas panels' harness page.

// oxlint-disable unicorn/consistent-function-scoping -- functions inside `page.evaluate` run in
// the page, so they stay inside it.

import { type Page, expect, test } from '@playwright/test';

import { doc, openHarness } from './canvas-panels-fixtures.ts';

type Spec = {
  id: string;
  name?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  html: string;
};

/** Adds frames to the first page, left to right unless placed; gives the page id. */
async function frames(page: Page, list: Spec[]) {
  return page.evaluate((specs) => {
    const pageId = window.harness.canvas.pages()[0]?.id ?? '';
    window.harness.apply(
      specs.map((f, i) => ({
        type: 'addFrame' as const,
        id: f.id,
        page: pageId,
        name: f.name ?? f.id.toUpperCase(),
        x: f.x ?? i * 500,
        y: f.y ?? 0,
        width: f.w ?? 400,
        height: f.h ?? 300,
        html: f.html,
      })),
    );
    window.harness.session.showPage(pageId);
    return pageId;
  }, list);
}

const player = (page: Page) => page.getByRole('dialog', { name: 'Prototype' });
const screen = (page: Page, name: string) => player(page).frameLocator(`iframe[title="${name}"]`);
const showing = (page: Page, name: string) =>
  expect(player(page).locator(`iframe[title="${name}"]`)).toHaveCount(1);
const go = (target: string, extra = '') =>
  `<button data-uo-on="click" data-uo-action="navigate:${target}"${extra}>To ${target}</button>`;

test('CANVAS-PROTO-001: the TypeScript parser reads elements as the engine does', async ({
  page,
}) => {
  await openHarness(page);
  const cases: Record<string, string>[] = [
    {
      'data-uo-on': 'click',
      'data-uo-action': 'navigate:b',
      'data-uo-interactions': '[{"on":"hover","action":"back"}]',
    },
    {
      'data-uo-interactions': JSON.stringify(
        Array.from({ length: 21 }, (_, i) => ({
          id: `i${i}`,
          on: 'click',
          action: `navigate:f${i}`,
        })),
      ),
    },
    {
      'data-uo-on': 'delay:900000',
      'data-uo-action': 'overlay:m',
      'data-uo-overlay-position': 'anchor',
      'data-uo-overlay-offset': '20,99999',
    },
    {
      'data-uo-on': 'key:Space',
      'data-uo-action': 'swap-overlay:m',
      'data-uo-overlay-backdrop': '',
      'data-uo-overlay-position': 'top-right',
    },
    { 'data-uo-interactions': '{"on":"press","action":"url:https://example.com/a b"}' },
    {
      'data-uo-interactions':
        '[{"on":"wiggle","action":"back"},{"id":"x","on":"click","action":"scroll-to: #top ","transition":"zoom","duration":"9000"},{"id":"x","on":"click","action":"close-overlay"}]',
    },
    { 'data-uo-on': 'click', 'data-uo-action': 'url:javascript:alert(1)' },
    {
      'data-uo-interactions':
        '[{"on":"click","action":"overlay:m","offset":[3.5,-2.5],"position":"anchor","closeOutside":"false","backdrop":true}]',
    },
  ];
  const out = await page.evaluate((list) => {
    const pageId = window.harness.canvas.pages()[0]?.id ?? '';
    const escape = (v: string) => v.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    const body = list
      .map(
        (attrs, i) =>
          `<div id="e${i}" ${Object.entries(attrs)
            .map(([k, v]) => `${k}="${escape(v)}"`)
            .join(' ')}></div>`,
      )
      .join('');
    window.harness.apply([
      {
        type: 'addFrame',
        id: 'p',
        page: pageId,
        name: 'P',
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        html: `<!doctype html><html><head></head><body>${body}</body></html>`,
      },
    ]);
    const norm = (value: unknown) =>
      JSON.parse(JSON.stringify(value, (_k, v) => (v === null ? undefined : v)));
    return list.map((attrs, i) => {
      const element = window.harness.canvas.select('p', `#e${i}`).elements[0] ?? '';
      return {
        engine: norm(window.harness.canvas.interactions('p', element)),
        ours: norm(window.harness.parseInteractions(attrs)),
      };
    });
  }, cases);
  for (const one of out) expect(one.ours).toEqual(one.engine);
});

test('CANVAS-PROTO-012: a design script posting navigate:../../x makes the player do nothing', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(
        '<p>A</p><button id="forge">Forge</button><script>document.getElementById("forge").onclick = () => parent.postMessage({ type: "uo:proto-action", interaction: { trigger: "click", action: "navigate", target: "../../x", transition: "instant", duration: 300 }, rect: { x: 0, y: 0, width: 1, height: 1 } }, "*");</script>',
      ),
    },
    { id: 'b', html: doc('<p>B</p>') },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  await screen(page, 'A').getByRole('button', { name: 'Forge' }).click();
  await expect(player(page)).toHaveAttribute('data-stack', '1');
  await showing(page, 'A');
});

test('CANVAS-PROTO-013: a 390 × 844 frame on a 1440 × 900 viewport shows at scale 1 in fit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto('/harness/canvas-panels.html');
  await expect(page.locator('body[data-ready="true"]')).toBeAttached();
  await frames(page, [{ id: 'phone', name: 'Phone', w: 390, h: 844, html: doc('<p>Phone</p>') }]);
  await page.evaluate(() => window.harness.present('phone'));
  const frame = player(page).locator('iframe[title="Phone"]');
  await expect(frame).toBeVisible();
  const box = await frame.boundingBox();
  expect(box).toMatchObject({ width: 390, height: 844 });
  await player(page).getByRole('combobox', { name: 'Scaling' }).click();
  await player(page).getByRole('option', { name: 'Fill' }).click();
  await expect.poll(async () => (await frame.boundingBox())?.width).toBeCloseTo(1440, 0);
});

test('CANVAS-PROTO-014: A → B → A, then browser Back twice, shows B, then A', async ({ page }) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc(`<p>A</p>${go('b')}`) },
    { id: 'b', html: doc(`<p>B</p>${go('a')}`) },
  ]);
  await page.evaluate(() => window.harness.presentWindow('a'));
  await screen(page, 'A').getByRole('button', { name: 'To b' }).click();
  await screen(page, 'B').getByRole('button', { name: 'To a' }).click();
  await expect(player(page)).toHaveAttribute('data-stack', '3');
  await page.goBack();
  await showing(page, 'B');
  await expect(player(page)).toHaveAttribute('data-stack', '2');
  await page.goBack();
  await showing(page, 'A');
  await expect(player(page)).toHaveAttribute('data-stack', '1');
});

test('CANVAS-PROTO-014: the 51st navigation keeps the stack at 50', async ({ page }) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc(`<p>A</p>${go('b')}`) },
    { id: 'b', html: doc(`<p>B</p>${go('a')}`) },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  for (let i = 0; i < 51; i++) {
    const from = i % 2 === 0 ? 'A' : 'B';
    const to = i % 2 === 0 ? 'b' : 'a';
    await screen(page, from)
      .getByRole('button', { name: `To ${to}` })
      .click();
  }
  await expect(player(page)).toHaveAttribute('data-stack', '50');
  await showing(page, 'B');
});

test('CANVAS-PROTO-004: going back from a screen reached by slide-left slides it out to the right', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(`<p>A</p>${go('b', ' data-uo-transition="slide-left" data-uo-duration="5000"')}`),
    },
    {
      id: 'b',
      html: doc('<p>B</p><button data-uo-on="click" data-uo-action="back">Back</button>'),
    },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  await screen(page, 'A').getByRole('button', { name: 'To b' }).click();
  await screen(page, 'B').getByRole('button', { name: 'Back' }).click({ timeout: 10_000 });
  // While going back, B is on top and moving right.
  const moving = player(page).locator('.proto-screen[data-frame="b"]');
  await expect
    .poll(() =>
      moving.evaluate(
        (el) =>
          (el.getAnimations()[0]?.effect as KeyframeEffect | null | undefined)
            ?.getKeyframes()
            .at(-1)?.['transform'],
      ),
    )
    .toBe('translate(100%, 0%)');
});

test('CANVAS-PROTO-015: an anchored menu with offset 0,40 opens 40 px below its trigger', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(
        '<button style="position:absolute;left:30px;top:20px;height:40px" data-uo-on="click" data-uo-action="overlay:menu" data-uo-overlay-position="anchor" data-uo-overlay-offset="0,40">Menu</button>',
      ),
    },
    { id: 'menu', name: 'Menu', w: 120, h: 80, html: doc('<p>Items</p>') },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  const trigger = screen(page, 'A').getByRole('button', { name: 'Menu' });
  await trigger.click();
  const menu = player(page).locator('iframe[title="Menu"]');
  await expect(menu).toBeVisible();
  const at = await trigger.boundingBox();
  const box = await menu.boundingBox();
  expect(box?.x).toBeCloseTo(at?.x ?? 0, 0);
  expect(box?.y).toBeCloseTo((at?.y ?? 0) + 40, 0);
});

test('CANVAS-PROTO-015: a click on a clear layer with closeOutside false neither closes nor clicks', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(
        `<button data-uo-on="click" data-uo-action="overlay:sheet" data-uo-overlay-position="top-left" data-uo-overlay-close-outside="false">Open</button><div style="position:absolute;inset:100px 0 0 0" data-uo-on="click" data-uo-action="navigate:b">Under</div>`,
      ),
    },
    { id: 'b', html: doc('<p>B</p>') },
    { id: 'sheet', name: 'Sheet', w: 100, h: 50, html: doc('<p>Sheet</p>') },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  await screen(page, 'A').getByRole('button', { name: 'Open' }).click();
  await expect(player(page)).toHaveAttribute('data-overlays', '1');
  const box = await player(page).locator('iframe[title="A"]').boundingBox();
  await page.mouse.click((box?.x ?? 0) + 200, (box?.y ?? 0) + 200);
  await expect(player(page)).toHaveAttribute('data-overlays', '1');
  await expect(player(page)).toHaveAttribute('data-stack', '1');
  await showing(page, 'A');
});

test('CANVAS-PROTO-016: a menu closed before its delay comes due does not fire', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(
        '<div id="menu"><span data-uo-on="delay:2000" data-uo-action="navigate:b"></span></div><span data-uo-on="delay:2400" data-uo-action="navigate:c"></span><script>setTimeout(() => { document.getElementById("menu").style.display = "none"; }, 300);</script>',
      ),
    },
    { id: 'b', html: doc('<p>B</p>') },
    { id: 'c', html: doc('<p>C</p>') },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  await showing(page, 'C');
  await expect(player(page)).toHaveAttribute('data-stack', '2');
});

test('CANVAS-PROTO-016: a press overlay closes on pointer up', async ({ page }) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc('<button data-uo-on="press" data-uo-action="overlay:tip">Hold</button>') },
    { id: 'tip', name: 'Tip', w: 100, h: 40, html: doc('<p>Tip</p>') },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  const hold = screen(page, 'A').getByRole('button', { name: 'Hold' });
  await hold.hover();
  await page.mouse.down();
  await expect(player(page)).toHaveAttribute('data-overlays', '1');
  await page.mouse.up();
  await expect(player(page)).toHaveAttribute('data-overlays', '0');
});

test('CANVAS-PROTO-017: a dropdown that takes Escape keeps the player and its overlays', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc('<button data-uo-on="click" data-uo-action="overlay:drop">Open</button>'),
    },
    {
      id: 'drop',
      name: 'Drop',
      w: 200,
      h: 100,
      html: doc(
        '<button id="d">Dropdown</button><ul id="list"><li>One</li></ul><script>document.addEventListener("keydown", (e) => { const list = document.getElementById("list"); if (e.key === "Escape" && list.style.display !== "none") { list.style.display = "none"; e.preventDefault(); } });</script>',
      ),
    },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  await screen(page, 'A').getByRole('button', { name: 'Open' }).click();
  await screen(page, 'Drop').getByRole('button', { name: 'Dropdown' }).focus();
  await page.keyboard.press('Escape');
  await expect(screen(page, 'Drop').getByText('One')).toBeHidden();
  await expect(player(page)).toHaveAttribute('data-overlays', '1');
  // The list is closed now: Escape closes the overlay, then the player.
  await page.keyboard.press('Escape');
  await expect(player(page)).toHaveAttribute('data-overlays', '0');
  await page.keyboard.press('Escape');
  await expect(player(page)).toBeHidden();
});

test('CANVAS-PROTO-018: on the third of five frames the pager reads 3 / 5 and › shows the fourth', async ({
  page,
}) => {
  await openHarness(page);
  await frames(
    page,
    ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, html: doc(`<p>${id}</p>`) })),
  );
  await page.evaluate(() => window.harness.present('c'));
  await expect(player(page).getByLabel('Frame of page')).toHaveText('3 / 5');
  await player(page).getByRole('button', { name: 'Next Frame' }).click();
  await showing(page, 'D');
  await expect(player(page).getByLabel('Frame of page')).toHaveText('4 / 5');
  await player(page).getByRole('combobox', { name: 'Go to Frame' }).click();
  await player(page).getByRole('option', { name: 'A', exact: true }).click();
  await showing(page, 'A');
});

test("CANVAS-PROTO-018: Go to Frame and Scaling are menus in the player's look, by pointer or keys", async ({
  page,
}) => {
  await openHarness(page);
  await frames(
    page,
    ['a', 'b', 'c'].map((id) => ({ id, html: doc(`<p>${id}</p>`) })),
  );
  await page.evaluate(() => window.harness.present('a'));
  await showing(page, 'A');
  const goTo = player(page).getByRole('combobox', { name: 'Go to Frame' });
  await expect(goTo).toHaveText('A');
  await goTo.click();
  const list = player(page).getByRole('listbox', { name: 'Go to Frame' });
  await expect(list).toHaveCSS('background-color', 'rgb(44, 44, 44)');
  await expect(list.getByRole('group', { name: 'Page 1' }).getByRole('option')).toHaveText([
    'A',
    'B',
    'C',
  ]);
  await expect(list.getByRole('option', { name: 'A', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // Escape closes the menu, not the player.
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(player(page)).toBeVisible();
  await expect(goTo).toBeFocused();
  // By keys: down twice, Enter.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await showing(page, 'C');
  await expect(goTo).toHaveText('C');

  const scaling = player(page).getByRole('combobox', { name: 'Scaling' });
  await scaling.click();
  await player(page).getByRole('option', { name: 'Fill' }).click();
  await expect(scaling).toHaveText('Fill');
  await expect(player(page).getByRole('listbox')).toHaveCount(0);
});

test('CANVAS-PROTO-018: the player toolbar glyphs keep their 16 px size', async ({ page }) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc('<p>a</p>') },
    { id: 'b', html: doc('<p>b</p>') },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  const next = player(page).getByRole('button', { name: 'Next Frame' });
  await expect(next).toBeVisible();
  const sizes = await player(page)
    .locator('.proto-button .proto-glyph')
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
  expect(sizes.length).toBeGreaterThan(2);
  expect(new Set(sizes)).toEqual(new Set([16]));
  if (process.env['SHOTS']) await player(page).screenshot({ path: process.env['SHOTS'] });
});

test('CANVAS-PROTO-019: Present with nothing selected starts on the page flow start', async ({
  page,
}) => {
  await openHarness(page);
  const pageId = await frames(page, [
    { id: 'a', html: doc('<p>A</p>') },
    { id: 'b', html: doc('<p>B</p>') },
  ]);
  await page.evaluate(
    (id) => window.harness.apply([{ type: 'setFlowStart', page: id, frame: 'b' }]),
    pageId,
  );
  await page.evaluate(() => window.harness.run('view.present'));
  await showing(page, 'B');
});

test('CANVAS-STAGE-030: with frame B selected Present starts on B; Escape returns with B selected', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc('<p>A</p>') },
    { id: 'b', html: doc('<p>B</p>') },
  ]);
  await page.evaluate(() => {
    window.harness.session.select(['b']);
    window.harness.run('view.present');
  });
  await showing(page, 'B');
  await expect(screen(page, 'B').getByText('B')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(player(page)).toBeHidden();
  expect(await page.evaluate(() => window.harness.session.view.selection)).toEqual(['b']);
});

test('CANVAS-PROTO-019: editing a frame while the present window shows it updates the screen', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [{ id: 'a', html: doc('<p>Before</p>') }]);
  await page.evaluate(() => window.harness.presentWindow('a'));
  await expect(screen(page, 'A').getByText('Before')).toBeVisible();
  await page.evaluate(() => {
    const element = window.harness.canvas.select('a', 'p').elements[0] ?? '';
    window.harness.edit([{ type: 'replaceChildren', frame: 'a', element, html: 'After' }]);
  });
  await expect(screen(page, 'A').getByText('After')).toBeVisible();
});

test('CANVAS-PROTO-013: edits re-render the shown screen without encoding its pictures again, and the last edit wins', async ({
  page,
}) => {
  await openHarness(page);
  await page.evaluate(async () => window.harness.addPng('a1', await window.harness.makePng(4, 4)));
  await frames(page, [
    { id: 'a', html: doc(`<img src="asset:a1" alt=""><p>Edit 0</p>${go('B')}`) },
    { id: 'b', html: doc('<p>B</p>') },
  ]);
  await page.evaluate(() => window.harness.presentWindow('a'));
  await expect(screen(page, 'A').getByText('Edit 0')).toBeVisible();
  await page.evaluate(() => {
    const canvas = window.harness.canvas as unknown as {
      assetBytes: (id: string) => Uint8Array;
      reads?: number;
    };
    const read = canvas.assetBytes.bind(canvas);
    canvas.reads = 0;
    canvas.assetBytes = (id: string) => {
      canvas.reads = (canvas.reads ?? 0) + 1;
      return read(id);
    };
    const element = window.harness.canvas.select('a', 'p').elements[0] ?? '';
    for (let i = 1; i <= 5; i++)
      window.harness.edit([{ type: 'replaceChildren', frame: 'a', element, html: `Edit ${i}` }]);
  });
  await expect(screen(page, 'A').getByText('Edit 5')).toBeVisible();
  expect(
    await page.evaluate(() => (window.harness.canvas as unknown as { reads?: number }).reads ?? 0),
  ).toBe(0);
});

/** Shows the Prototype pane with an element of a frame picked. */
async function paneFor(page: Page, frame: string, selector: string) {
  await page.evaluate(
    ([f, s]) => {
      const element = window.harness.canvas.select(f, s).elements[0] ?? '';
      window.harness.session.pick({ frame: f, elements: [element] });
      window.harness.show('prototype');
      return element;
    },
    [frame, selector] as const,
  );
  return page.getByRole('group', { name: 'Interaction 1' });
}

const interactionsOf = (page: Page, frame: string, selector: string) =>
  page.evaluate(
    ([f, s]) =>
      window.harness.canvas.interactions(f, window.harness.canvas.select(f, s).elements[0] ?? ''),
    [frame, selector] as const,
  );

test('CANVAS-PROTO-020: changing a centred modal to bottom-center turns its backdrop off', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc('<button data-uo-on="click" data-uo-action="overlay:modal">Open</button>'),
    },
    { id: 'modal', html: doc('<p>Modal</p>') },
  ]);
  const group = await paneFor(page, 'a', 'button');
  await group.getByRole('combobox', { name: 'Position' }).selectOption('Bottom Center');
  await expect
    .poll(async () => (await interactionsOf(page, 'a', 'button'))[0]?.overlay)
    .toMatchObject({ position: 'bottom-center', backdrop: false });
  // A backdrop set by hand stays.
  await group.getByRole('checkbox', { name: 'Darken background' }).check();
  await group.getByRole('combobox', { name: 'Position' }).selectOption('Center');
  await expect
    .poll(async () => (await interactionsOf(page, 'a', 'button'))[0]?.overlay)
    .toMatchObject({ position: 'center', backdrop: true });
  // Each change is one undo step.
  await page.evaluate(() => window.harness.session.undo());
  await expect
    .poll(async () => (await interactionsOf(page, 'a', 'button'))[0]?.overlay)
    .toMatchObject({ position: 'bottom-center', backdrop: true });
});

test('CANVAS-PROTO-020: picking anchor on a 40 px tall button writes offset 0,40', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(
        '<button style="height:40px" data-uo-on="click" data-uo-action="overlay:menu">Open</button>',
      ),
    },
    { id: 'menu', html: doc('<p>Menu</p>') },
  ]);
  const group = await paneFor(page, 'a', 'button');
  await group.getByRole('combobox', { name: 'Position' }).selectOption('Anchored to Trigger');
  await expect
    .poll(async () => (await interactionsOf(page, 'a', 'button'))[0]?.overlay?.offset)
    .toEqual({ x: 0, y: 40 });
  await expect(group.getByRole('textbox', { name: 'Offset Y' })).toHaveValue('40');
  expect(await page.evaluate(() => window.harness.canvas.frameHtml('a'))).toContain(
    'data-uo-overlay-offset="0,40"',
  );
});

test('CANVAS-PROTO-020: interactions are added, changed and removed; locked elements are read-only', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc('<button>Go</button>') },
    { id: 'b', name: 'Second', html: doc('<p>B</p>') },
  ]);
  await paneFor(page, 'a', 'button');
  await page.getByRole('button', { name: 'Add Interaction' }).click();
  const group = page.getByRole('group', { name: 'Interaction 1' });
  await expect(group.getByRole('combobox', { name: 'Frame' })).toHaveValue('b');
  await group.getByRole('combobox', { name: 'Trigger' }).selectOption('After Delay');
  await group.getByRole('textbox', { name: 'After (ms)' }).fill('900');
  await group.getByRole('textbox', { name: 'After (ms)' }).press('Enter');
  await expect
    .poll(async () => (await interactionsOf(page, 'a', 'button'))[0])
    .toMatchObject({ trigger: 'delay', delay: 900, action: 'navigate', target: 'b' });
  await page.evaluate(() => window.harness.apply([{ type: 'deleteFrame', frame: 'b' }]));
  await page.evaluate(() => window.harness.show('prototype'));
  await expect(group.getByRole('combobox', { name: 'Frame' })).toContainText('Missing frame b');
  await group.getByRole('button', { name: 'Remove Interaction' }).click();
  await expect.poll(() => interactionsOf(page, 'a', 'button')).toEqual([]);
  await page.evaluate(() => {
    window.harness.apply([{ type: 'updateFrame', frame: 'a', locked: true }]);
    window.harness.show('prototype');
  });
  await expect(page.getByRole('button', { name: 'Add Interaction' })).toBeDisabled();
});

test('CANVAS-PROTO-020: Start flow here sets the page flow start', async ({ page }) => {
  await openHarness(page);
  const pageId = await frames(page, [
    { id: 'a', html: doc('<p>A</p>') },
    { id: 'b', html: doc('<p>B</p>') },
  ]);
  await page.evaluate(() => {
    window.harness.session.select(['b']);
    window.harness.show('prototype');
  });
  await page.getByRole('button', { name: 'Start flow here' }).click();
  await expect(page.getByText('Starts here')).toBeVisible();
  expect(await page.evaluate((id) => window.harness.canvas.flowStart(id), pageId)).toMatchObject({
    frame: 'b',
    explicit: true,
  });
});

/** Prototype mode over the stage, at the camera's start (80, 80) and zoom 1. */
async function prototypeMode(page: Page) {
  await page.evaluate(() => {
    window.harness.session.setMode('prototype');
    window.harness.show('stage-overlay');
  });
  return page.getByRole('group', { name: 'Prototype connections' });
}

test('CANVAS-PROTO-021: adjacent Cancel and OK that both close an overlay share one badge', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'modal',
      html: doc(
        '<div style="position:absolute;left:20px;top:200px;display:flex;gap:8px"><button data-uo-on="click" data-uo-action="close-overlay">Cancel</button><button data-uo-on="click" data-uo-action="close-overlay">OK</button></div><a style="position:absolute;left:20px;top:20px" data-uo-on="click" data-uo-action="navigate:next">Next</a><a style="position:absolute;left:20px;top:80px" data-uo-on="click" data-uo-action="back">Back</a>',
      ),
    },
    { id: 'next', html: doc('<p>Next</p>') },
  ]);
  const layer = await prototypeMode(page);
  await expect(layer.locator('.proto-hotspot')).toHaveCount(4);
  await expect(layer.getByRole('img', { name: 'Close Overlay' })).toHaveCount(1);
  await expect(layer.locator('.proto-badge-curve')).toHaveCount(3);
  await expect(layer.getByRole('img', { name: 'Back' })).toHaveCount(1);
  await expect(layer.locator('.proto-connector')).toHaveCount(1);
  await expect(layer.getByRole('img', { name: 'Start' })).toHaveCount(1);
});

test('CANVAS-PROTO-021: a collapsed menu draws no hotspots for its items', async ({ page }) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(
        '<button data-uo-on="click" data-uo-action="back">Menu</button><ul style="display:none"><li data-uo-on="click" data-uo-action="navigate:b">One</li><li data-uo-on="click" data-uo-action="navigate:b">Two</li></ul>',
      ),
    },
    { id: 'b', html: doc('<p>B</p>') },
  ]);
  const layer = await prototypeMode(page);
  await expect(layer.locator('.proto-hotspot')).toHaveCount(1);
  await expect(layer.locator('.proto-connector')).toHaveCount(0);
});

test('CANVAS-PROTO-022: dragging the anchor box 10 px right changes the offset x by 10', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    {
      id: 'a',
      html: doc(
        '<button style="position:absolute;left:40px;top:40px;height:30px" data-uo-on="click" data-uo-action="overlay:menu" data-uo-overlay-position="anchor" data-uo-overlay-offset="0,30">Open</button>',
      ),
    },
    { id: 'menu', name: 'Menu', w: 120, h: 90, html: doc('<p>Menu</p>') },
  ]);
  await page.evaluate(() => {
    const element = window.harness.canvas.select('a', 'button').elements[0] ?? '';
    window.harness.session.pick({ frame: 'a', elements: [element] });
  });
  const layer = await prototypeMode(page);
  const box = layer.getByRole('button', { name: 'Overlay Position' });
  await expect(layer.getByText('Menu · 0, 30')).toBeVisible();
  const at = await box.boundingBox();
  const x = (at?.x ?? 0) + 20;
  const y = (at?.y ?? 0) + 20;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 5, y);
  await page.mouse.move(x + 10, y);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.harness.canvas.interactions(
            'a',
            window.harness.canvas.select('a', 'button').elements[0] ?? '',
          )[0]?.overlay?.offset,
      ),
    )
    .toEqual({ x: 10, y: 30 });
  // One undo step per drag.
  await page.evaluate(() => window.harness.session.undo());
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.harness.canvas.interactions(
            'a',
            window.harness.canvas.select('a', 'button').elements[0] ?? '',
          )[0]?.overlay?.offset,
      ),
    )
    .toEqual({ x: 0, y: 30 });
});

test('CANVAS-PROTO-022: dropping the handle on a frame replaces the click navigation with one to it', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc('<button data-uo-on="click" data-uo-action="navigate:b">Go</button>') },
    { id: 'b', html: doc('<p>B</p>') },
    { id: 'c', html: doc('<p>C</p>') },
  ]);
  await page.evaluate(() => {
    const element = window.harness.canvas.select('a', 'button').elements[0] ?? '';
    window.harness.session.pick({ frame: 'a', elements: [element] });
  });
  const layer = await prototypeMode(page);
  const handle = layer.getByRole('button', { name: 'Connect' });
  const from = await handle.boundingBox();
  const stage = await page.locator('.harness-part').boundingBox();
  // Frame c is at design (1000, 0): the stage draws it at (1080, 80).
  await page.mouse.move((from?.x ?? 0) + 5, (from?.y ?? 0) + 5);
  await page.mouse.down();
  await page.mouse.move((stage?.x ?? 0) + 1100, (stage?.y ?? 0) + 150);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.harness.canvas.interactions(
          'a',
          window.harness.canvas.select('a', 'button').elements[0] ?? '',
        ),
      ),
    )
    .toMatchObject([{ trigger: 'click', action: 'navigate', target: 'c' }]);
});

test('CANVAS-COMMENT-011: a comment posted on a button in the player is anchored to that button', async ({
  page,
}) => {
  await openHarness(page);
  await frames(page, [
    { id: 'a', html: doc(`${go('b')}<p style="margin:40px">Text</p>`) },
    { id: 'b', html: doc('<p>B</p>') },
  ]);
  await page.evaluate(() => window.harness.present('a'));
  await player(page).getByRole('button', { name: 'Comment' }).click();
  await expect(player(page).getByRole('button', { name: 'Comment' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Interactions do not fire while commenting: the click opens a composer.
  await screen(page, 'A').getByRole('button', { name: 'To b' }).click();
  const composer = player(page).getByRole('textbox', { name: 'Comment', exact: true });
  await expect(composer).toHaveAttribute('placeholder', 'Comment on this element…');
  await composer.fill('Bigger, please');
  await composer.press('Enter');
  await showing(page, 'A');
  const button = await page.evaluate(() => window.harness.canvas.select('a', 'button').elements[0]);
  await expect
    .poll(() => page.evaluate(() => window.harness.canvas.comments().map((t) => t.anchor)))
    .toEqual([expect.objectContaining({ kind: 'element', frame: 'a', element: button })]);
  await expect(
    player(page).getByRole('button', { name: /^Thread: .*Bigger, please/ }),
  ).toBeVisible();
  // Escape closes the thread first, the player after.
  await player(page)
    .getByRole('region', { name: 'Thread' })
    .getByRole('textbox', { name: 'Reply' })
    .press('Escape');
  await expect(player(page).getByRole('region', { name: 'Thread' })).toBeHidden();
  await expect(player(page)).toBeVisible();
});

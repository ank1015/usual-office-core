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
  await player(page).getByRole('combobox', { name: 'Scaling' }).selectOption('Fill');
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
  await player(page).getByRole('combobox', { name: 'Go to Frame' }).selectOption('A');
  await showing(page, 'A');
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

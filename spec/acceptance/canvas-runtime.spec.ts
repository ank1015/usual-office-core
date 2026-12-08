// The frame runtime and its protocol (spec/canvas/editing.md CANVAS-EDIT-001…007), on the
// runtime's own page: frames of a real canvas session, through the real frame host.
import { expect, test } from '@playwright/test';
import { add, events, idOf, open, request } from './canvas-harness.ts';

test.describe('CANVAS-EDIT-001 the frame runtime', () => {
  test('CANVAS-EDIT-001 a design that replaces MessagePort.postMessage cannot commit', async ({
    page,
  }) => {
    await open(page);
    const html =
      '<p id="t">Hello</p><script>' +
      'MessagePort.prototype.postMessage = function () { window.forged = true; };' +
      "parent.postMessage({ type: 'uo:ready' }, '*');" +
      "parent.postMessage({ type: 'uo:commit', basis: 99, join: null, discrete: true, ops: [{ type: 'setText', frame: 'f1', element: 'e5', index: 0, text: 'Hacked' }] }, '*');" +
      '</script>';
    const frame = await add(page, 'f1', html);
    const before = await page.evaluate(() => window.uoHarness.frameHtml('f1'));
    // The runtime still answers over its own port.
    const id = await idOf(frame, '#t');
    const info = await request<{ id: string }[]>(page, 'f1', 'uo:inspect', { elements: [id] });
    expect(info[0]?.id).toBe(id);
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).toBe(before);
    expect(await events(page, 'uo:commit')).toEqual([]);
  });

  test('CANVAS-EDIT-001 outline view outlines every element and stores nothing', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<div><p>One</p><span>Two</span></div>');
    await page.evaluate(() => window.uoHarness.send('f1', { type: 'uo:view', outline: true }));
    await expect
      .poll(() =>
        frame.evaluate(() =>
          [...document.body.querySelectorAll('*')].map((el) => getComputedStyle(el).outlineStyle),
        ),
      )
      .toEqual(['solid', 'solid', 'solid']);
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).not.toContain('outline');
    await page.evaluate(() => window.uoHarness.send('f1', { type: 'uo:view', outline: false }));
    await expect
      .poll(() =>
        frame.evaluate(() => getComputedStyle(document.querySelector('p') as Element).outlineStyle),
      )
      .toBe('none');
  });

  test('CANVAS-EDIT-001 a standalone path with a 40 px stroke is drawn without clipping', async ({
    page,
  }) => {
    await open(page);
    const html =
      '<body style="margin:0"><svg data-uo-drawing="path" viewBox="0 0 100 100" preserveAspectRatio="none" ' +
      'style="position:absolute;left:0;top:0;width:100px;height:100px">' +
      '<path d="M0 0 L100 0" stroke="#000" stroke-width="40" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg></body>';
    await add(page, 's1', html, { x: 200, y: 200, width: 100, height: 100, standalone: true });
    await expect.poll(async () => (await events(page, 'uo:bleed')).at(-1)?.['px']).toBe(32);
    const box = await page.locator('iframe[name="s1"]').boundingBox();
    expect(box).toEqual({ x: 168, y: 168, width: 164, height: 164 });
    // The stroke reaches 20 px above and left of the frame's box: inside the grown iframe, drawn.
    const frame = await (await page.locator('iframe[name="s1"]').elementHandle())?.contentFrame();
    const painted = await frame?.evaluate(() =>
      [
        [32, 32],
        [32 - 15, 32],
        [32 + 50, 32 - 15],
      ].map(([x = 0, y = 0]) => document.elementFromPoint(x, y)?.localName),
    );
    expect(painted).toEqual(['path', 'path', 'path']);
  });
});

test.describe('CANVAS-EDIT-003 the protocol', () => {
  test('CANVAS-EDIT-003 every request is answered within 2,000 ms from an idle frame', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<div id="d" style="width:50px;height:50px"><p>Text</p></div><img id="i" alt="">',
    );
    const id = await idOf(frame, '#d');
    const img = await idOf(frame, '#i');
    const requests: [string, Record<string, unknown>][] = [
      ['uo:render', { html: '<p>x</p>', unmarked: [], basis: 0 }],
      ['uo:hit', { x: 5, y: 5, mode: 'click', picked: [] }],
      ['uo:inspect', { elements: [id] }],
      ['uo:computed', { elements: [id], properties: ['color'], fromTextRun: false }],
      ['uo:locate', { elements: [id] }],
      ['uo:inspect-frame', {}],
      ['uo:style', { gesture: 1, phase: 'read', targets: [{ element: id }] }],
      [
        'uo:geometry',
        { gesture: 1, phase: 'commit', edit: { kind: 'nudge', dx: 0, dy: 0 }, elements: [id] },
      ],
      ['uo:move-target', { elements: [id], x: 5, y: 5 }],
      ['uo:edit', { element: id, selectAll: true }],
      ['uo:edit-end', {}],
      ['uo:format', { command: 'bold', elements: [id] }],
      ['uo:image', { element: img }],
      ['uo:crop', { element: img, phase: 'cancel' }],
      ['uo:path', { element: id }],
      ['uo:settle', {}],
      ['uo:snapshot', {}],
    ];
    for (const [type, fields] of requests) {
      const answered = await page.evaluate(
        async ([f, t, x]) => {
          const bus = (
            window.uoHarness as unknown as {
              host: {
                bus(f: string): { request(t: string, x: unknown, ms: number): Promise<unknown> };
              };
            }
          ).host.bus(f);
          const marker = Symbol('timeout');
          const result = await Promise.race([
            bus.request(t, x, 2000),
            new Promise((resolve) => setTimeout(() => resolve(marker), 1990)),
          ]);
          return result !== marker;
        },
        ['f1', type, fields] as const,
      );
      expect(answered, type).toBe(true);
    }
  });

  test('CANVAS-EDIT-003 a hit on empty body is null', async ({ page }) => {
    await open(page);
    await add(page, 'f1', '<p style="margin:0;width:100px">Text</p>');
    expect(
      await request(page, 'f1', 'uo:hit', { x: 300, y: 200, mode: 'click', picked: [] }),
    ).toBeNull();
    expect(
      await request(page, 'f1', 'uo:hit', { x: 300, y: 200, mode: 'hover', picked: [] }),
    ).toBeNull();
  });
});

test.describe('CANVAS-EDIT-004 commits and updates', () => {
  test('CANVAS-EDIT-004 a change updates the iframe in place: a script-made canvas and the scroll survive', async ({
    page,
  }) => {
    await open(page);
    const html =
      '<body style="margin:0"><h1 id="h">Hello world</h1><div style="height:2000px"></div>' +
      '<script>const c = document.createElement("canvas"); c.id = "made"; document.body.insertBefore(c, document.body.firstChild); window.loads = (window.loads || 0) + 1;</script></body>';
    const frame = await add(page, 'f1', html);
    await frame.evaluate(() => {
      (document.getElementById('made') as HTMLCanvasElement & { mark?: number }).mark = 7;
      window.scrollTo(0, 300);
    });
    const h = await idOf(frame, '#h');
    const applied = await page.evaluate(
      (element) =>
        window.uoHarness.apply([
          { type: 'setText', frame: 'f1', element, index: 0, text: 'Hello there' },
        ]),
      h,
    );
    expect(applied).toBe(true);
    await expect(frame.locator('#h')).toHaveText('Hello there');
    expect(
      await frame.evaluate(() => ({
        mark: (document.getElementById('made') as HTMLCanvasElement & { mark?: number }).mark,
        first: document.body.firstElementChild?.id,
        scroll: window.scrollY,
        loads: (window as unknown as { loads: number }).loads,
      })),
    ).toEqual({ mark: 7, first: 'made', scroll: 300, loads: 1 });
    // The stored document has no trace of the script's canvas.
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).not.toContain('<canvas');
  });

  test('CANVAS-EDIT-004 what a design script set while the page loaded survives a change', async ({
    page,
  }) => {
    await open(page);
    const html =
      '<body style="margin:0"><main id="m" class="hero"><h1 id="h">Hello</h1>' +
      '<canvas id="c"></canvas><img id="i" data-src="pic.png"></main>' +
      '<script>const m = document.getElementById("m"); m.classList.add("is-ready"); m.dataset.ready = "1";' +
      'document.getElementById("c").width = 40; const i = document.getElementById("i"); i.src = i.dataset.src;</script></body>';
    const frame = await add(page, 'f1', html);
    const h = await idOf(frame, '#h');
    const applied = await page.evaluate(
      (element) =>
        window.uoHarness.apply([{ type: 'setText', frame: 'f1', element, index: 0, text: 'Hi' }]),
      h,
    );
    expect(applied).toBe(true);
    await expect(frame.locator('#h')).toHaveText('Hi');
    expect(
      await frame.evaluate(() => ({
        class: document.getElementById('m')?.className,
        ready: document.getElementById('m')?.getAttribute('data-ready'),
        width: document.getElementById('c')?.getAttribute('width'),
        src: !!document.getElementById('i')?.getAttribute('src'),
      })),
    ).toEqual({ class: 'hero is-ready', ready: '1', width: '40', src: true });
  });

  test("CANVAS-EDIT-004 a render older than the runtime's latest commit is ignored", async ({
    page,
  }) => {
    await open(page);
    await add(page, 'f1', '<p>a</p>');
    const result = await request(page, 'f1', 'uo:render', {
      html: '<p>b</p>',
      unmarked: [],
      basis: -1,
    });
    expect(result).toEqual({ applied: false });
  });

  test('CANVAS-EDIT-004 a changed script runs again, an unchanged one does not', async ({
    page,
  }) => {
    await open(page);
    const html = '<p id="p">x</p><script id="s">window.runs = (window.runs || 0) + 1;</script>';
    const frame = await add(page, 'f1', html);
    const p = await idOf(frame, '#p');
    const s = await idOf(frame, '#s');
    await page.evaluate(
      (element) =>
        window.uoHarness.apply([{ type: 'setText', frame: 'f1', element, index: 0, text: 'y' }]),
      p,
    );
    await expect(frame.locator('#p')).toHaveText('y');
    expect(await frame.evaluate(() => (window as unknown as { runs: number }).runs)).toBe(1);
    await page.evaluate(
      (element) =>
        window.uoHarness.apply([
          {
            type: 'replaceChildren',
            frame: 'f1',
            element,
            html: 'window.runs = (window.runs || 0) + 10;',
          },
        ]),
      s,
    );
    await expect
      .poll(() => frame.evaluate(() => (window as unknown as { runs: number }).runs))
      .toBe(11);
  });
});

test.describe('CANVAS-EDIT-005 inspection', () => {
  test('CANVAS-EDIT-005 inline var() survives in the shorthand', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', '<div id="d" style="--p: 6px; padding: var(--p)">x</div>');
    const id = await idOf(frame, '#d');
    const [info] = await request<
      { inline: Record<string, { value: string }>; padding: number[] }[]
    >(page, 'f1', 'uo:inspect', {
      elements: [id],
    });
    expect(info?.inline['padding']?.value).toBe('var(--p)');
    expect(info?.padding).toEqual([6, 6, 6, 6]);
  });

  test('CANVAS-EDIT-005 a vector whose shapes paint differently reads mixed', async ({ page }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<svg id="v" width="40" height="20"><rect width="10" height="10" fill="#ff0000" stroke="#000"/>' +
        '<rect x="20" width="10" height="10" fill="#0000ff" stroke="#000"/></svg>' +
        '<svg id="w" width="40" height="20"><rect width="10" height="10" fill="#ff0000"/>' +
        '<rect x="20" width="10" height="10" fill="#ff0000"/></svg>',
    );
    const infos = await request<{ vectorPaint: { fill: string; stroke: string } | null }[]>(
      page,
      'f1',
      'uo:inspect',
      { elements: [await idOf(frame, '#v'), await idOf(frame, '#w')] },
    );
    expect(infos[0]?.vectorPaint?.fill).toBe('mixed');
    expect(infos[0]?.vectorPaint?.stroke).toBe('rgb(0, 0, 0)');
    expect(infos[1]?.vectorPaint?.fill).toBe('rgb(255, 0, 0)');
  });

  test('CANVAS-EDIT-005 an element inside a perspective parent has no geometry', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<div style="perspective: 500px"><div id="in">x</div></div><div id="out">y</div>',
    );
    const [inside, outside] = await request<{ geometry: { enabled: boolean } }[]>(
      page,
      'f1',
      'uo:inspect',
      {
        elements: [await idOf(frame, '#in'), await idOf(frame, '#out')],
      },
    );
    expect(inside?.geometry.enabled).toBe(false);
    expect(outside?.geometry.enabled).toBe(true);
  });

  test('CANVAS-EDIT-005 implied elements carry their ids once the port arrives', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>x</p>');
    expect(
      await frame.evaluate(() =>
        [document.documentElement, document.head, document.body].map((e) =>
          e.getAttribute('data-uo-id'),
        ),
      ),
    ).toEqual(['e1', 'e2', 'e3']);
  });
});

test.describe('CANVAS-EDIT-006 hit testing', () => {
  const layered =
    '<body style="margin:0"><div id="under" style="position:absolute;left:0;top:0;width:200px;height:200px;background:#ddd"></div>' +
    '<div id="lock" data-uo-locked="true" style="position:absolute;left:0;top:0;width:100px;height:100px;background:#f00"></div></body>';

  test('CANVAS-EDIT-006 a click on a locked element picks the one beneath', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', layered);
    const hit = await request<{ id: string }>(page, 'f1', 'uo:hit', {
      x: 50,
      y: 50,
      mode: 'click',
      picked: [],
    });
    expect(hit.id).toBe(await idOf(frame, '#under'));
    // The context menu reaches the lock, so it can be unlocked.
    const context = await request<{ id: string; locked: boolean }>(page, 'f1', 'uo:hit', {
      x: 50,
      y: 50,
      mode: 'context',
      picked: [],
    });
    expect(context).toMatchObject({ id: await idOf(frame, '#lock'), locked: true });
  });

  test('CANVAS-EDIT-006 a click in a group picks the group; after entering it, the child', async ({
    page,
  }) => {
    await open(page);
    const html =
      '<body style="margin:0"><div id="g" data-uo-drawing="group" style="position:absolute;left:10px;top:10px;width:200px;height:100px">' +
      '<div id="a" style="position:absolute;left:0;top:0;width:80px;height:80px;background:#ccc"></div>' +
      '<div id="b" style="position:absolute;left:100px;top:0;width:80px;height:80px;background:#999"></div></div></body>';
    const frame = await add(page, 'f1', html);
    const [g, a, b] = [await idOf(frame, '#g'), await idOf(frame, '#a'), await idOf(frame, '#b')];
    const at = (x: number, picked: string[], enter = false) =>
      request<{ id: string }>(page, 'f1', 'uo:hit', {
        x,
        y: 40,
        mode: 'click',
        picked,
        enter,
      }).then((h) => h.id);
    expect(await at(40, [])).toBe(g);
    expect(await at(40, [g], true)).toBe(a);
    // With a child picked, clicks are at its level.
    expect(await at(140, [a])).toBe(b);
    // Hover agrees with the click, and reports links.
    expect(
      (
        await request<{ id: string }>(page, 'f1', 'uo:hit', {
          x: 40,
          y: 40,
          mode: 'hover',
          picked: [],
        })
      ).id,
    ).toBe(g);
  });

  test('CANVAS-EDIT-006 a script-made element resolves to its stored ancestor; move adds snap rects', async ({
    page,
  }) => {
    await open(page);
    const html =
      '<body style="margin:0"><section id="s" style="padding:20px"><div id="box" style="width:100px;height:60px;background:#eee"></div>' +
      '<div style="width:50px;height:50px"></div></section>' +
      '<script>const m = document.createElement("i"); m.textContent = "made"; m.style.cssText = "display:block;width:40px;height:20px"; document.getElementById("box").append(m);</script></body>';
    const frame = await add(page, 'f1', html);
    const hit = await request<{ id: string; snapRects?: unknown[] }>(page, 'f1', 'uo:hit', {
      x: 30,
      y: 30,
      mode: 'move',
      picked: [],
    });
    expect(hit.id).toBe(await idOf(frame, '#box'));
    expect(hit.snapRects).toHaveLength(2);
  });

  test('CANVAS-EDIT-006 Cmd+click on a javascript: link does nothing', async ({ page }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<a id="bad" href="javascript:window.ran=1">bad</a> <a id="good" href="https://example.com/">good</a> <a id="in" href="#end">in</a><div style="height:3000px"></div><p id="end">end</p>',
    );
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await frame.locator('#bad').click({ modifiers: [mod] });
    await frame.locator('#good').click({ modifiers: [mod] });
    await frame.locator('#good').click();
    expect(await frame.evaluate(() => (window as unknown as { ran?: number }).ran)).toBeUndefined();
    expect(frame.url()).toBe('about:srcdoc');
    const follows = await events(page, 'uo:follow');
    expect(follows.map((f) => f['href'])).toEqual([
      'javascript:window.ran=1',
      'https://example.com/',
    ]);
    await frame.locator('#in').click({ modifiers: [mod] });
    await expect.poll(() => frame.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
  });
});

test.describe('CANVAS-EDIT-007 keys and wheels', () => {
  test('CANVAS-EDIT-007 canvas chords are relayed from the frame and kept from the browser', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p id="p" tabindex="0">Text</p>');
    await frame.locator('#p').focus();
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await frame.evaluate(() => {
      addEventListener('keydown', (e) =>
        e.key.length > 1 && e.key !== 'Backspace'
          ? undefined
          : ((window as unknown as { prevented: boolean[] }).prevented ??= []).push(
              e.defaultPrevented,
            ),
      );
    });
    await page.keyboard.press(`${mod}+KeyD`);
    await page.keyboard.press('Space');
    await page.keyboard.press(`${mod}+KeyC`);
    await page.keyboard.press('Backspace');
    // A plain key last: once it is relayed, every key before it has been.
    await page.keyboard.press('KeyV');
    const downs = async () =>
      (await events(page, 'uo:key')).filter((k) => !k['up']).map((k) => k['key']);
    await expect.poll(downs).toContain('v');
    expect(await downs()).toEqual([mod, 'd', ' ', mod, 'v']);
    expect(
      await frame.evaluate(() =>
        (window as unknown as { prevented: boolean[] }).prevented.slice(0, 3),
      ),
    ).toEqual([true, true, false]);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await events(page, 'uo:esc')).length).toBe(1);
  });

  test("CANVAS-EDIT-007 Backspace in a design's input deletes a character and is not relayed", async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<input id="i" value="abc">');
    await frame.locator('#i').click();
    await frame.locator('#i').press('End');
    await frame.locator('#i').press('Backspace');
    await frame.locator('#i').press('v');
    await expect(frame.locator('#i')).toHaveValue('abv');
    // Escape is relayed from the field's document: every key before it has reached the editor.
    await frame.locator('#i').evaluate((el) => (el as HTMLInputElement).blur());
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await events(page, 'uo:esc')).length).toBe(1);
    expect(await events(page, 'uo:key')).toEqual([]);
  });

  test('CANVAS-EDIT-007 a Ctrl wheel is relayed in design pixels', async ({ page }) => {
    await open(page);
    await add(page, 'f1', '<p>Text</p>', { x: 100, y: 50 });
    await page.mouse.move(150, 80);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, 100);
    await page.keyboard.up('Control');
    await expect.poll(async () => (await events(page, 'uo:wheel')).length).toBe(1);
    const [wheel] = await events(page, 'uo:wheel');
    expect(wheel).toMatchObject({ dx: 0, dy: 100, x: 50, y: 30, modifiers: { ctrl: true } });
  });
});

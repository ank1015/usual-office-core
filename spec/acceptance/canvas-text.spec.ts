// Style gestures, geometry and text editing inside a frame (spec/canvas/editing.md
// CANVAS-EDIT-019, -021, -026 to -030), on the runtime's own page.
import { expect, test, type Frame, type Page } from '@playwright/test';
import { add, events, idOf, open, request } from './canvas-harness.ts';

type Op = {
  type: string;
  element?: string;
  html?: string;
  styles?: Record<string, string | null>;
  important?: string[];
};
type Commit = { ops: Op[]; join: string | null };

const commits = (page: Page) => events(page, 'uo:commit') as Promise<unknown> as Promise<Commit[]>;

/** Selects the text `word` inside the first element `selector` finds. */
async function selectWord(frame: Frame, selector: string, word: string) {
  await frame.locator(selector).evaluate((root, w) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node.nodeValue ?? '').indexOf(w);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + w.length);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      return;
    }
  }, word);
}

async function edit(page: Page, frame: Frame, selector: string, selectAll = true) {
  const id = await idOf(frame, selector);
  const reply = await request<{ element: string } | null>(page, 'f1', 'uo:edit', {
    element: id,
    selectAll,
  });
  expect(reply?.element).toBe(id);
  // The editor focuses the iframe; a test focuses the root, which keeps its selection.
  await frame.locator(selector).focus();
  return id;
}

test.describe('CANVAS-EDIT-019 style gestures', () => {
  test('CANVAS-EDIT-019 a value applied during a scrub stores, and the scrub goes on', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p style="opacity: 1">Hi</p>');
    const id = await idOf(frame, 'p');
    const p = frame.locator('p');
    await request(page, 'f1', 'uo:style', {
      gesture: 1,
      phase: 'preview',
      targets: [{ element: id, styles: { opacity: '0.5' } }],
    });
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:style', {
      gesture: 2,
      phase: 'apply',
      targets: [{ element: id, styles: { color: '#0000ff' } }],
    });
    expect(reply.ops).toEqual([
      { type: 'setStyle', frame: 'f1', element: id, styles: { color: '#0000ff' } },
    ]);
    // The scrub's preview is still shown; its cancel keeps the applied colour.
    expect(await p.evaluate((el) => el.style.opacity)).toBe('0.5');
    await request(page, 'f1', 'uo:style', { gesture: 1, phase: 'cancel', targets: [] });
    expect(await p.evaluate((el) => el.style.opacity)).toBe('1');
    expect(await p.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(0, 0, 255)');
  });

  test('CANVAS-EDIT-019 rewriting an !important colour in another form keeps it important', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<p class="x" style="color: #ffffff !important; background-color: red">Hi</p>',
    );
    const id = await idOf(frame, 'p');
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:style', {
      gesture: 1,
      phase: 'apply',
      targets: [{ element: id, styles: { color: '#fff', 'background-color': '#0000ff' } }],
    });
    expect(reply.ops).toEqual([
      {
        type: 'setStyle',
        frame: 'f1',
        element: id,
        styles: { 'background-color': '#0000ff' },
      },
    ]);
    expect(await frame.locator('p').evaluate((el) => el.style.getPropertyPriority('color'))).toBe(
      'important',
    );
  });

  test('CANVAS-EDIT-019 an !important author rule is rescued, and the text shows the new colour', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<style>.x { color: red !important }</style><p class="x">Hi</p>',
    );
    const id = await idOf(frame, 'p');
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:style', {
      gesture: 1,
      phase: 'apply',
      targets: [{ element: id, styles: { color: '#0000ff' } }],
    });
    expect(reply.ops).toEqual([
      {
        type: 'setStyle',
        frame: 'f1',
        element: id,
        styles: { color: '#0000ff' },
        important: ['color'],
      },
    ]);
    expect(await frame.locator('p').evaluate((el) => getComputedStyle(el).color)).toBe(
      'rgb(0, 0, 255)',
    );
  });

  test('CANVAS-EDIT-019 scrubbing opacity and cancelling restores the style bytes', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p style="color:green;  opacity: 1">Hi</p>');
    const id = await idOf(frame, 'p');
    const before = await frame.locator('p').getAttribute('style');
    for (const [phase, value] of [
      ['begin', '1'],
      ['preview', '0.7'],
      ['preview', '0.4'],
    ] as const) {
      await request(page, 'f1', 'uo:style', {
        gesture: 2,
        phase,
        targets: [{ element: id, styles: { opacity: value } }],
      });
    }
    expect(await frame.locator('p').evaluate((el) => getComputedStyle(el).opacity)).toBe('0.4');
    await request(page, 'f1', 'uo:style', { gesture: 2, phase: 'cancel', targets: [] });
    expect(await frame.locator('p').getAttribute('style')).toBe(before);
    expect(await commits(page)).toEqual([]);
  });
});

test.describe('CANVAS-EDIT-021 geometry edits', () => {
  test('CANVAS-EDIT-021 a move under scale(2) writes a translate that moves it 10 px on screen', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<body style="margin:0"><div style="transform: scale(2); transform-origin: 0 0">' +
        '<p style="margin:0;width:20px;height:10px">x</p></div></body>',
    );
    const id = await idOf(frame, 'p');
    const left = () => frame.locator('p').evaluate((el) => el.getBoundingClientRect().left);
    const start = await left();
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:geometry', {
      gesture: 3,
      phase: 'apply',
      edit: { kind: 'nudge', dx: 10, dy: 0 },
      elements: [id],
    });
    expect(reply.ops[0]?.styles).toEqual({ translate: '5px 0px' });
    expect((await left()) - start).toBe(10);
  });

  test('CANVAS-EDIT-021 align left puts an absolute box against its parent', async ({ page }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<div style="position:relative;margin:30px;width:200px;height:100px">' +
        '<p style="position:absolute;left:50px;top:10px;margin:0;width:20px;height:10px">x</p></div>',
    );
    const id = await idOf(frame, 'p');
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:geometry', {
      gesture: 4,
      phase: 'apply',
      edit: { kind: 'align', axis: 'x', edge: 'start' },
      elements: [id],
    });
    expect(reply.ops[0]?.styles).toEqual({ left: '0px' });
  });
});

test.describe('CANVAS-EDIT-026 text editing', () => {
  test('CANVAS-EDIT-026 editing at a word inside a paragraph edits the paragraph, all selected', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>Hello <b>big</b> world</p>');
    const p = await idOf(frame, 'p');
    const box = await frame.locator('b').boundingBox();
    const reply = await request<{ element: string }>(page, 'f1', 'uo:edit', {
      x: (box?.x ?? 0) + 4,
      y: (box?.y ?? 0) + 4,
      selectAll: true,
    });
    expect(reply.element).toBe(p);
    expect(await frame.locator('p').getAttribute('contenteditable')).toBe('true');
    expect(await frame.evaluate(() => getSelection()?.toString())).toBe('Hello big world');
  });

  test('CANVAS-EDIT-026 editing a list item edits its whole list', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', '<ul><li>One</li><li>Two</li></ul>');
    const ul = await idOf(frame, 'ul');
    const box = await frame.locator('li').nth(1).boundingBox();
    const reply = await request<{ element: string }>(page, 'f1', 'uo:edit', {
      x: (box?.x ?? 0) + 4,
      y: (box?.y ?? 0) + 4,
      selectAll: false,
    });
    expect(reply.element).toBe(ul);
  });
});

test.describe('CANVAS-EDIT-027 the text commit', () => {
  test('CANVAS-EDIT-027 typing "abc" gives one replaceChildren after the typing pauses', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>Hi</p>');
    const id = await edit(page, frame, 'p');
    await page.keyboard.type('abc', { delay: 120 });
    await expect.poll(async () => (await commits(page)).length).toBe(1);
    await request(page, 'f1', 'uo:settle');
    const all = await commits(page);
    expect(all).toHaveLength(1);
    expect(all[0]?.ops.find((op) => op.type === 'replaceChildren')).toMatchObject({
      element: id,
      html: 'abc',
    });
    expect(all[0]?.join).toMatch(new RegExp(`^text:f1:${id}:`));
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).toContain(
      '<p data-uo-text="">abc</p>',
    );
  });

  test('CANVAS-EDIT-027 a session typed in two pauses is one undo step', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p class="a">Hello</p>');
    const before = await page.evaluate(() => window.uoHarness.frameHtml('f1'));
    await edit(page, frame, 'p');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('x');
    await expect.poll(async () => (await commits(page)).length).toBe(1);
    await page.keyboard.type('y');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await events(page, 'uo:edit-ended')).length).toBe(1);
    expect((await events(page, 'uo:edit-ended'))[0]?.['reason']).toBe('escape');
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).toContain('Helloxy');
    await page.evaluate(() => (window.uoHarness as unknown as { undo(): void }).undo());
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).toBe(before);
  });

  test('CANVAS-EDIT-027 Escape during an input method composition leaves editing on', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p class="a">Hello</p>');
    await edit(page, frame, 'p');
    await page.keyboard.press('ArrowRight');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', {
      text: 'ka',
      selectionStart: 2,
      selectionEnd: 2,
    });
    await page.keyboard.press('Escape');
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    await page.keyboard.type('x');
    await expect.poll(async () => (await commits(page)).length).toBe(1);
    expect(await events(page, 'uo:edit-ended')).toHaveLength(0);
    expect(await events(page, 'uo:esc')).toHaveLength(0);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await events(page, 'uo:edit-ended')).length).toBe(1);
  });

  test('CANVAS-EDIT-027 a link update to the edited paragraph ends editing, its text winning', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>Hello</p>');
    const id = await edit(page, frame, 'p');
    await page.keyboard.type('Mine');
    await page.evaluate(
      (element) =>
        window.uoHarness.update([
          { type: 'setText', frame: 'f1', element, index: 0, text: 'Linked' },
        ]),
      id,
    );
    await expect
      .poll(async () => (await events(page, 'uo:edit-ended')).map((e) => e['reason']))
      .toContain('changed');
    await expect(frame.locator('p')).toHaveText('Linked');
    await request(page, 'f1', 'uo:settle');
    const stored = await page.evaluate(() => window.uoHarness.frameHtml('f1'));
    expect(stored).toContain('Linked');
    expect(stored).not.toContain('Mine');
  });

  test('CANVAS-EDIT-027 an undo of the edited paragraph holds: editing ends, redo stays', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>Hello</p>');
    await edit(page, frame, 'p');
    await page.keyboard.type('Typed');
    await expect.poll(async () => (await commits(page)).length).toBe(1);
    await page.evaluate(() => window.uoHarness.undo());
    await expect(frame.locator('p')).toHaveText('Hello');
    await expect
      .poll(async () => (await events(page, 'uo:edit-ended')).map((e) => e['reason']))
      .toContain('changed');
    await request(page, 'f1', 'uo:settle');
    expect(await commits(page)).toHaveLength(1);
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).toContain('Hello');
  });

  test('CANVAS-EDIT-027 a span a design script inserted is not in the commit', async ({ page }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<p id="p">Hello</p><script>const s = document.createElement("span"); s.textContent = " made";' +
        ' document.getElementById("p").append(s);</script>',
    );
    await expect(frame.locator('p span')).toHaveText('made');
    await edit(page, frame, 'p');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('Oh ');
    await request(page, 'f1', 'uo:settle');
    const html = (await commits(page))[0]?.ops.find((op) => op.type === 'replaceChildren')?.html;
    expect(html).toBe('Oh Hello');
  });
  test('CANVAS-EDIT-027 a span a design script inserts while the text is edited is not in the commit', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<p id="p">Hello</p><script>addEventListener("focusin", () => setTimeout(() => {' +
        ' const s = document.createElement("span"); s.className = "late"; s.innerHTML = "<i>late</i>";' +
        ' document.getElementById("p").append(s); }, 50));</script>',
    );
    await edit(page, frame, 'p');
    await expect(frame.locator('p span.late')).toHaveCount(1);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('Oh ');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Two');
    await request(page, 'f1', 'uo:settle');
    const all = await commits(page);
    const html = all.at(-1)?.ops.find((op) => op.html !== undefined)?.html ?? '';
    // The line the Enter made is the browser's editing, kept; the script's span is not.
    expect(html).toMatch(/Oh(&nbsp;| )<div>TwoHello<\/div>/);
    expect(html).not.toContain('late');
  });
});

test.describe('CANVAS-EDIT-028 formatting text', () => {
  test('CANVAS-EDIT-028 Cmd+B on a selected word commits it in <b>', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>Hello big world</p>');
    await edit(page, frame, 'p', false);
    await selectWord(frame, 'p', 'big');
    await page.keyboard.press('ControlOrMeta+b');
    await expect.poll(async () => (await commits(page)).length).toBe(1);
    const html = (await commits(page))[0]?.ops.find((op) => op.type === 'replaceChildren')?.html;
    expect(html).toBe('Hello <b>big</b> world');
  });

  test('CANVAS-EDIT-028 bold on two paragraphs, one already bold, makes both bold in one step', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>One</p><p><b>Two</b></p>');
    const before = await page.evaluate(() => window.uoHarness.frameHtml('f1'));
    const ids = [await idOf(frame, 'p:nth-of-type(1)'), await idOf(frame, 'p:nth-of-type(2)')];
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:format', {
      command: 'bold',
      elements: ids,
    });
    expect(await page.evaluate((ops) => window.uoHarness.apply(ops as never[]), reply.ops)).toBe(
      true,
    );
    const after = await page.evaluate(() => window.uoHarness.frameHtml('f1'));
    expect(after).toContain('<p data-uo-text=""><b>One</b></p>');
    expect(after).toContain('<b>Two</b>');
    await page.evaluate(() => (window.uoHarness as unknown as { undo(): void }).undo());
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).toBe(before);
  });

  test('CANVAS-EDIT-028 "- " at the start of a line makes a bulleted list', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', '<div>Hi</div>');
    await edit(page, frame, 'div');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('- ');
    await expect(frame.locator('div ul li')).toHaveText('Hi');
  });
});

test.describe('CANVAS-EDIT-029 run styles', () => {
  test('CANVAS-EDIT-029 a font size on a selected word commits a span', async ({ page }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>Hello big world</p>');
    const id = await edit(page, frame, 'p', false);
    await selectWord(frame, 'p', 'big');
    await request(page, 'f1', 'uo:style', {
      gesture: 5,
      phase: 'apply',
      targets: [{ element: id, styles: { 'font-size': '32px' } }],
    });
    const html = (await commits(page))[0]?.ops.find((op) => op.type === 'replaceChildren')?.html;
    expect(html).toBe('Hello <span style="font-size: 32px;">big</span> world');
  });

  test('CANVAS-EDIT-029 a colour on a layer whose text holds a new line stores it normalized', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>Hello <b style="color: blue">there</b></p>');
    const id = await edit(page, frame, 'p', false);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Two');
    await expect(frame.locator('p div')).toHaveCount(1);
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:style', {
      gesture: 7,
      phase: 'apply',
      targets: [{ element: id, styles: { color: '#ff0000' } }],
    });
    const whole = reply.ops.filter((op) => op.html !== undefined);
    expect(whole).toHaveLength(1);
    expect(whole[0]).toMatchObject({ type: 'replaceElement', element: id });
    expect(whole[0]?.html).toMatch(/^<div /);
  });

  test('CANVAS-EDIT-029 a weight on the layer turns its <b> into a span with the same id', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(page, 'f1', '<p>a <b>b</b></p>');
    const p = await idOf(frame, 'p');
    const b = await idOf(frame, 'b');
    const reply = await request<{ ops: Op[] }>(page, 'f1', 'uo:style', {
      gesture: 6,
      phase: 'apply',
      targets: [{ element: p, styles: { 'font-weight': '400' } }],
    });
    expect(reply.ops).toEqual([
      { type: 'setStyle', frame: 'f1', element: p, styles: { 'font-weight': '400' } },
      {
        type: 'replaceChildren',
        frame: 'f1',
        element: p,
        html: `a <span data-uo-id="${b}">b</span>`,
      },
    ]);
    expect(await page.evaluate((ops) => window.uoHarness.apply(ops as never[]), reply.ops)).toBe(
      true,
    );
    expect(await page.evaluate(() => window.uoHarness.frameHtml('f1'))).toContain(
      '<p style="font-weight: 400;">a <span>b</span></p>',
    );
  });
});

test.describe('CANVAS-EDIT-030 paragraph normalization', () => {
  test('CANVAS-EDIT-030 a list made in a styled p commits a div that looks the same', async ({
    page,
  }) => {
    await open(page);
    const frame = await add(
      page,
      'f1',
      '<style>p { margin: 20px; color: rgb(200, 0, 0) }</style><p>One</p>',
    );
    const id = await edit(page, frame, 'p');
    const margin = await frame.locator('p').evaluate((el) => getComputedStyle(el).marginTop);
    await page.keyboard.press('ControlOrMeta+Shift+Digit8');
    await expect.poll(async () => (await commits(page)).length).toBe(1);
    const op = (await commits(page))[0]?.ops[0];
    expect(op?.type).toBe('replaceElement');
    expect(op?.element).toBe(id);
    // Applied, not refused: the stored element is a div holding the list.
    await expect
      .poll(() => page.evaluate(() => window.uoHarness.frameHtml('f1')))
      .toMatch(/<div [^>]*data-uo-text=""[^>]*><ul/);
    await page.keyboard.press('Escape');
    await expect(frame.locator('body > div')).toHaveCSS('margin-top', margin);
    await expect(frame.locator('body > div ul li')).toHaveText('One');
  });
});

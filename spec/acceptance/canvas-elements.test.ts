// spec/canvas/elements.md through the engine's TypeScript interface: the forms, the element
// reads and the element operations as the canvas applies them.
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const by = (at: number, ifRevision?: Record<string, number>): Context =>
  ifRevision === undefined ? { author: ana, at } : { author: ana, at, ifRevision };

function refusal(fn: () => unknown): CoreError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return error as CoreError;
  }
  throw new Error('expected a refusal');
}

function withFrame(html: string): Canvas {
  const canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html }, by(1));
  return canvas;
}

test('[CANVAS-EL-008] the source form is byte-exact, through a file', () => {
  const html = '<!DOCTYPE html>\n<P CLASS=a>One<!-- c --><br/>two &amp; three</P >';
  using canvas = withFrame(html);
  expect(canvas.frameHtml('F')).toBe(html);
  using again = Canvas.fromJson(canvas.toJson());
  expect(again.frameHtml('F')).toBe(html);
});

test('[CANVAS-EL-010] the agent form carries ids, and writing it back changes nothing', () => {
  using canvas = withFrame('<p>a</p>');
  const agent = canvas.frameHtml('F', { form: 'agent' });
  expect(agent).toContain('<p data-uo-id="e4">a</p>');
  expect(canvas.frameHtml('F', { form: 'agent', ids: false })).toBe('<p>a</p>');
  const applied = canvas.apply({ type: 'setDocument', frame: 'F', html: agent }, by(2));
  expect(applied.changes).toEqual([]);
  expect(canvas.frameHtml('F')).toBe('<p>a</p>');
});

test('[CANVAS-EL-009] the render form maps assets and lists what has no id', () => {
  using canvas = withFrame('<img src="asset:a1"><img src="asset:a2">');
  const rendered = canvas.renderFrame('F', { assetUrls: { a1: 'blob:x' } });
  expect(rendered.html).toContain('<img src="blob:x" data-uo-id="e4">');
  expect(rendered.missingAssets).toEqual(['a2']);
  expect(rendered.unmarked.map((u) => u.element)).toEqual(['e1', 'e2', 'e3']);
  const withRuntime = canvas.renderFrame('F', { runtime: '<script data-uo-runtime></script>' });
  expect(withRuntime.html.indexOf('data-uo-runtime')).toBeLessThan(
    withRuntime.html.indexOf('<img'),
  );
});

test('[CANVAS-EL-032] [CANVAS-EL-033] the tree and one element', () => {
  using canvas = withFrame('<section><h2>T</h2><p>x <b>y</b></p></section>');
  const tree = canvas.elementTree('F');
  expect(tree.map((e) => [e.id, e.tag, e.implied])).toEqual([
    ['e1', 'html', true],
    ['e2', 'head', true],
    ['e3', 'body', true],
    ['e4', 'section', false],
    ['e5', 'h2', false],
    ['e6', 'p', false],
    ['e7', 'b', false],
  ]);
  expect(canvas.elementTree('F', { from: 'e4', depth: 1 }).map((e) => e.id)).toEqual([
    'e4',
    'e5',
    'e6',
  ]);
  expect(canvas.element('F', 'e5')).toMatchObject({
    id: 'e5',
    parent: 'e4',
    index: 0,
    previous: null,
    next: 'e6',
  });
  expect(canvas.childNodes('F', 'e6')).toEqual([
    { kind: 'text', text: 'x ' },
    { kind: 'element', id: 'e7' },
  ]);
  expect(canvas.ancestors('F', 'e7').map((a) => a.id)).toEqual(['e1', 'e3', 'e4', 'e6']);
  expect(canvas.elementHtml('F', 'e6')).toBe('<p>x <b>y</b></p>');
  expect(canvas.elementHtml('F', 'e6', { form: 'agent', inner: true })).toBe(
    'x <b data-uo-id="e7">y</b>',
  );
  expect(canvas.elementSelector('F', 'e6')).toBe('[data-uo-id="e6"]');
  expect(refusal(() => canvas.element('F', 'e99')).code).toBe('not_found');
});

test('[CANVAS-EL-013] [CANVAS-EL-034] an element operation rewrites only its bytes, with records', () => {
  using canvas = withFrame('<p class="a">one</p><p>two</p>');
  const before = canvas.frameHtml('F');
  const applied = canvas.apply(
    { type: 'setStyle', frame: 'F', element: 'e4', styles: { color: 'red' } },
    by(2),
  );
  expect(canvas.frameHtml('F')).toBe('<p class="a" style="color: red;">one</p><p>two</p>');
  expect(applied.changes).toHaveLength(1);
  expect(applied.changes[0]).toMatchObject({
    kind: 'frame.html',
    frame: 'F',
    elements: { added: [], removed: [], changed: ['e4'] },
    revision: 2,
  });
  canvas.apply(applied.reverse, by(3));
  expect(canvas.frameHtml('F')).toBe(before);
});

test('[CANVAS-EL-020] inserted elements are named by { new: n } later in the batch', () => {
  using canvas = withFrame('<main></main>');
  const applied = canvas.apply(
    [
      {
        type: 'insertElements',
        frame: 'F',
        to: { element: 'e4', place: 'last' },
        html: '<h1>Hi</h1>',
      },
      { type: 'setText', frame: 'F', element: { new: 0 }, index: 0, text: 'Hello' },
    ],
    by(2),
  );
  expect(canvas.frameHtml('F')).toBe('<main><h1>Hello</h1></main>');
  expect(applied.changes[0]?.elements?.added).toEqual(['e5']);
});

test('[CANVAS-EL-012] locks refuse edits; a stale revision is a conflict', () => {
  using canvas = withFrame('<p>a</p><p>b</p>');
  canvas.apply({ type: 'setLocked', frame: 'F', elements: ['e4'], locked: true }, by(2));
  expect(
    refusal(() =>
      canvas.apply({ type: 'setText', frame: 'F', element: 'e4', index: 0, text: 'x' }, by(3)),
    ).code,
  ).toBe('locked');
  const revision = canvas.frame('F').revision;
  canvas.apply({ type: 'setText', frame: 'F', element: 'e5', index: 0, text: 'c' }, by(3));
  const conflict = refusal(() =>
    canvas.apply(
      { type: 'setText', frame: 'F', element: 'e5', index: 0, text: 'd' },
      by(4, { F: revision }),
    ),
  );
  expect(conflict.code).toBe('conflict');
});

test('[CANVAS-EL-035] a frame opened from a file is parsed only when read', () => {
  using canvas = withFrame('<p>a</p>');
  using again = Canvas.fromJson(canvas.toJson());
  expect(again.parseCount()).toBe(0);
  again.frames();
  again.frameHtml('F');
  expect(again.parseCount()).toBe(0);
  again.elementTree('F');
  expect(again.parseCount()).toBeGreaterThan(0);
});

test('[CANVAS-MODEL-019] a version in the agent form', () => {
  using canvas = withFrame('<p>old</p>');
  canvas.apply({ type: 'setDocument', frame: 'F', html: '<p>new</p>' }, by(2));
  const id = canvas.versions('F')[0]?.id ?? '';
  expect(canvas.versionHtml('F', id)).toBe('<p>old</p>');
  expect(canvas.versionHtml('F', id, { form: 'agent' })).toContain('data-uo-id=');
});

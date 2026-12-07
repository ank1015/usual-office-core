// The engine reads and refusals element editing rests on (spec/canvas/editing.md): the layers
// read (CANVAS-EDIT-041) and the HTML tab's refusal of markup not read as written
// (CANVAS-EDIT-020).
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const by = (at: number): Context => ({ author: ana, at });

function withFrame(html: string): Canvas {
  const canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html }, by(1));
  return canvas;
}

test('[CANVAS-EDIT-041] canvas.layers lists <h1>Hi</h1> as one text layer, without the script', () => {
  using canvas = withFrame('<body><h1>Hi</h1><script>go()</script></body>');
  const layers = canvas.layers('F');
  expect(layers).toHaveLength(1);
  expect(layers[0]).toMatchObject({ tag: 'h1', label: 'Hi', kind: 'text', children: [] });
});

test('[CANVAS-EDIT-041] layers nest, carry details and names, and keep svg children out', () => {
  using canvas = withFrame(
    '<div class="card"><p id="x">Text</p><svg><path d="M0 0"/></svg><section data-uo-name="Hero"><img src="a.png"></section></div>',
  );
  const [card] = canvas.layers('F');
  expect(card).toMatchObject({ label: 'div', detail: '.card', kind: 'box' });
  expect(card?.children.map((l) => [l.label, l.kind, l.detail ?? ''])).toEqual([
    ['Text', 'text', '#x'],
    ['svg', 'svg', ''],
    ['Hero', 'box', ''],
  ]);
  expect(card?.children[1]?.children).toEqual([]);
  expect(card?.children[2]).toMatchObject({ named: true });
  expect(card?.children[2]?.children[0]).toMatchObject({ kind: 'image' });
});

test('[CANVAS-EDIT-020] a <div> typed into a <p> is refused with invalid_structure', () => {
  using canvas = withFrame('<p class="a">One</p>');
  const before = canvas.frameHtml('F');
  const p = canvas.layers('F')[0]?.id ?? '';
  let error: unknown;
  try {
    canvas.apply(
      { type: 'replaceElement', frame: 'F', element: p, html: '<p class="a"><div>Two</div></p>' },
      by(2),
    );
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(CoreError);
  expect((error as CoreError).code).toBe('invalid_structure');
  expect(canvas.frameHtml('F')).toBe(before);
});

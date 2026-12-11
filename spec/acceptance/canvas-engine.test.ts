import { expect, test } from 'vitest';
import { Canvas, type Context } from '../../packages/core/src/canvas.ts';

const cx = (at: number): Context => ({
  author: { id: 'u1', name: 'Ana', kind: 'person' },
  at,
});

test('canvas WASM boundary: pages, frames, elements, tokens, components, prototypes, comments, undo, and HTML tab', () => {
  using canvas = Canvas.create();

  const added = canvas.apply(
    [
      { type: 'addPage', id: 'p2', name: 'Desktop' },
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p2',
        name: 'Hero',
        x: 0,
        y: 0,
        width: 800,
        height: 600,
        html: '<!doctype html><html><body><section><h1>Title</h1></section></body></html>',
      },
      { type: 'createToken', id: 't1', name: 'brand', kind: 'color', value: '#2743ee' },
      { type: 'createTheme', id: 'th1', name: 'dark' },
      { type: 'setToken', token: 't1', themes: { th1: '#60a5fa' } },
      {
        type: 'addComment',
        id: 'c1',
        anchor: { kind: 'page', page: 'p2', x: 10, y: 10 },
        text: 'Review',
      },
    ],
    cx(1),
  );

  expect(canvas.pages()).toHaveLength(2);
  expect(canvas.frames({ page: 'p2' })).toHaveLength(1);
  expect(canvas.tokens()).toHaveLength(1);
  expect(canvas.comments()).toHaveLength(1);

  const tree = canvas.elementTree('f1');
  const h1 = tree.find((n) => n.tag === 'h1')?.id ?? '';
  expect(h1).not.toBe('');
  const edit = canvas.apply(
    [
      { type: 'setText', frame: 'f1', element: h1, index: 0, text: 'Hello' },
      { type: 'setStyle', frame: 'f1', element: h1, styles: { color: 'var(--brand)' } },
      { type: 'createComponent', id: 'comp1', name: 'Heading', from: { frame: 'f1', element: h1 } },
      {
        type: 'addInteraction',
        frame: 'f1',
        element: h1,
        interaction: { id: 'i1', trigger: 'click', action: 'back' },
      },
    ],
    cx(2),
  );

  expect(canvas.frameHtml('f1')).toContain('Hello');
  expect(canvas.components()).toHaveLength(1);

  // JSON roundtrip.
  const saved = canvas.toJsonWithAssets();
  using reopened = Canvas.fromJson(saved);
  expect(reopened.frames({ page: 'p2' })).toHaveLength(1);

  // Undo restores prior state.
  canvas.apply(edit.reverse, cx(3));
  canvas.apply(added.reverse, cx(4));
  expect(canvas.pages()).toHaveLength(1);
  expect(canvas.frames()).toHaveLength(0);

  // HTML tab creation.
  using html = Canvas.createHtml(cx(5));
  expect(html.pageKind).toBe('html');
  expect(html.frames()).toHaveLength(1);
});

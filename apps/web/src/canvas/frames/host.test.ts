import { afterEach, beforeEach, expect, test } from 'vitest';

import { Canvas } from '../../../../../packages/core/src/canvas.ts';
import { CanvasSession, localAuthor } from '../session.ts';
import { frameHost } from './host.ts';

// The host listens on the window for `uo:ready`; node has none, so a counting stand-in.
const listening = new Set<unknown>();
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      addEventListener: (_type: string, f: unknown) => listening.add(f),
      removeEventListener: (_type: string, f: unknown) => listening.delete(f),
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  listening.clear();
});

const session = () => new CanvasSession(Canvas.create(), { author: localAuthor('Ana') });

test('CANVAS-STAGE-006 closing a canvas lets go of its frame host', () => {
  for (let i = 0; i < 3; i++) {
    const s = session();
    frameHost(s);
    expect(listening.size).toBe(1);
    s.dispose();
    expect(listening.size).toBe(0);
  }
});

test('CANVAS-STAGE-006 a removed frame drops its bus; one brought back gets a new one', async () => {
  const s = session();
  const host = frameHost(s);
  s.apply({ type: 'addFrame', id: 'f1', page: 'p1' });
  const first = host.bus('f1');
  expect(host.buses).toBe(1);
  s.apply({ type: 'deleteFrame', frame: 'f1' });
  expect(host.buses).toBe(0);
  await s.undo();
  expect(host.bus('f1')).not.toBe(first);
  // A reload without the frame drops it too.
  s.reload(Canvas.create());
  expect(host.buses).toBe(0);
  s.dispose();
});

test('CANVAS-STAGE-006 a batch renders again only the frames it may change', () => {
  const s = session();
  const host = frameHost(s);
  s.apply([
    { type: 'addFrame', id: 'f1', page: 'p1', html: '<p>one</p>' },
    { type: 'addFrame', id: 'f2', page: 'p1', html: '<p style="color:var(--ink)">two</p>' },
  ]);
  for (const f of ['f1', 'f2']) host.attach(f, null, '');
  const rendered: string[] = [];
  const render = host.render.bind(host);
  host.render = (frame) => {
    rendered.push(frame);
    return render(frame);
  };
  const p = s.canvas.select('f1', 'p').elements[0] ?? '';
  // A comment, a guide and an anchor change no render.
  const quiet = s.apply([
    {
      type: 'addComment',
      id: 'c1',
      anchor: { kind: 'frame', frame: 'f1', x: 1, y: 1 },
      text: 'Hi',
    },
    { type: 'addGuide', id: 'g1', page: 'p1', axis: 'vertical', at: 10 },
    { type: 'addAnchor', id: 'a1', frame: 'f1', element: p },
  ]);
  expect(quiet).toBeDefined();
  expect(rendered).toEqual([]);
  // A frame's own change renders that frame.
  expect(
    s.apply({ type: 'setText', frame: 'f1', element: p, index: 0, text: 'uno' }),
  ).toBeDefined();
  expect(rendered).toEqual(['f1']);
  rendered.length = 0;
  // A token may change any frame.
  expect(
    s.apply({ type: 'createToken', id: 'tk', name: '--ink', kind: 'color', value: '#112233' }),
  ).toBeDefined();
  expect(rendered.toSorted()).toEqual(['f1', 'f2']);
  s.dispose();
});

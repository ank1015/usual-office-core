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

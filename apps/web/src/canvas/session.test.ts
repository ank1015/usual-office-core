import { expect, test } from 'vitest';

import { Canvas } from '../../../../packages/core/src/canvas.ts';
import { CanvasSession, localAuthor } from './session.ts';

test('CANVAS-IO-001 a reload to a canvas at the same engine revision still changes the view', () => {
  const author = localAuthor('Ana');
  const a = Canvas.create();
  const b = Canvas.create();
  a.apply({ type: 'addFrame', id: 'fa', page: 'p1' }, { author, at: 1 });
  b.apply({ type: 'addFrame', id: 'fb', page: 'p1' }, { author, at: 1 });
  expect(a.revision()).toBe(b.revision());
  const session = new CanvasSession(a, { author });
  const seen: number[] = [];
  session.subscribe(() => seen.push(session.view.generation));
  const before = session.view.generation;
  session.reload(b);
  expect(session.view.generation).toBe(before + 1);
  session.apply({ type: 'addFrame', id: 'fc', page: 'p1' });
  expect(seen).toEqual([before + 1, before + 2]);
  session.dispose();
});

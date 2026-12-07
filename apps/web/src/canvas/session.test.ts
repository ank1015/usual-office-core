import { expect, test } from 'vitest';

import { Canvas } from '../../../../packages/core/src/canvas.ts';
import { CanvasSession, GESTURE_CONFLICT, localAuthor, revisionsOf } from './session.ts';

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

test('CANVAS-AGENT-004 a gesture on a frame changed since it began is refused and said', () => {
  const author = localAuthor('Ana');
  const canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'f1', page: 'p1', x: 0 }, { author, at: 1 });
  const reports: string[] = [];
  const session = new CanvasSession(canvas, { author, report: (m) => reports.push(m) });
  const shown = revisionsOf(session.canvas.frames());
  // Another browser tab moves the frame while the drag runs.
  session.canvas.apply({ type: 'updateFrame', frame: 'f1', x: 50 }, { author, at: 2 });
  const before = session.view.generation;
  const applied = session.apply({ type: 'updateFrame', frame: 'f1', x: 10 }, { ifRevision: shown });
  expect(applied).toBeUndefined();
  expect(session.canvas.frame('f1').x).toBe(50);
  expect(reports).toEqual([GESTURE_CONFLICT]);
  expect(session.view.generation).toBe(before + 1);
  expect(session.view.canUndo).toBe(false);
  // Begun from what is shown now, it applies.
  session.apply(
    { type: 'updateFrame', frame: 'f1', x: 10 },
    { ifRevision: revisionsOf(session.canvas.frames()) },
  );
  expect(session.canvas.frame('f1').x).toBe(10);
});

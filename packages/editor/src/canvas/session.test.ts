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

test('CANVAS-STAGE-034 undo and redo keep the picked element while it exists', async () => {
  const author = localAuthor('Ana');
  const canvas = Canvas.create();
  canvas.apply(
    {
      type: 'addFrame',
      id: 'f1',
      page: 'p1',
      html: '<!DOCTYPE html><html><head></head><body><p>Hi</p><b>Gone</b></body></html>',
    },
    { author, at: 1 },
  );
  const session = new CanvasSession(canvas, { author });
  const [p] = session.canvas.select('f1', 'p').elements;
  const [b] = session.canvas.select('f1', 'b').elements;
  if (!p || !b) throw new Error('no elements');
  session.pick({ frame: 'f1', elements: [p] });
  session.apply({ type: 'updateFrame', frame: 'f1', x: 40 });
  await session.undo();
  expect(session.view.picked).toEqual({ frame: 'f1', elements: [p] });
  await session.redo();
  expect(session.view.picked).toEqual({ frame: 'f1', elements: [p] });
  // An element the step takes away leaves the pick; the rest stay.
  session.pick({ frame: 'f1', elements: [p, b] });
  session.apply({ type: 'removeElements', frame: 'f1', elements: [b] });
  await session.undo();
  expect(session.view.picked).toEqual({ frame: 'f1', elements: [p, b] });
  await session.redo();
  expect(session.view.picked).toEqual({ frame: 'f1', elements: [p] });
});

test('CANVAS-MODEL-002 a video opened loading is filled in without an edit', () => {
  const author = localAuthor('Ana');
  const mp4 = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode('ftypmp42'), 0, 0, 0, 0]);
  const source = Canvas.create();
  source.apply(
    { type: 'addAsset', id: 'clip', name: 'clip.mp4', mime: 'video/mp4', bytes: mp4 },
    { author, at: 1 },
  );
  const json = source.toJson({ assetData: false });
  const session = new CanvasSession(Canvas.fromJson(json, undefined, { loading: true }), {
    author,
  });
  expect(session.canvas.loadingAssets()).toEqual(['clip']);
  expect(session.mirror.asset('clip')).toMatchObject({ loading: true, size: 0 });
  const filled: string[] = [];
  session.onAssetFilled((asset) => filled.push(asset));
  const before = session.view.generation;
  expect(session.fillAsset('clip', mp4)).toBe(true);
  expect(filled).toEqual(['clip']);
  expect(session.view.generation).toBe(before + 1);
  expect(session.view.canUndo).toBe(false);
  expect(session.mirror.asset('clip')).toMatchObject({ size: mp4.length });
  expect(session.mirror.asset('clip')?.loading).toBeUndefined();
  expect(session.canvas.toJsonWithAssets()).toBe(source.toJsonWithAssets());
  // Not loading any more: nothing is filled again.
  expect(session.fillAsset('clip', mp4)).toBe(false);
  expect(filled).toEqual(['clip']);
  session.dispose();
  source.free();
});

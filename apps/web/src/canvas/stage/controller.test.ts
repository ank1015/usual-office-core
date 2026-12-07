import { afterEach, expect, test, vi } from 'vitest';

import { Canvas } from '../../../../../packages/core/src/canvas.ts';
import { CanvasSession, localAuthor } from '../session.ts';
import { stageOf } from './controller.ts';

afterEach(() => vi.unstubAllGlobals());

test('CANVAS-STAGE-004 showing another page ends a fly-to', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  const author = localAuthor('Ana');
  const canvas = Canvas.create();
  canvas.apply({ type: 'addPage', id: 'p2', name: 'Page 2' }, { author, at: 1 });
  const session = new CanvasSession(canvas, { author });
  const stage = stageOf(session);
  stage.element = { getBoundingClientRect: () => ({ width: 800, height: 600 }) } as HTMLElement;
  stage.flyToCamera({ x: 500, y: 500, zoom: 2 });
  frames.shift()?.(performance.now() + 100);
  expect(session.view.camera.zoom).toBeGreaterThan(1);
  session.showPage('p2');
  const shown = session.view.camera;
  for (let f = frames.shift(); f; f = frames.shift()) f(performance.now() + 800);
  expect(session.view.page).toBe('p2');
  expect(session.view.camera).toBe(shown);
});

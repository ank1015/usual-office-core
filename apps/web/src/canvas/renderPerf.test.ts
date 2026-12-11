import { Canvas, type Applied } from '@usual-office/core/canvas';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { frameInViewport, VIRTUAL_MARGIN_PX } from './frames/FrameLayer.tsx';
import { extractFastPatch } from './frames/host.ts';
import { CanvasSession, localAuthor, type AppliedEvent } from './session.ts';
import { stageOf } from './stage/controller.ts';

const author = localAuthor('Tester');

const htmlApplied = (frame = 'f1'): Applied => ({
  changes: [{ kind: 'frame.html', frame, at: 1, author }],
  reverse: [],
  issues: [],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CanvasMirror.setDisplaySize() in-place update', () => {
  it('updates frame sizes in place without WASM editorSnapshot() and preserves Tier 2 caches', () => {
    using canvas = Canvas.create();
    const session = new CanvasSession(canvas, { author });
    session.applyOrThrow({
      type: 'addFrame',
      id: 'f1',
      page: 'p1',
      name: 'Page',
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
      html: '<!doctype html><html><body><div id="hero">Hello</div></body></html>',
    });

    const mirror = session.mirror;
    // Warm Tier 2 caches and capture untouched Tier 1 slice references.
    const layersBefore = mirror.frameLayers('f1');
    const treeBefore = mirror.frameTree('f1');
    const pagesBefore = mirror.pages;
    const tokensBefore = mirror.tokens;
    const componentsBefore = mirror.components;
    const guidesBefore = mirror.guides;

    const snapshotSpy = vi.spyOn(canvas, 'editorSnapshot');
    const layersSpy = vi.spyOn(canvas, 'layers');
    const treeSpy = vi.spyOn(canvas, 'elementTree');
    const listener = vi.fn();
    const unsub = mirror.subscribe(listener);

    mirror.setDisplaySize({ width: 1440, height: 900 });

    expect(snapshotSpy).not.toHaveBeenCalled();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(mirror.frame('f1')?.width).toBe(1440);
    expect(mirror.frame('f1')?.height).toBe(900);
    // Stored rawFrames keep original dimensions.
    expect(mirror.rawFrames[0]?.width).toBe(1280);
    expect(mirror.rawFrames[0]?.height).toBe(800);
    // Untouched Tier 1 slices and Tier 2 caches stay reference-identical with 0 WASM reloads!
    expect(mirror.pages).toBe(pagesBefore);
    expect(mirror.tokens).toBe(tokensBefore);
    expect(mirror.components).toBe(componentsBefore);
    expect(mirror.guides).toBe(guidesBefore);
    expect(mirror.frameLayers('f1')).toBe(layersBefore);
    expect(mirror.frameTree('f1')).toBe(treeBefore);
    expect(layersSpy).not.toHaveBeenCalled();
    expect(treeSpy).not.toHaveBeenCalled();

    // Calling setDisplaySize with identical dimensions is a no-op (zero notifications).
    mirror.setDisplaySize({ width: 1440, height: 900 });
    expect(listener).toHaveBeenCalledTimes(1);

    // Clearing display size restores stored dimensions without editorSnapshot().
    mirror.setDisplaySize(undefined);
    expect(snapshotSpy).not.toHaveBeenCalled();
    expect(mirror.frame('f1')?.width).toBe(1280);
    expect(mirror.frame('f1')?.height).toBe(800);
    unsub();
  });
});

describe('StageController overlay slice isolation', () => {
  it('skips redundant overlay notifications and only bumps pickedTick on geometry change', () => {
    using canvas = Canvas.create();
    const session = new CanvasSession(canvas, { author });
    const stage = stageOf(session);
    const listener = vi.fn();
    const unsub = stage.subscribeOverlay(listener);

    // Clearing an already-empty overlay does nothing.
    stage.setOverlay(null);
    expect(listener).not.toHaveBeenCalled();

    // Updating hover notifies once; setting the exact same hover does not notify again.
    stage.setOverlay({ hover: 'f1' });
    expect(listener).toHaveBeenCalledTimes(1);
    stage.setOverlay({ hover: 'f1' });
    expect(listener).toHaveBeenCalledTimes(1);
    // Unrelated slices (preview, panning) stay untouched.
    expect(stage.overlay.preview).toBeUndefined();
    expect(stage.overlay.panning).toBeUndefined();

    // pickedMoved only bumps pickedTick when the box actually changes coordinates.
    let box = { x: 10, y: 20, width: 100, height: 50 };
    stage.pickedBox = () => box;
    stage.pickedMoved();
    const tick1 = stage.overlay.pickedTick;
    expect(tick1).toBe(1);
    expect(listener).toHaveBeenCalledTimes(2);

    // Same coordinates (new object) -> no tick bump, no notification!
    box = { x: 10, y: 20, width: 100, height: 50 };
    stage.pickedMoved();
    expect(stage.overlay.pickedTick).toBe(tick1);
    expect(listener).toHaveBeenCalledTimes(2);

    // Moved coordinates -> bumps tick.
    box = { x: 12, y: 20, width: 100, height: 50 };
    stage.pickedMoved();
    expect(stage.overlay.pickedTick).toBe(2);
    expect(listener).toHaveBeenCalledTimes(3);

    unsub();
  });
});

describe('frameInViewport off-screen frame virtualization', () => {
  const viewport = { width: 1200, height: 800 };
  const camera = { x: 0, y: 0, zoom: 1 };

  it('mounts in-viewport and within-overscan frames, virtualizes far off-screen frames', () => {
    // Directly inside viewport.
    expect(
      frameInViewport({ x: 100, y: 100, width: 400, height: 300, rotation: 0 }, camera, viewport),
    ).toBe(true);

    // Just outside viewport right edge, within default 600px overscan margin.
    expect(
      frameInViewport(
        {
          x: viewport.width + VIRTUAL_MARGIN_PX - 10,
          y: 100,
          width: 200,
          height: 200,
          rotation: 0,
        },
        camera,
        viewport,
      ),
    ).toBe(true);

    // Beyond overscan margin on right, left, top, or bottom -> virtualized!
    expect(
      frameInViewport(
        {
          x: viewport.width + VIRTUAL_MARGIN_PX + 50,
          y: 100,
          width: 200,
          height: 200,
          rotation: 0,
        },
        camera,
        viewport,
      ),
    ).toBe(false);
    expect(
      frameInViewport(
        { x: -(VIRTUAL_MARGIN_PX + 300), y: 100, width: 200, height: 200, rotation: 0 },
        camera,
        viewport,
      ),
    ).toBe(false);

    // Panning camera brings the previously off-screen frame into view.
    expect(
      frameInViewport(
        {
          x: viewport.width + VIRTUAL_MARGIN_PX + 50,
          y: 100,
          width: 200,
          height: 200,
          rotation: 0,
        },
        { x: -1000, y: 0, zoom: 1 },
        viewport,
      ),
    ).toBe(true);

    // Unmeasured zero viewport always returns true so initial mount never drops frames.
    expect(
      frameInViewport({ x: 50_000, y: 50_000, width: 200, height: 200, rotation: 0 }, camera, {
        width: 0,
        height: 0,
      }),
    ).toBe(true);
  });
});

describe('extractFastPatch single-element uo:patch decision logic', () => {
  it('accepts localized single-element setStyle, safe setAttribute, and setText edits', () => {
    const styleEvent: AppliedEvent = {
      source: 'edit',
      applied: htmlApplied('f1'),
      batches: [
        [
          {
            type: 'setStyle',
            frame: 'f1',
            element: 'e1',
            styles: { color: '#ff0000', opacity: '0.8', margin: null },
            important: ['color'],
          },
        ],
      ],
    };
    expect(extractFastPatch(styleEvent)).toEqual({
      frame: 'f1',
      ops: [
        { kind: 'setStyle', element: 'e1', property: 'color', value: '#ff0000', important: true },
        { kind: 'setStyle', element: 'e1', property: 'opacity', value: '0.8' },
        { kind: 'setStyle', element: 'e1', property: 'margin', value: null },
      ],
    });

    const attrEvent: AppliedEvent = {
      source: 'edit',
      applied: htmlApplied('f1'),
      batches: [
        [{ type: 'setAttribute', frame: 'f1', element: 'e1', name: 'aria-label', value: 'Hero' }],
      ],
    };
    expect(extractFastPatch(attrEvent)).toEqual({
      frame: 'f1',
      ops: [{ kind: 'setAttribute', element: 'e1', name: 'aria-label', value: 'Hero' }],
    });

    const textEvent: AppliedEvent = {
      source: 'edit',
      applied: htmlApplied('f1'),
      batches: [[{ type: 'setText', frame: 'f1', element: 'e1', index: 0, text: 'Updated' }]],
    };
    expect(extractFastPatch(textEvent)).toEqual({
      frame: 'f1',
      ops: [{ kind: 'setText', element: 'e1', index: 0, text: 'Updated' }],
    });
  });

  it('falls back to full morph for undo, multi-element, structural, component, font, url, and unsafe attrs', () => {
    // Non-local (undo / redo / link update).
    expect(
      extractFastPatch({
        source: 'undo',
        applied: htmlApplied('f1'),
        batches: [[{ type: 'setStyle', frame: 'f1', element: 'e1', styles: { color: 'red' } }]],
      }),
    ).toBeNull();
    expect(
      extractFastPatch({
        source: 'edit',
        undo: false,
        applied: htmlApplied('f1'),
        batches: [[{ type: 'setStyle', frame: 'f1', element: 'e1', styles: { color: 'red' } }]],
      }),
    ).toBeNull();

    // Component change alongside frame.html (instances may need re-render).
    expect(
      extractFastPatch({
        source: 'edit',
        applied: {
          changes: [
            { kind: 'frame.html', frame: 'f1', at: 1, author },
            { kind: 'component.changed', id: 'c1', frame: 'f1', at: 1, author },
          ],
          reverse: [],
          issues: [],
        },
        batches: [[{ type: 'setStyle', frame: 'f1', element: 'e1', styles: { color: 'blue' } }]],
      }),
    ).toBeNull();

    // Multi-element batch falls back.
    expect(
      extractFastPatch({
        source: 'edit',
        applied: htmlApplied('f1'),
        batches: [
          [
            { type: 'setStyle', frame: 'f1', element: 'e1', styles: { color: 'red' } },
            { type: 'setStyle', frame: 'f1', element: 'e2', styles: { color: 'red' } },
          ],
        ],
      }),
    ).toBeNull();

    // Font-family or url() / asset: style values fall back.
    expect(
      extractFastPatch({
        source: 'edit',
        applied: htmlApplied('f1'),
        batches: [
          [{ type: 'setStyle', frame: 'f1', element: 'e1', styles: { 'font-family': 'Inter' } }],
        ],
      }),
    ).toBeNull();
    expect(
      extractFastPatch({
        source: 'edit',
        applied: htmlApplied('f1'),
        batches: [
          [
            {
              type: 'setStyle',
              frame: 'f1',
              element: 'e1',
              styles: { 'background-image': 'url(asset:a1)' },
            },
          ],
        ],
      }),
    ).toBeNull();

    // Unsafe attributes (`data-uo-*`, `src`, `style`, `autoplay`) fall back.
    for (const name of ['data-uo-theme', 'data-uo-locked', 'src', 'href', 'style', 'autoplay']) {
      expect(
        extractFastPatch({
          source: 'edit',
          applied: htmlApplied('f1'),
          batches: [[{ type: 'setAttribute', frame: 'f1', element: 'e1', name, value: 'x' }]],
        }),
      ).toBeNull();
    }

    // Structural ops fall back.
    expect(
      extractFastPatch({
        source: 'edit',
        applied: htmlApplied('f1'),
        batches: [[{ type: 'replaceChildren', frame: 'f1', element: 'e1', html: '<b>Hi</b>' }]],
      }),
    ).toBeNull();
  });
});

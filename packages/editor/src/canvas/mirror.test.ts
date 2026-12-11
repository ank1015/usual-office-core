import { Canvas } from '@usual-office/core/canvas';
import { describe, expect, it, vi } from 'vitest';

import { fastBytesHash } from './mirror.ts';
import { CanvasSession, localAuthor } from './session.ts';

const author = localAuthor('Tester');

describe('CanvasMirror and incremental EditorDelta', () => {
  it('hydrates from editorSnapshot and preserves untouched slice references across deltas', () => {
    using canvas = Canvas.create();
    const session = new CanvasSession(canvas, { author });
    const mirror = session.mirror;

    expect(mirror.pages).toHaveLength(1);
    expect(mirror.frames).toHaveLength(0);

    // Add a second page and two frames on different pages.
    session.apply([
      { type: 'addPage', id: 'p2', name: 'Page 2' },
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        name: 'Home',
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        html: '<!doctype html><html><body><div id="a">Hello</div></body></html>',
      },
      {
        type: 'addFrame',
        id: 'f2',
        page: 'p2',
        name: 'Detail',
        x: 10,
        y: 20,
        width: 500,
        height: 400,
        html: '<!doctype html><html><body><p>World</p></body></html>',
      },
    ]);

    const pagesBefore = mirror.pages;
    const p2FramesBefore = mirror.framesOnPage('p2');
    const tokensBefore = mirror.tokens;
    const componentsBefore = mirror.components;
    const guidesBefore = mirror.guides;
    const countsBefore = mirror.commentCounts;
    const f2LayersBefore = mirror.frameLayers('f2');

    // Move f1: only f1 and p1's frame list should change identity!
    session.apply({ type: 'updateFrame', frame: 'f1', x: 120, y: 80 });

    expect(mirror.frame('f1')?.x).toBe(120);
    expect(mirror.frame('f1')?.y).toBe(80);
    expect(mirror.pages).toBe(pagesBefore);
    expect(mirror.framesOnPage('p2')).toBe(p2FramesBefore);
    expect(mirror.tokens).toBe(tokensBefore);
    expect(mirror.components).toBe(componentsBefore);
    expect(mirror.guides).toBe(guidesBefore);
    expect(mirror.commentCounts).toBe(countsBefore);
    // f2's lazy layer cache stays valid.
    expect(mirror.frameLayers('f2')).toBe(f2LayersBefore);

    // Edit element inside f1: only f1 updates; f2 layers stay cached; f1 layers invalidate.
    const f1LayersBefore = mirror.frameLayers('f1');
    const divId = f1LayersBefore.find((l) => l.tag === 'div')?.id;
    expect(divId).toBeDefined();
    if (!divId) throw new Error('missing div');
    session.applyOrThrow({
      type: 'setStyle',
      frame: 'f1',
      element: divId,
      styles: { color: 'red' },
    });

    expect(mirror.frameLayers('f2')).toBe(f2LayersBefore);
    expect(mirror.frameLayers('f1')).not.toBe(f1LayersBefore);
    expect(mirror.pages).toBe(pagesBefore);
    expect(mirror.tokens).toBe(tokensBefore);
  });

  it('matches Rust fast_asset_hash bit-for-bit and avoids assetBytes on misses', () => {
    using canvas = Canvas.create();
    const enc = new TextEncoder();
    const payloads = [
      enc.encode('<svg/>'),
      enc.encode('<svg></svg>'),
      enc.encode('<svg id="a"></svg>'),
      enc.encode('<svg id="ab"></svg>'),
      enc.encode(`<svg>${'x'.repeat(1024)}</svg>`),
    ];
    const session = new CanvasSession(canvas, { author });
    payloads.forEach((bytes, i) => {
      session.applyOrThrow({
        type: 'addAsset',
        id: `a${i}`,
        name: `f${i}.svg`,
        mime: 'image/svg+xml',
        bytes,
      });
    });

    payloads.forEach((bytes, i) => {
      expect(session.mirror.assetHashes[`a${i}`]).toBe(fastBytesHash(bytes));
    });

    const spy = vi.spyOn(session.canvas, 'assetBytes');
    const p4 = payloads[4];
    if (!p4) throw new Error('missing payload');
    // Unmatched payload of same size as a4 -> 0 assetBytes calls!
    const different = new Uint8Array(p4);
    different[500] = (different[500] ?? 0) ^ 1;
    expect(session.mirror.findAssetByBytes(different, 'image/svg+xml')).toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(0);

    // Exact match -> verifies once and returns id!
    expect(session.mirror.findAssetByBytes(p4, 'image/svg+xml')).toBe('a4');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('stays consistent across undo, redo, and external conflict resync', async () => {
    using canvas = Canvas.create();
    const session = new CanvasSession(canvas, { author });
    session.applyOrThrow({
      type: 'addFrame',
      id: 'f1',
      page: 'p1',
      name: 'First',
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      html: '<!doctype html><html><body></body></html>',
    });
    expect(session.mirror.framesOnPage('p1')).toHaveLength(1);

    await session.undo();
    expect(session.mirror.framesOnPage('p1')).toHaveLength(0);

    await session.redo();
    expect(session.mirror.framesOnPage('p1')).toHaveLength(1);

    // External mutation causing a conflict resyncs mirror cleanly.
    const rev = session.mirror.frame('f1')?.revision;
    if (rev === undefined) throw new Error('missing f1');
    session.canvas.apply({ type: 'updateFrame', frame: 'f1', x: 77 }, { author, at: 10 });
    session.apply({ type: 'updateFrame', frame: 'f1', x: 99 }, { ifRevision: { f1: rev } });
    expect(session.mirror.frame('f1')?.x).toBe(77);
  });
});

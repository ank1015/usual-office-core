import { describe, expect, test } from 'vitest';

import { Canvas } from '../../../../../packages/core/src/canvas.ts';
import { CanvasSession, localAuthor } from '../session.ts';
import { CanvasSync, REPLAY_DROPPED, type CanvasSnapshot } from './canvasSync.ts';

/** One stored canvas record, shared by the tabs, as storage.ts keeps it. */
function store() {
  using first = Canvas.create();
  const record = {
    content: first.toJson({ assetData: false }),
    assets: new Map<string, Uint8Array>(),
    saves: [] as CanvasSnapshot[],
  };
  let hold: Promise<void> | undefined;
  return {
    record,
    /** Makes the next reads wait until the returned function is called. */
    holdReads() {
      const { promise, resolve } = Promise.withResolvers<void>();
      hold = promise;
      return () => {
        hold = undefined;
        resolve();
      };
    },
    storage: {
      save: async (s: CanvasSnapshot) => {
        if (s.base !== record.content) return 'conflict' as const;
        record.content = s.content;
        for (const asset of s.removed) if (!s.assets.includes(asset)) record.assets.delete(asset);
        for (const asset of s.assets)
          if (!record.assets.has(asset)) record.assets.set(asset, s.bytesOf(asset));
        record.saves.push(s);
        return 'saved' as const;
      },
      read: async () => {
        const content = record.content;
        await hold;
        return content;
      },
      open: async (content: string) => Canvas.fromJson(content, record.assets),
    },
  };
}

/** A browser tab showing the stored canvas. */
function tab(shared: ReturnType<typeof store>) {
  const reports: string[] = [];
  const session = new CanvasSession(Canvas.fromJson(shared.record.content, shared.record.assets), {
    author: localAuthor('Ana'),
    changed: () => sync.changed(),
  });
  const sync: CanvasSync = new CanvasSync(shared.record.content, shared.storage, {
    status: () => undefined,
    report: (m) => reports.push(m),
    // Writes happen when the test flushes.
    afterPaint: () => () => undefined,
    later: () => () => undefined,
  });
  sync.attach(session);
  const frames = () =>
    session.canvas
      .frames()
      .map((f) => f.id)
      .toSorted();
  return { session, sync, reports, frames };
}

const frame = (id: string) => ({ type: 'addFrame' as const, id, page: 'p1' });
const storedFrames = (shared: ReturnType<typeof store>) => {
  using canvas = Canvas.fromJson(shared.record.content, shared.record.assets);
  return canvas
    .frames()
    .map((f) => f.id)
    .toSorted();
};

describe('CANVAS-IO-001 two browser tabs', () => {
  test("a tab with unsaved edits keeps the other tab's frames and its own", async () => {
    const shared = store();
    const a = tab(shared);
    const b = tab(shared);
    b.session.apply(frame('fb'));
    await b.sync.flush();
    a.session.apply(frame('fa'));
    // The notice reaches A before A saved.
    await a.sync.pull();
    expect(a.frames()).toEqual(['fa', 'fb']);
    await a.sync.flush();
    expect(storedFrames(shared)).toEqual(['fa', 'fb']);
  });

  test('a save made on old content is refused, and made again on the new', async () => {
    const shared = store();
    const a = tab(shared);
    const b = tab(shared);
    b.session.apply(frame('fb'));
    await b.sync.flush();
    // A never heard of B's save: its own save meets the newer record.
    a.session.apply(frame('fa'));
    await a.sync.flush();
    expect(storedFrames(shared)).toEqual(['fa', 'fb']);
    expect(a.frames()).toEqual(['fa', 'fb']);
  });

  test('edits made while the reload reads are kept', async () => {
    const shared = store();
    const a = tab(shared);
    const b = tab(shared);
    b.session.apply(frame('fb'));
    await b.sync.flush();
    const release = shared.holdReads();
    const pulling = a.sync.pull();
    a.session.apply(frame('during'));
    release();
    await pulling;
    expect(a.frames()).toEqual(['during', 'fb']);
    await a.sync.flush();
    expect(storedFrames(shared)).toEqual(['during', 'fb']);
  });

  test('notices close together reload one at a time, the latest content last', async () => {
    const shared = store();
    const a = tab(shared);
    const b = tab(shared);
    b.session.apply(frame('one'));
    await b.sync.flush();
    const release = shared.holdReads();
    const first = a.sync.pull();
    b.session.apply(frame('two'));
    await b.sync.flush();
    const second = a.sync.pull();
    release();
    await Promise.all([first, second]);
    expect(a.frames()).toEqual(['one', 'two']);
  });

  test('a rename elsewhere (the same content) does not reload', async () => {
    const shared = store();
    const a = tab(shared);
    const before = a.session.canvas;
    await a.sync.pull();
    expect(a.session.canvas).toBe(before);
  });

  test('edits that no longer apply are dropped and said; the rest are kept', async () => {
    const shared = store();
    const a = tab(shared);
    const b = tab(shared);
    a.session.apply(frame('mine'));
    a.session.apply({ type: 'addFrame', id: 'same', page: 'p1' });
    b.session.apply({ type: 'addFrame', id: 'same', page: 'p1' });
    await b.sync.flush();
    await a.sync.pull();
    expect(a.frames()).toEqual(['mine', 'same']);
    expect(a.reports).toEqual([REPLAY_DROPPED]);
  });

  test("only assets this tab removed are removed; another tab's new ones are not", async () => {
    const shared = store();
    const a = tab(shared);
    const bytes = new Uint8Array([137, 80, 78, 71]);
    a.session.apply({ type: 'addAsset', id: 'old', name: 'a.png', mime: 'image/png', bytes });
    await a.sync.flush();
    const b = tab(shared);
    b.session.apply({ type: 'addAsset', id: 'new', name: 'b.png', mime: 'image/png', bytes });
    await b.sync.flush();
    a.session.apply({ type: 'removeAsset', asset: 'old' });
    await a.sync.flush();
    const last = shared.record.saves.at(-1);
    expect(last?.removed).toEqual(['old']);
    expect(last?.assets).toEqual(['new']);
    expect([...shared.record.assets.keys()]).toEqual(['new']);
  });
});

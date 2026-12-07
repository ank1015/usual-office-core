import { describe, expect, it } from 'vitest';

import { Canvas, type Context } from '../../../../../packages/core/src/canvas.ts';
import { importOps, importable } from './importing.ts';
import { CanvasSession } from '../session.ts';
import { behindTabs, libraryCards, pullAllOps, updateEverywhere, updateReport } from './library.ts';
import { markOpen } from './workbook.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });

/** A tab with Card (built from Button, which names --brand), its mains on page p1. */
function kit() {
  const c = Canvas.create();
  c.apply(
    [
      { type: 'createToken', id: 'tk', name: '--brand', kind: 'color', value: '#0055ff' },
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        html: '<button class="btn" style="color:var(--brand)">Go</button>',
      },
    ],
    at(1),
  );
  const btn = c.select('f1', '.btn').elements[0] ?? '';
  c.apply(
    { type: 'createComponent', id: 'btn', name: 'Button', from: { frame: 'f1', element: btn } },
    at(2),
  );
  c.apply(
    {
      type: 'createComponent',
      id: 'card',
      name: 'Card',
      from: {
        html: '<div class="card"><uo-use component="Button"></uo-use></div>',
        frame: 'm-card',
        page: 'p1',
      },
    },
    at(3),
  );
  return c;
}

let ids = 0;
const newId = (prefix: string) => `${prefix}${++ids}`;

describe('[CANVAS-COMP-031] importing from another workbook', () => {
  it('makes an editable Card with a main, what it is built from, and a copy source', () => {
    using source = kit();
    using here = Canvas.create();
    expect(importable(source, here).map((i) => [i.name, i.here])).toEqual([
      ['Button', false],
      ['Card', false],
    ]);
    const ops = importOps(source, here, { workbook: 'Kit', tab: 'UI' }, ['card'], newId);
    here.apply(ops, at(4));
    const card = here.component('card');
    expect(card.source).toMatchObject({ kind: 'copy', workbook: 'Kit', tab: 'UI' });
    expect(card.main).not.toBeNull();
    expect(here.component('btn').source).toMatchObject({ kind: 'copy' });
    expect(here.tokens().map((t) => t.name)).toContain('--brand');
    expect(here.libraryUpdates()).toEqual([]);
    here.apply({ type: 'updateComponent', component: 'card', description: 'Edited' }, at(5));
    expect(importable(source, here).every((i) => i.here)).toBe(true);
  });
});

/** A one-pixel PNG of this grey. */
function png(grey: number): Uint8Array {
  const canvas = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
    ),
    (c) => c.charCodeAt(0),
  );
  // A byte after the PNG's end keeps it a PNG with other bytes.
  return Uint8Array.from([...canvas, grey]);
}

describe('[CANVAS-COMP-029] [CANVAS-COMP-031] assets travel with an imported copy', () => {
  it('copies an asset whose id this tab uses for other bytes under a new id, its references rewritten', () => {
    using source = Canvas.create();
    source.apply(
      [
        { type: 'addAsset', id: 'a1', name: 'logo.png', mime: 'image/png', bytes: png(1) },
        {
          type: 'createComponent',
          id: 'logo',
          name: 'Logo',
          from: { html: '<img class="logo" src="asset:a1" alt="">', frame: 'm-logo', page: 'p1' },
        },
      ],
      at(1),
    );
    using here = Canvas.create();
    here.apply(
      { type: 'addAsset', id: 'a1', name: 'other.png', mime: 'image/png', bytes: png(2) },
      at(1),
    );
    here.apply(importOps(source, here, { workbook: 'Kit', tab: 'UI' }, ['logo'], newId), at(2));
    const assets = here.assets();
    expect(assets).toHaveLength(2);
    expect(here.assetBytes('a1')).toEqual(png(2));
    const copied = assets.find((a) => a.id !== 'a1');
    expect(here.assetBytes(copied?.id ?? '')).toEqual(png(1));
    const template = here.component('logo').template;
    expect(template).toContain(`asset:${copied?.id}`);
    expect(template).not.toContain('asset:a1"');
  });

  it('reuses an asset of the same id and bytes', () => {
    using source = Canvas.create();
    source.apply(
      [
        { type: 'addAsset', id: 'a1', name: 'logo.png', mime: 'image/png', bytes: png(1) },
        {
          type: 'createComponent',
          id: 'logo',
          name: 'Logo',
          from: { html: '<img class="logo" src="asset:a1" alt="">', frame: 'm-logo', page: 'p1' },
        },
      ],
      at(1),
    );
    using here = Canvas.create();
    here.apply(
      { type: 'addAsset', id: 'a1', name: 'logo.png', mime: 'image/png', bytes: png(1) },
      at(1),
    );
    here.apply(importOps(source, here, { workbook: 'Kit', tab: 'UI' }, ['logo'], newId), at(2));
    expect(here.assets()).toHaveLength(1);
  });
});

describe('[CANVAS-COMP-030] [CANVAS-COMP-034] libraries in the Assets tab', () => {
  it('lists what a library offers that this tab lacks, and pulls updates in one batch', () => {
    using lib = kit();
    lib.apply({ type: 'publishLibrary' }, at(4));
    const publication = lib.publication();
    if (!publication) throw new Error('no publication');
    using tab = Canvas.create();
    tab.setLibraries([{ tab: 'L', name: 'Kit', publication }]);
    expect(libraryCards(tab, { publication }).map((s) => s.name)).toEqual(['Button', 'Card']);
    tab.apply({ type: 'useLibraryComponent', library: 'L', component: 'btn' }, at(5));
    expect(libraryCards(tab, { publication }).map((s) => s.name)).toEqual(['Card']);
    lib.apply({ type: 'updateComponent', component: 'btn', css: '.btn { padding: 4px }' }, at(6));
    lib.apply({ type: 'publishLibrary' }, at(7));
    const next = lib.publication();
    if (!next) throw new Error('no publication');
    tab.setLibraries([{ tab: 'L', name: 'Kit', publication: next }]);
    expect(pullAllOps(tab)).toEqual([{ type: 'pullLibrary', library: 'L' }]);
    tab.apply(pullAllOps(tab), at(8));
    expect(pullAllOps(tab)).toEqual([]);
  });

  it('Update everywhere pulls into the tabs behind, not one up to date', () => {
    const publication = { version: 3, components: [{ id: 'btn', version: 3 }] } as never;
    const behind = behindTabs(publication, [
      { tab: 'a', name: 'A', links: [{ component: 'btn', version: 2 }] },
      { tab: 'b', name: 'B', links: [{ component: 'btn', version: 3 }] },
      { tab: 'c', name: 'C', links: [{ component: 'btn', version: 1 }] },
    ]);
    expect(behind.map((t) => t.name)).toEqual(['A', 'C']);
    expect(updateReport([{ name: 'A', components: 1, frames: 2 }])).toBe(
      'A: 1 component updated, 2 frames changed',
    );
  });
});

describe('[CANVAS-COMP-030] [CANVAS-COMP-036] Update everywhere', () => {
  it('pulls into a consumer tab open in this page through its session: one undo step there', async () => {
    const lib = new CanvasSession(kit(), { author: ana });
    lib.applyOrThrow({ type: 'publishLibrary' });
    const first = lib.canvas.publication();
    if (!first) throw new Error('no publication');
    const consumer = new CanvasSession(Canvas.create(), { author: ana });
    consumer.canvas.setLibraries([{ tab: 'L', name: 'Kit', publication: first }]);
    consumer.applyOrThrow({ type: 'useLibraryComponent', library: 'L', component: 'btn' });
    const unmark = markOpen('C', consumer);
    try {
      lib.applyOrThrow({ type: 'updateComponent', component: 'btn', css: '.btn { padding: 4px }' });
      lib.applyOrThrow({ type: 'publishLibrary' });
      const reports = await updateEverywhere(lib, { tab: 'L', name: 'Kit' }, [
        { tab: 'C', name: 'Consumer', links: [{ component: 'btn', version: 1 }] },
      ]);
      expect(reports).toEqual([{ name: 'Consumer', components: 1, frames: 0 }]);
      expect(consumer.canvas.component('btn').css).toContain('padding: 4px');
      await consumer.undo();
      expect(consumer.canvas.component('btn').css).not.toContain('padding: 4px');
    } finally {
      unmark();
      lib.dispose();
      consumer.dispose();
    }
  });
});

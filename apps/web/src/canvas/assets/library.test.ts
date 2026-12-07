import { describe, expect, it } from 'vitest';

import { Canvas, type Context } from '../../../../../packages/core/src/canvas.ts';
import { importOps, importable } from './importing.ts';
import { behindTabs, libraryCards, pullAllOps, updateReport } from './library.ts';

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

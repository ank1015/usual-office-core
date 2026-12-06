// spec/canvas/components.md through the canvas engine's TypeScript interface: the operations that
// change only definitions and the publication, libraries, and the reads that need no element tree.
import { expect, test } from 'vitest';

import {
  Canvas,
  CoreError,
  type Context,
  type Publication,
  type Snapshot,
} from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });

function refusal(fn: () => unknown): CoreError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return error as CoreError;
  }
  throw new Error('expected a refusal');
}

function snapshot(
  id: string,
  name: string,
  template: string,
  css = '',
  nested: string[] = [],
): Snapshot {
  return {
    id,
    name,
    description: '',
    template,
    css,
    rawCss: css,
    head: [],
    props: [],
    slots: [],
    code: undefined,
    version: 1,
    nested: nested.map((component) => ({ component })),
  };
}

const button = snapshot(
  'btn',
  'Button',
  '<button class="btn">Go</button>',
  '.btn { color: var(--brand) }',
);
const card = snapshot(
  'card',
  'Card',
  '<div class="card"><uo-use component="Button"></uo-use></div>',
  '.card { padding: 8px }',
  ['btn'],
);

/** A tab's publication, which it must have. */
function published(tab: Canvas): Publication {
  const publication = tab.publication();
  if (publication === null) throw new Error('the tab has no publication');
  return publication;
}

/** A library tab: Button and Card imported with mains, `--brand` as a token, published. */
function libraryTab(): Canvas {
  const lib = Canvas.create();
  lib.apply(
    [
      { type: 'createToken', id: 'tk-brand', name: '--brand', kind: 'color', value: '#0055ff' },
      {
        type: 'importComponents',
        source: { workbook: 'Kit', tab: 'UI' },
        components: [button, card],
        mains: { btn: { frame: 'm-btn', page: 'comp' }, card: { frame: 'm-card', page: 'comp' } },
      },
      { type: 'publishLibrary' },
    ],
    at(1),
  );
  return lib;
}

test('[CANVAS-COMP-027] the catalog without parsing frames', () => {
  using lib = libraryTab();
  const catalog = lib.components();
  expect(catalog.map((c) => c.name)).toEqual(['Button', 'Card']);
  expect(catalog[0]).toMatchObject({
    id: 'btn',
    use: '<uo-use component="Button"></uo-use>',
    status: 'active',
  });
  expect(catalog[0]?.main?.frame).toBe('m-btn');
  expect(lib.components({ query: 'car' }).map((c) => c.id)).toEqual(['card']);
  expect(lib.component('btn')).toMatchObject({ id: 'btn', name: 'Button' });
  expect(lib.componentSignature('btn')).toContain('Button');
  expect(refusal(() => lib.component('nope')).code).toBe('not_found');
});

test('[CANVAS-COMP-028] publishing twice with no change keeps the version; a change raises it by one', () => {
  using lib = libraryTab();
  const first = lib.publication();
  expect(first?.version).toBe(1);
  expect(lib.publishPreview().every((p) => p.change === 'unchanged')).toBe(true);
  const again = lib.apply({ type: 'publishLibrary' }, at(2));
  expect(again.changes).toEqual([]);
  expect(lib.publication()?.version).toBe(1);

  lib.apply({ type: 'updateComponent', component: 'btn', description: 'The main action' }, at(3));
  expect(lib.publishPreview().find((p) => p.component === 'btn')?.change).toBe('changed');
  lib.apply({ type: 'publishLibrary' }, at(4));
  const second = lib.publication();
  expect(second?.version).toBe(2);
  expect(second?.components.find((s) => s.id === 'btn')?.version).toBe(2);
  expect(second?.components.find((s) => s.id === 'card')?.version).toBe(1);

  const unpublished = lib.apply({ type: 'unpublishLibrary' }, at(5));
  expect(lib.publication()).toBeNull();
  lib.apply(unpublished.reverse, at(6));
  expect(lib.publication()?.version).toBe(2);
});

test('[CANVAS-COMP-029] using a library Card adds Card and Button, linked, with no frame, and its token', () => {
  using lib = libraryTab();
  using tab = Canvas.create();
  tab.setLibraries([{ tab: 'lib', name: 'Kit', publication: published(lib) }]);
  const used = tab.apply({ type: 'useLibraryComponent', library: 'lib', component: 'card' }, at(1));
  expect(tab.frames()).toEqual([]);
  expect(tab.components().map((c) => [c.id, c.source?.kind])).toEqual([
    ['btn', 'library'],
    ['card', 'library'],
  ]);
  expect(
    tab
      .libraryLinks()
      .map((l) => l.component)
      .toSorted(),
  ).toEqual(['btn', 'card']);
  expect(tab.tokens().map((t) => t.name)).toEqual(['--brand']);
  expect(
    refusal(() =>
      tab.apply({ type: 'updateComponent', component: 'card', description: 'x' }, at(2)),
    ).code,
  ).toBe('linked');
  tab.apply(used.reverse, at(3));
  expect(tab.components()).toEqual([]);
  expect(tab.tokens()).toEqual([]);
});

test('[CANVAS-COMP-029] an existing token of that name keeps its value', () => {
  using lib = libraryTab();
  using tab = Canvas.create();
  tab.apply(
    { type: 'createToken', id: 'mine', name: '--brand', kind: 'color', value: '#ff0000' },
    at(1),
  );
  tab.setLibraries([{ tab: 'lib', name: 'Kit', publication: published(lib) }]);
  tab.apply({ type: 'useLibraryComponent', library: 'lib', component: 'btn' }, at(2));
  expect(tab.resolveToken('--brand')).toBe('#ff0000');
});

test('[CANVAS-COMP-030] updates are listed until pulled, and undoing the pull restores the definitions', () => {
  using lib = libraryTab();
  using tab = Canvas.create();
  tab.setLibraries([{ tab: 'lib', name: 'Kit', publication: published(lib) }]);
  tab.apply({ type: 'useLibraryComponent', library: 'lib', component: 'btn' }, at(1));
  expect(tab.libraryUpdates()).toEqual([]);

  lib.apply({ type: 'updateComponent', component: 'btn', description: 'Changed' }, at(2));
  lib.apply({ type: 'publishLibrary' }, at(3));
  tab.setLibraries([{ tab: 'lib', name: 'Kit', publication: published(lib) }]);
  expect(tab.libraryUpdates()).toMatchObject([
    { component: 'btn', library: 'lib', from: 1, to: 2 },
  ]);

  const before = tab.component('btn');
  const pulled = tab.apply({ type: 'pullLibrary', library: 'lib' }, at(4));
  expect(tab.libraryUpdates()).toEqual([]);
  expect(tab.component('btn').description).toBe('Changed');
  tab.apply(pulled.reverse, at(5));
  expect(tab.component('btn')).toEqual(before);

  tab.setLibraries([]);
  expect(tab.libraryUpdates()).toEqual([{ library: 'lib', missing: true }]);
});

test('[CANVAS-COMP-031] importing makes an editable component with a main and a copy source', () => {
  using tab = Canvas.create();
  const imported = tab.apply(
    {
      type: 'importComponents',
      source: { workbook: 'Other', tab: 'Kit' },
      components: [button],
      mains: { btn: { frame: 'm1', page: 'comp' } },
    },
    at(1),
  );
  expect(tab.pages().map((p) => p.name)).toEqual(['Page 1', 'Components']);
  expect(tab.frameHtml('m1')).toContain('data-uo-component="btn"');
  expect(tab.component('btn').source).toMatchObject({
    kind: 'copy',
    workbook: 'Other',
    tab: 'Kit',
  });
  expect(tab.component('btn').main?.frame).toBe('m1');
  expect(tab.libraryUpdates()).toEqual([]);
  const updated = tab.apply(
    { type: 'updateComponent', component: 'btn', description: 'Mine' },
    at(2),
  );
  tab.apply(updated.reverse, at(3));
  tab.apply(imported.reverse, at(4));
  expect(tab.components()).toEqual([]);
  expect(tab.frames()).toEqual([]);
});

test('[CANVAS-COMP-032] after unlinking, updateComponent succeeds and libraryLinks no longer lists it', () => {
  using lib = libraryTab();
  using tab = Canvas.create();
  tab.setLibraries([{ tab: 'lib', name: 'Kit', publication: published(lib) }]);
  tab.apply({ type: 'useLibraryComponent', library: 'lib', component: 'btn' }, at(1));
  tab.apply(
    { type: 'unlinkComponent', component: 'btn', main: { frame: 'm1', page: 'comp' } },
    at(2),
  );
  expect(tab.libraryLinks()).toEqual([]);
  expect(tab.frameHtml('m1')).toContain('data-uo-component="btn"');
  tab.apply({ type: 'updateComponent', component: 'btn', description: 'Forked' }, at(3));
  expect(tab.component('btn').description).toBe('Forked');
});

test('[CANVAS-COMP-012] deleting, restoring and the revisions read', () => {
  using lib = libraryTab();
  const deleted = lib.apply({ type: 'deleteComponent', component: 'card' }, at(2));
  expect(lib.components().map((c) => c.id)).toEqual(['btn']);
  expect(lib.components({ status: 'deleted' }).map((c) => c.id)).toEqual(['card']);
  lib.apply(deleted.reverse, at(3));
  expect(lib.components().map((c) => c.id)).toEqual(['btn', 'card']);
  lib.apply({ type: 'deleteComponent', component: 'card' }, at(4));
  lib.apply({ type: 'restoreComponent', component: 'card' }, at(5));
  expect(lib.components().map((c) => c.id)).toEqual(['btn', 'card']);
  expect(Array.isArray(lib.componentRevisions('btn', { full: true }))).toBe(true);
  expect(refusal(() => lib.componentRevisions('nope')).code).toBe('not_found');
});

test('[CANVAS-COMP-033] components, a deleted one, a link and a publication round-trip', () => {
  using lib = libraryTab();
  using tab = Canvas.create();
  tab.setLibraries([{ tab: 'lib', name: 'Kit', publication: published(lib) }]);
  tab.apply(
    [
      {
        type: 'importComponents',
        source: { workbook: 'Other', tab: 'Kit' },
        components: [snapshot('own', 'Badge', '<span>new</span>')],
        mains: { own: { frame: 'm1', page: 'comp' } },
      },
      { type: 'useLibraryComponent', library: 'lib', component: 'btn' },
      { type: 'publishLibrary' },
    ],
    at(1),
  );
  tab.apply({ type: 'deleteComponent', component: 'own' }, at(2));
  const json = tab.toJson();
  using back = Canvas.fromJson(json);
  expect(back.toJson()).toBe(json);
  expect(back.libraryLinks()).toEqual(tab.libraryLinks());
  expect(back.publication()).toEqual(tab.publication());
});

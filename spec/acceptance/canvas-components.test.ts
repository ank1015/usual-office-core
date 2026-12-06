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
    code: null,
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

const chip: Snapshot = {
  ...snapshot(
    'chip',
    'Chip',
    '<span class="chip"><b data-uo-prop="label">Chip</b></span>',
    '.chip { padding: 2px }',
  ),
  props: [{ name: 'label', kind: 'text' }],
};

/** A tab with Chip (main m-chip) and frame F holding `<main>` e4. */
function chipTab(): Canvas {
  const tab = Canvas.create();
  tab.apply(
    [
      {
        type: 'importComponents',
        source: { workbook: 'Kit', tab: 'UI' },
        components: [chip],
        mains: { chip: { frame: 'm-chip', page: 'comp' } },
      },
      { type: 'addFrame', id: 'F', page: 'p1', html: '<main></main>' },
    ],
    at(1),
  );
  return tab;
}

test('[CANVAS-COMP-020] insertInstance writes the instance with its props; one undo removes it', () => {
  using tab = chipTab();
  const inserted = tab.apply(
    {
      type: 'insertInstance',
      frame: 'F',
      component: 'chip',
      props: { label: 'New' },
      to: { element: 'e4', place: 'last' },
    },
    at(2),
  );
  const html = tab.frameHtml('F');
  expect(html).toContain('data-uo-instance="chip"');
  expect(html).toContain('data-uo-props="{&quot;label&quot;:&quot;New&quot;}"');
  expect(html).toContain('>New</b>');
  const record = inserted.changes.find((c) => c.kind === 'frame.html');
  expect(record?.elements?.added[0]).toBe('e5');
  tab.apply(inserted.reverse, at(3));
  expect(tab.frameHtml('F')).toBe('<main></main>');
  tab.apply({ type: 'deleteComponent', component: 'chip' }, at(4));
  expect(
    refusal(() => tab.apply({ type: 'insertInstance', frame: 'F', component: 'chip' }, at(5))).code,
  ).toBe('deleted');
});

test('[CANVAS-COMP-015] [CANVAS-COMP-019] a template change reaches every instance, locked frames too, in one batch', () => {
  using tab = chipTab();
  tab.apply(
    [
      { type: 'insertInstance', frame: 'F', component: 'chip' },
      { type: 'addFrame', id: 'G', page: 'comp', html: '<div></div>' },
      { type: 'insertInstance', frame: 'G', component: 'chip' },
      { type: 'updateFrame', frame: 'G', locked: true },
    ],
    at(2),
  );
  const before = { F: tab.frameHtml('F'), G: tab.frameHtml('G') };
  const updated = tab.apply(
    { type: 'updateComponent', component: 'chip', find: 'class="chip"', replace: 'class="tag"' },
    at(3),
  );
  expect(tab.frameHtml('F')).toContain('class="tag"');
  expect(tab.frameHtml('G')).toContain('class="tag"');
  const frames = updated.changes
    .filter((c) => c.kind === 'frame.html' && c.cause === 'component')
    .map((c) => c.frame);
  expect(frames).toEqual(expect.arrayContaining(['F', 'G']));
  tab.apply(updated.reverse, at(4));
  expect({ F: tab.frameHtml('F'), G: tab.frameHtml('G') }).toEqual(before);
});

test('[CANVAS-COMP-021] [CANVAS-COMP-022] changing and detaching instances', () => {
  using tab = chipTab();
  tab.apply(
    { type: 'insertInstance', frame: 'F', component: 'chip', props: { label: 'A' } },
    at(2),
  );
  const instance = 'e5';
  tab.apply(
    { type: 'changeInstances', frame: 'F', changes: [{ instance, props: { label: '' } }] },
    at(3),
  );
  expect(tab.frameHtml('F')).not.toContain('data-uo-props');
  expect(tab.frameHtml('F')).toContain('>Chip</b>');
  const detached = tab.apply({ type: 'detachAllInstances', component: 'chip' }, at(4));
  const html = tab.frameHtml('F');
  expect(html).not.toContain('data-uo-instance="chip"');
  expect(html).toMatch(/data-uo-detached-from="chip\.\d+"/);
  expect(html).toContain('data-uo-detached-css=');
  tab.apply(detached.reverse, at(5));
  expect(tab.frameHtml('F')).toContain('data-uo-instance="chip"');
  expect(
    refusal(() =>
      tab.apply(
        { type: 'changeInstances', frame: 'F', changes: [{ instance: 'e99', reset: true }] },
        at(6),
      ),
    ).code,
  ).toBe('not_found');
});

test('[CANVAS-COMP-015] [CANVAS-COMP-019] a CSS change writes no frame; find must occur once', () => {
  using tab = chipTab();
  tab.apply({ type: 'insertInstance', frame: 'F', component: 'chip' }, at(2));
  const source = tab.frameHtml('F');
  const restyled = tab.apply(
    { type: 'updateComponent', component: 'chip', css: '.chip { padding: 4px }' },
    at(3),
  );
  // The main holds the component's own CSS; no other frame's source changes.
  expect(restyled.changes.map((c) => [c.kind, c.frame])).toEqual([
    ['component.changed', undefined],
    ['frame.html', 'm-chip'],
  ]);
  expect(tab.frameHtml('F')).toBe(source);
  expect(tab.renderFrame('F').html).toContain('padding: 4px');
  expect(
    refusal(() =>
      tab.apply({ type: 'updateComponent', component: 'chip', find: 'b', replace: 'i' }, at(4)),
    ).code,
  ).toBe('invalid_value');
  const missing = refusal(() =>
    tab.apply(
      { type: 'updateComponent', component: 'chip', find: 'padding', replace: 'margin' },
      at(4),
    ),
  );
  expect(missing.code).toBe('not_found');
  expect(missing.message).toContain('CSS');
  const rev = tab.component('chip').rev;
  expect(
    refusal(() =>
      tab.apply(
        { type: 'updateComponent', component: 'chip', name: 'Pill', expectedRev: rev - 1 },
        at(4),
      ),
    ).code,
  ).toBe('conflict');
});

test('[CANVAS-COMP-013] rewriting with html keeps keys by place and carries bindings', () => {
  using tab = Canvas.create();
  tab.apply(
    [
      {
        type: 'importComponents',
        source: { workbook: 'Kit', tab: 'UI' },
        components: [
          {
            ...chip,
            template:
              '<span class="chip" data-uo-part="k1"><b data-uo-part="k2" data-uo-prop="label">Chip</b></span>',
          },
        ],
        mains: { chip: { frame: 'm-chip', page: 'comp' } },
      },
      { type: 'addFrame', id: 'F', page: 'p1', html: '<main></main>' },
    ],
    at(1),
  );
  tab.apply(
    { type: 'insertInstance', frame: 'F', component: 'chip', props: { label: 'A' } },
    at(2),
  );
  const updated = tab.apply(
    {
      type: 'updateComponent',
      component: 'chip',
      html: '<span class="chip"><b>Chip</b><i>*</i></span>',
    },
    at(3),
  );
  const view = tab.component('chip');
  expect(view.props.map((p) => p.name)).toEqual(['label']);
  expect(updated.issues.map((i) => i.code)).toContain('binding_carried');
  expect(tab.component('chip').template).toBe(
    '<span class="chip" data-uo-part="k1"><b data-uo-part="k2" data-uo-prop="label">Chip</b><i data-uo-part="k3">*</i></span>',
  );
  expect(tab.frameHtml('F')).toContain('<i data-uo-part="k3">*</i>');
  expect(tab.frameHtml('F')).toContain('>A</b>');
  expect(tab.frameHtml('m-chip')).toContain('<i data-uo-part="k3">*</i>');
});

test('[CANVAS-COMP-016] creating from an element marks the main in place, keyed, with inferred props', () => {
  using tab = Canvas.create();
  tab.apply(
    {
      type: 'addFrame',
      id: 'F',
      page: 'p1',
      html: '<style>.card { padding: 8px } .hero h1 { color: red }</style><div class="card"><h3>Plan</h3><p>Body</p></div>',
    },
    at(1),
  );
  const created = tab.apply(
    { type: 'createComponent', id: 'card', name: 'Card', from: { frame: 'F', element: 'e5' } },
    at(2),
  );
  expect(created.changes.map((c) => c.kind)).toContain('component.created');
  const html = tab.frameHtml('F');
  expect(html).toContain('<div class="card" data-uo-component="card" data-uo-part="k1">');
  expect(html).toContain('data-uo-prop="title"');
  const view = tab.component('card');
  expect(view.props.map((p) => p.name)).toEqual(['title', 'text']);
  expect(view.css).toContain('[data-uo-instance="card"]');
  expect(view.css).toContain('padding: 8px');
  expect(view.css).not.toContain('hero');
  expect(view.main).toEqual({ frame: 'F', element: 'e5' });
  tab.apply(created.reverse, at(3));
  expect(tab.components()).toEqual([]);
  expect(tab.frameHtml('F')).not.toContain('data-uo-component');
  tab.apply(
    {
      type: 'addFrame',
      id: 'G',
      page: 'p1',
      html: '<div data-uo-instance="x"><span>s</span></div>',
    },
    at(4),
  );
  expect(
    refusal(() =>
      tab.apply(
        { type: 'createComponent', id: 'c2', name: 'S', from: { frame: 'G', element: 'e5' } },
        at(5),
      ),
    ).code,
  ).toBe('invalid_value');
});

test('[CANVAS-COMP-017] creating from HTML makes the Components page and one frame', () => {
  using tab = Canvas.create();
  const created = tab.apply(
    {
      type: 'createComponent',
      id: 'tag',
      name: 'Tag',
      from: {
        html: '<span class="tag">New</span>',
        css: '.tag { color: red }',
        frame: 'm-tag',
        page: 'pc',
      },
    },
    at(1),
  );
  expect(created.changes.map((c) => c.kind)).toEqual(
    expect.arrayContaining(['component.created', 'frame.created']),
  );
  expect(tab.pages().map((p) => p.name)).toContain('Components');
  expect(tab.frame('m-tag')).toMatchObject({ page: 'pc', width: 480, height: 240 });
  expect(tab.frameHtml('m-tag')).toContain('data-uo-component="tag"');
  expect(tab.component('tag').template).toBe(
    '<span class="tag" data-uo-prop="tag" data-uo-part="k1">New</span>',
  );
  tab.apply(
    { type: 'insertInstance', frame: 'm-tag', component: 'tag', props: { tag: 'Hi' } },
    at(2),
  );
  expect(tab.frameHtml('m-tag')).toContain('>Hi</span>');
});

/** The id of the first element `selector` selects in a frame. */
function firstSelected(tab: Canvas, frame: string, selector: string): string {
  const id = tab.select(frame, selector).elements[0];
  if (id === undefined) throw new Error(`nothing selects ${selector} in ${frame}`);
  return id;
}

test('[CANVAS-COMP-002] [CANVAS-COMP-013] editing a main folds it in the same batch; instances follow; undo restores', () => {
  using tab = chipTab();
  tab.apply({ type: 'insertInstance', frame: 'F', component: 'chip' }, at(2));
  const rev = tab.component('chip').rev;
  const label = firstSelected(tab, 'm-chip', 'b');
  const edited = tab.apply(
    { type: 'setText', frame: 'm-chip', element: label, index: 0, text: 'Tag' },
    at(3),
  );
  expect(edited.changes.map((c) => c.kind)).toContain('component.changed');
  expect(tab.component('chip').rev).toBe(rev + 1);
  expect(tab.component('chip').template).toContain('>Tag</b>');
  expect(tab.frameHtml('F')).toContain('>Tag</b>');

  // An element added to the main is keyed and reaches the instance.
  const main = tab.component('chip').main?.element ?? '';
  const inserted = tab.apply(
    {
      type: 'insertElements',
      frame: 'm-chip',
      to: { element: main, place: 'last' },
      html: '<i>*</i>',
    },
    at(4),
  );
  expect(tab.component('chip').template).toMatch(/<i data-uo-part="k\d+">\*<\/i>/);
  expect(tab.frameHtml('F')).toMatch(/<i data-uo-part="k\d+">\*<\/i>/);

  tab.apply(inserted.reverse, at(5));
  tab.apply(edited.reverse, at(6));
  expect(tab.component('chip').rev).toBe(rev);
  expect(tab.component('chip').template).toContain('>Chip</b>');
  expect(tab.frameHtml('m-chip')).toContain('>Chip</b>');
  expect(tab.frameHtml('F')).toContain('>Chip</b>');
  expect(tab.frameHtml('F')).not.toContain('<i');
});

test('[CANVAS-COMP-002] removing the main reads main null; undo reads it back; a duplicate is an instance', () => {
  using tab = chipTab();
  const main = tab.component('chip').main?.element ?? '';
  const removed = tab.apply({ type: 'removeElements', frame: 'm-chip', elements: [main] }, at(2));
  expect(tab.component('chip').main).toBeNull();
  tab.apply(removed.reverse, at(3));
  expect(tab.component('chip').main).toEqual({ frame: 'm-chip', element: main });

  const duplicated = tab.apply(
    { type: 'duplicateElements', frame: 'm-chip', elements: [main] },
    at(4),
  );
  const html = tab.frameHtml('m-chip');
  expect(html.match(/data-uo-component="chip"/g)).toHaveLength(1);
  expect(html).toContain('data-uo-instance="chip"');
  expect(tab.component('chip').main).toEqual({ frame: 'm-chip', element: main });
  tab.apply(duplicated.reverse, at(5));
  expect(tab.frameHtml('m-chip')).not.toContain('data-uo-instance');
});

test('[CANVAS-COMP-011] an element edit inside an instance becomes an override', () => {
  using tab = chipTab();
  // Folded once, the template is keyed.
  tab.apply(
    {
      type: 'updateComponent',
      component: 'chip',
      html: '<span class="chip"><b data-uo-prop="label">Chip</b><i>*</i></span>',
    },
    at(2),
  );
  tab.apply({ type: 'insertInstance', frame: 'F', component: 'chip' }, at(2));
  const label = firstSelected(tab, 'F', 'b');
  const styled = tab.apply(
    { type: 'setStyle', frame: 'F', element: label, styles: { color: 'red' } },
    at(3),
  );
  const html = tab.frameHtml('F');
  expect(html).toContain('data-uo-overrides=');
  expect(html).toContain('color');
  expect(tab.component('chip').template).not.toContain('color');
  tab.apply(styled.reverse, at(4));
  expect(tab.frameHtml('F')).not.toContain('data-uo-overrides');
});

test('[CANVAS-COMP-025] updateComponent refuses a template that nests the component', () => {
  using tab = chipTab();
  const refused = refusal(() =>
    tab.apply(
      {
        type: 'updateComponent',
        component: 'chip',
        html: '<span class="chip"><uo-use component="chip"></uo-use></span>',
      },
      at(2),
    ),
  );
  expect(refused.code).toBe('nesting');
  expect(tab.component('chip').template).not.toContain('uo-use');
});

test('[CANVAS-COMP-019] [CANVAS-COMP-023] the component is found once: other case, and a rename with css', () => {
  using tab = chipTab();
  tab.apply({ type: 'updateComponent', component: 'CHIP', css: '.chip { margin: 1px }' }, at(2));
  expect(tab.component('chip').rawCss).toContain('margin');
  const renamed = tab.apply(
    { type: 'updateComponent', component: 'Chip', name: 'Tile', css: '.chip { margin: 2px }' },
    at(3),
  );
  expect(tab.component('chip').name).toBe('Tile');
  expect(tab.component('chip').rawCss).toContain('2px');
  tab.apply(renamed.reverse, at(4));
  expect(tab.component('chip').name).toBe('Chip');
  expect(tab.component('chip').rawCss).toContain('1px');
});

test('[CANVAS-COMP-014] a </style> in component CSS, in any case, stays inside its style element', () => {
  using tab = chipTab();
  tab.apply({ type: 'insertInstance', frame: 'F', component: 'chip' }, at(2));
  tab.apply(
    {
      type: 'updateComponent',
      component: 'chip',
      css: '.chip::after { content: "</StYlE><b id=x>escaped" }',
    },
    at(3),
  );
  for (const html of [tab.frameHtml('m-chip'), tab.renderFrame('F').html]) {
    const lower = html.toLowerCase();
    expect(lower.split('</style').length).toBe(lower.split('<style').length);
  }
});

test('[CANVAS-COMP-010] <uo-use /> is complete; an unclosed one is taken as empty', () => {
  using tab = chipTab();
  tab.apply(
    {
      type: 'insertElements',
      frame: 'F',
      to: { element: 'e4', place: 'last' },
      html: '<uo-use component="chip" label="A" /><p>after</p>',
    },
    at(2),
  );
  expect(tab.frameHtml('F')).toMatch(/<\/span><p>after<\/p><\/main>$/);
  const unclosed = tab.apply(
    {
      type: 'insertElements',
      frame: 'F',
      to: { element: 'e4', place: 'last' },
      html: '<uo-use component="chip" label="B"><p>next</p>',
    },
    at(3),
  );
  expect(unclosed.issues.map((i) => i.code)).toContain('unclosed_use');
  expect(tab.frameHtml('F')).toMatch(/>B<\/b><\/span><p>next<\/p><\/main>$/);
});

test('[CANVAS-COMP-029] writing a <uo-use> of a library component adopts it; a pasted library main is an instance', () => {
  using lib = libraryTab();
  using tab = Canvas.create();
  tab.setLibraries([{ tab: 'lib', name: 'Kit', publication: published(lib) }]);
  tab.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<main></main>' }, at(1));
  const written = tab.apply(
    {
      type: 'insertElements',
      frame: 'F',
      to: { element: 'e4', place: 'last' },
      html: '<uo-use component="Card"></uo-use>',
    },
    at(2),
  );
  expect(tab.components().map((c) => c.id)).toEqual(['btn', 'card']);
  expect(tab.frameHtml('F')).toContain('data-uo-instance="card"');
  tab.apply(written.reverse, at(3));
  expect(tab.components()).toEqual([]);

  tab.apply({ type: 'useLibraryComponent', library: 'lib', component: 'btn' }, at(4));
  tab.apply(
    {
      type: 'insertElements',
      frame: 'F',
      to: { element: 'e4', place: 'last' },
      html: '<button class="btn" data-uo-component="btn">Go</button>',
    },
    at(5),
  );
  expect(tab.frameHtml('F')).toContain('data-uo-instance="btn"');
  expect(tab.frameHtml('F')).not.toContain('data-uo-component');
  expect(tab.component('btn').main).toBeNull();
});

test('[CANVAS-COMP-017] a main for a new page goes on the Components page when there is one', () => {
  using tab = chipTab();
  tab.apply(
    {
      type: 'createComponent',
      id: 'tag',
      name: 'Tag',
      from: { html: '<span class="tag">New</span>', frame: 'm-tag', page: 'other' },
    },
    at(2),
  );
  expect(tab.frame('m-tag').page).toBe('comp');
  expect(tab.pages().filter((p) => p.name === 'Components')).toHaveLength(1);
});

test('[CANVAS-COMP-011] [CANVAS-COMP-031] an unkeyed snapshot is keyed on import, so an instance edit becomes an override', () => {
  using tab = chipTab();
  expect(tab.component('chip').template).toBe(
    '<span class="chip" data-uo-part="k1"><b data-uo-prop="label" data-uo-part="k2">Chip</b></span>',
  );
  tab.apply({ type: 'insertInstance', frame: 'F', component: 'chip' }, at(2));
  const label = firstSelected(tab, 'F', 'b');
  tab.apply({ type: 'setStyle', frame: 'F', element: label, styles: { color: 'red' } }, at(3));
  expect(tab.frameHtml('F')).toContain('data-uo-overrides=');
  expect(tab.frameHtml('F')).toContain('color: red');
});

test('[CANVAS-COMP-027] componentUsages, instances, a two-cell preview and candidates', () => {
  using tab = chipTab();
  tab.apply(
    [
      { type: 'insertInstance', frame: 'F', component: 'chip' },
      { type: 'insertInstance', frame: 'F', component: 'chip' },
      { type: 'addFrame', id: 'G', page: 'p1', html: '<main></main>' },
      { type: 'insertInstance', frame: 'G', component: 'chip', props: { label: 'G' } },
    ],
    at(2),
  );
  const usages = tab.componentUsages('chip');
  expect(usages).toHaveLength(3);
  expect(new Set(usages.map((u) => u.frame))).toEqual(new Set(['F', 'G']));
  expect(tab.components()[0]?.usage).toEqual({ instances: 3, frames: 2 });
  const inG = tab.instances('G');
  expect(inG).toHaveLength(1);
  expect(inG[0]).toMatchObject({ component: 'chip', nested: false, deleted: false });
  expect(inG[0]?.props).toEqual({ label: 'G' });
  expect(refusal(() => tab.componentUsages('nope')).code).toBe('not_found');

  const one = tab.componentPreview('chip');
  expect(one.match(/data-uo-cell=/g)).toHaveLength(1);
  const two = tab.componentPreview('chip', { props: { label: ['Primary', 'Ghost'] } });
  expect(two.match(/data-uo-cell=/g)).toHaveLength(2);
  expect(two).toContain('uo:preview-size');

  using cards = Canvas.create();
  const page = cards.pages()[0]?.id ?? 'p1';
  const shape = '<div class="card"><h2>Title</h2><p>Text</p></div>';
  cards.apply(
    [
      { type: 'addFrame', id: 'a', page, html: `<main>${shape}</main>` },
      { type: 'addFrame', id: 'b', page, html: `<main><nav></nav>${shape}</main>` },
    ],
    at(1),
  );
  const [top] = cards.componentCandidates();
  expect(top).toMatchObject({ suggestedName: 'Card', occurrences: 2, frames: 2 });
});

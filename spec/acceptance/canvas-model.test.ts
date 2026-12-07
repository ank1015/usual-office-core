// spec/canvas/model.md through the engine's TypeScript interface.
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context, type Op } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });

function png(width: number, height: number): Uint8Array {
  const bytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d];
  bytes.push(...[...'IHDR'].map((c) => c.charCodeAt(0)));
  for (const n of [width, height]) bytes.push(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  bytes.push(8, 6, 0, 0, 0, 0, 0, 0, 0);
  return Uint8Array.from(bytes);
}

function refusal(fn: () => unknown): CoreError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return error as CoreError;
  }
  throw new Error('expected a refusal');
}

test('[CANVAS-MODEL-001] a new canvas has one page and no frames', () => {
  using canvas = Canvas.create();
  expect(canvas.pages()).toMatchObject([{ id: 'p1', name: 'Page 1', frameCount: 0 }]);
  expect(canvas.frames()).toEqual([]);
  expect(canvas.revision()).toBe(0);
  expect(refusal(() => canvas.apply({ type: 'addFrame', id: 'p1', page: 'p1' }, at(1))).code).toBe(
    'duplicate_id',
  );
});

test('[CANVAS-MODEL-002] the native file round-trips, with asset bytes inside or beside it', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addPage', id: 'p2', name: 'Second' },
      { type: 'addFrame', id: 'f1', page: 'p1', html: '<DIV  class=x>one</DIV >', rotation: 30 },
      { type: 'addGuide', id: 'g1', page: 'p2', axis: 'vertical', at: 10 },
      { type: 'addAsset', id: 'img', name: 'a.png', mime: 'image/png', bytes: png(300, 200) },
    ],
    at(1),
  );
  const json = canvas.toJson();
  using back = Canvas.fromJson(json);
  expect(back.toJson()).toBe(json);
  expect(back.frameHtml('f1')).toBe('<DIV  class=x>one</DIV >');
  expect(JSON.parse(json)).toMatchObject({ format: 'usual-office/canvas', version: 1 });

  const without = canvas.toJson({ assetData: false });
  expect(JSON.parse(without).assets[0].data).toBeUndefined();
  expect(refusal(() => Canvas.fromJson(without)).code).toBe('invalid_file');
  using beside = Canvas.fromJson(without, new Map([['img', png(300, 200)]]));
  expect(beside.assetBytes('img')).toEqual(png(300, 200));
  expect(beside.toJson()).toBe(json);

  expect(refusal(() => Canvas.fromJson('{"format":"usual-office/canvas","version":2}')).code).toBe(
    'invalid_file',
  );
});

test('[CANVAS-MODEL-003] pages: default names, unique names, the last page stays', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addPage', id: 'a' },
      { type: 'addPage', id: 'b' },
      { type: 'addPage', id: 'c' },
    ],
    at(1),
  );
  expect(canvas.pages().map((p) => p.name)).toEqual(['Page 1', 'Page 2', 'Page 3', 'Page 4']);
  expect(
    refusal(() => canvas.apply({ type: 'renamePage', page: 'a', name: 'page 1' }, at(2))).code,
  ).toBe('duplicate_name');
  canvas.apply(
    ['a', 'b', 'c'].map((page): Op => ({ type: 'deletePage', page })),
    at(3),
  );
  expect(refusal(() => canvas.apply({ type: 'deletePage', page: 'p1' }, at(4))).code).toBe(
    'last_page',
  );
});

test('[CANVAS-MODEL-008] frames are placed to the right of the last one', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addFrame', id: 'a', page: 'p1' },
      { type: 'addFrame', id: 'b', page: 'p1' },
    ],
    at(1),
  );
  expect(canvas.frames().map((f) => [f.name, f.x, f.y, f.width, f.height, f.order])).toEqual([
    ['Frame 1', 120, 120, 640, 480, 0],
    ['Frame 2', 840, 120, 640, 480, 1],
  ]);
});

test('[CANVAS-MODEL-009] a change and its reverse', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'f1', page: 'p1' }, at(1));
  const applied = canvas.apply({ type: 'updateFrame', frame: 'f1', x: 40, width: 10 }, at(2));
  expect(applied.changes).toMatchObject([{ kind: 'frame.meta', fields: ['x', 'width'] }]);
  expect(canvas.frame('f1')).toMatchObject({ x: 40, width: 10, revision: 2 });
  canvas.apply(applied.reverse, at(3));
  expect(canvas.frame('f1')).toMatchObject({ x: 120, width: 640, revision: 3 });
});

test('[CANVAS-MODEL-011] a deleted frame comes back with its versions', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'f1', page: 'p1', html: '<p>a</p>' }, at(1));
  canvas.apply({ type: 'setDocument', frame: 'f1', html: '<p>b</p>' }, at(2));
  const deleted = canvas.apply({ type: 'deleteFrame', frame: 'f1' }, at(3));
  canvas.apply(deleted.reverse, at(4));
  expect(canvas.frameHtml('f1')).toBe('<p>b</p>');
  expect(canvas.versionHtml('f1', 'v1')).toBe('<p>a</p>');
});

test('[CANVAS-MODEL-013] stacking order', () => {
  using canvas = Canvas.create();
  canvas.apply(
    ['a', 'b', 'c', 'd'].map((id): Op => ({ type: 'addFrame', id, page: 'p1' })),
    at(1),
  );
  const applied = canvas.apply(
    { type: 'restackFrames', frames: ['a', 'c'], move: 'forward' },
    at(2),
  );
  expect(canvas.frames().map((f) => f.id)).toEqual(['b', 'a', 'd', 'c']);
  canvas.apply(applied.reverse, at(3));
  expect(canvas.frames().map((f) => f.id)).toEqual(['a', 'b', 'c', 'd']);
});

test('[CANVAS-MODEL-016] assets cross as Uint8Array, and come back in a reverse', () => {
  using canvas = Canvas.create();
  const added = canvas.apply(
    { type: 'addAsset', id: 'a1', name: 'a.png', mime: 'image/png', bytes: png(3, 2) },
    at(1),
  );
  expect(added.changes.map((c) => c.kind)).toEqual(['asset.created']);
  expect(canvas.assets()).toMatchObject([{ id: 'a1', width: 3, height: 2 }]);
  canvas.apply({ type: 'addFrame', id: 'f1', page: 'p1', html: '<img src="asset:a1">' }, at(2));
  const inUse = refusal(() => canvas.apply({ type: 'removeAsset', asset: 'a1' }, at(3)));
  expect(inUse.code).toBe('asset_in_use');
  expect(canvas.assetUses('a1').frames).toEqual(['f1']);
  canvas.apply({ type: 'deleteFrame', frame: 'f1' }, at(4));
  const removed = canvas.apply({ type: 'removeAsset', asset: 'a1' }, at(5));
  canvas.apply(removed.reverse, at(6));
  expect(canvas.assetBytes('a1')).toEqual(png(3, 2));
  expect(
    refusal(() =>
      canvas.apply(
        { type: 'addAsset', id: 'a2', name: 'b.png', mime: 'image/jpeg', bytes: png(1, 1) },
        at(7),
      ),
    ).code,
  ).toBe('invalid_value');
});

test('[CANVAS-MODEL-017] fonts are assets with a face', () => {
  using canvas = Canvas.create();
  const face = { family: 'Inter', weight: '400', style: 'normal' } as const;
  const bytes = new TextEncoder().encode('wOF2....');
  canvas.apply(
    { type: 'addAsset', id: 'i', name: 'i.woff2', mime: 'font/woff2', bytes, font: face },
    at(1),
  );
  expect(canvas.fonts()).toMatchObject([{ family: 'Inter' }]);
  const duplicate = { type: 'addAsset', id: 'j', name: 'j.woff2', mime: 'font/woff2', bytes };
  expect(refusal(() => canvas.apply({ ...duplicate, font: face } as Op, at(2))).code).toBe(
    'duplicate_font',
  );
});

test('[CANVAS-MODEL-018] [CANVAS-MODEL-019] versions are saved and restored', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'f1', page: 'p1', html: '<p>one</p>' }, at(1));
  canvas.apply({ type: 'setDocument', frame: 'f1', html: '<p>two</p>' }, at(2));
  expect(canvas.versions('f1')).toMatchObject([{ id: 'v1', reason: 'replace', savedAt: 2 }]);
  const restored = canvas.apply({ type: 'restoreVersion', frame: 'f1', version: 'v1' }, at(3));
  expect(canvas.frameHtml('f1')).toBe('<p>one</p>');
  canvas.apply(restored.reverse, at(4));
  expect(canvas.frameHtml('f1')).toBe('<p>two</p>');
});

test('[CANVAS-MODEL-021] reading order', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addFrame', id: 'a', page: 'p1', x: 300, y: 0, height: 100 },
      { type: 'addFrame', id: 'b', page: 'p1', x: 0, y: 40 },
      { type: 'addFrame', id: 'h', page: 'p1', x: 0, y: 900, hidden: true },
    ],
    at(1),
  );
  expect(canvas.readingOrder('p1')).toEqual(['b', 'a']);
  expect(canvas.readingOrder('p1', { hidden: true })).toEqual(['b', 'a', 'h']);
});

test('[CANVAS-PROTO-009] [CANVAS-PROTO-011] flow starts and the prototype read', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        x: 0,
        y: 0,
        html: '<button id="go" data-uo-on="click" data-uo-action="navigate:f2">Go</button><a data-uo-on="click" data-uo-action="navigate:gone">x</a>',
      },
      { type: 'addFrame', id: 'f2', page: 'p1', x: 500, y: 0, html: '<p>Two</p>' },
    ],
    at(1),
  );
  expect(canvas.flowStart('p1')).toMatchObject({ frame: 'f1', explicit: false });
  const set = canvas.apply({ type: 'setFlowStart', page: 'p1', frame: 'f2' }, at(2));
  expect(set.changes.map((c) => c.kind)).toEqual(['flow.changed']);
  expect(canvas.flowStart('p1')).toMatchObject({ frame: 'f2', explicit: true });
  canvas.apply(set.reverse, at(3));
  expect(canvas.flowStart('p1')).toMatchObject({ frame: 'f1', explicit: false });

  const prototype = canvas.prototype();
  expect(prototype.pages).toMatchObject([
    { id: 'p1', name: 'Page 1', start: 'f1', explicit: false },
  ]);
  expect(prototype.interactions).toHaveLength(2);
  expect(prototype.interactions[0]).toMatchObject({ frame: 'f1', label: '#go', target: 'f2' });
  expect(prototype.interactions[1]?.problem).toBe('target frame gone does not exist');
  const element = prototype.interactions[0]?.element ?? '';
  expect(canvas.interactions('f1', element)).toHaveLength(1);
});

test('[CANVAS-IO-018] setStorybookSource adds or replaces a source, reverses exactly and round-trips', () => {
  using canvas = Canvas.create();
  // A source names components the canvas has.
  canvas.apply(
    {
      type: 'createComponent',
      id: 'button',
      name: 'Button',
      from: { html: '<button>B</button>', css: '', frame: 'fb', page: 'pc' },
    } as Op,
    at(0),
  );
  const record = {
    type: 'setStorybookSource',
    id: 'sb1',
    folder: 'storybook-static',
    importedAt: 1000,
    components: [
      {
        title: 'Example/Button',
        story: 'example-button--primary',
        component: 'button',
        hash: 'h1',
      },
    ],
    tokens: [],
  } satisfies Op;
  const before = canvas.toJson();
  const added = canvas.apply(record, at(1));
  expect(added.changes.some((c) => c.kind === 'canvas.changed' && c.id === 'sb1')).toBe(true);
  const file = canvas.toJson();
  expect(JSON.parse(file).storybook.sources).toHaveLength(1);
  using reopened = Canvas.fromJson(file);
  expect(JSON.parse(reopened.toJson()).storybook).toEqual(JSON.parse(file).storybook);
  const replaced = canvas.apply({ ...record, importedAt: 2000, components: [] }, at(2));
  expect(JSON.parse(canvas.toJson()).storybook.sources).toHaveLength(1);
  canvas.apply(replaced.reverse, at(3));
  expect(JSON.parse(canvas.toJson()).storybook).toEqual(JSON.parse(file).storybook);
  canvas.apply(added.reverse, at(4));
  expect(JSON.parse(canvas.toJson()).storybook).toEqual(JSON.parse(before).storybook);
  canvas.apply({ type: 'addPage', id: 'pg' }, at(5));
  expect(refusal(() => canvas.apply({ ...record, id: 'pg' }, at(6))).code).toBe('duplicate_id');
});

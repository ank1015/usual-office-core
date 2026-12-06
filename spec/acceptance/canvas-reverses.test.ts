// Reverses applied across authors and from outside (spec/canvas/agents.md): each is correct or
// refused, never a corruption; engine-made operations pass the checks every write passes; units,
// the TypeScript boundary and the file.
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context, type Op } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const bob = { id: 'u2', kind: 'person', name: 'Bob' } as const;
const by = (author: Context['author'], at: number, ifRevision?: Record<string, number>) =>
  ifRevision === undefined ? { author, at } : { author, at, ifRevision };

function refusal(fn: () => unknown): CoreError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return error as CoreError;
  }
  throw new Error('expected a refusal');
}

const base64 = `data:image/png;base64,iVBORw0KGgo${'A'.repeat(300)}`;

test('[CANVAS-AGENT-004] a token rename undone after the region changed is refused, not corrupted', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createToken', id: 't1', name: '--brand', kind: 'color', value: '#0055ff' },
      {
        type: 'addFrame',
        id: 'F',
        page: 'p1',
        html: '<div style="color: var(--brand)">x</div>',
      },
    ],
    by(ana, 1),
  );
  const renamed = canvas.apply({ type: 'setToken', token: 't1', name: '--ink' }, by(ana, 2));
  canvas.apply(
    { type: 'setStyle', frame: 'F', element: 'e4', styles: { color: 'red' } },
    by(bob, 3),
  );
  const source = canvas.frameHtml('F');
  expect(refusal(() => canvas.apply(renamed.reverse, by(ana, 4))).code).toBe('conflict');
  expect(canvas.frameHtml('F')).toBe(source);
});

test('[CANVAS-AGENT-019] a stream chunk is taken off only while the frame ends with it', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '' }, by(ana, 1));
  canvas.apply({ type: 'beginStream', frame: 'F', chunk: '<p>one</p>' }, by(ana, 2));
  const first = canvas.apply({ type: 'appendStream', frame: 'F', chunk: '<p>two</p>' }, by(ana, 3));
  canvas.apply({ type: 'appendStream', frame: 'F', chunk: '<p>three</p>' }, by(ana, 4));
  expect(refusal(() => canvas.apply(first.reverse, by(ana, 5))).code).toBe('conflict');
  expect(canvas.frameHtml('F')).toBe('<p>one</p><p>two</p><p>three</p>');
});

test('[CANVAS-COMMENT-004] undoing a reply removes only it; a later reply survives', () => {
  using canvas = Canvas.create();
  canvas.apply(
    { type: 'addComment', id: 'c1', anchor: { kind: 'page', page: 'p1', x: 0, y: 0 }, text: 'Hi' },
    by(ana, 1),
  );
  const reply = canvas.apply(
    { type: 'replyComment', comment: 'c1', id: 'r1', text: 'Mine' },
    by(ana, 2),
  );
  canvas.apply({ type: 'replyComment', comment: 'c1', id: 'r2', text: 'Bob here' }, by(bob, 3));
  canvas.apply(reply.reverse, by(ana, 4));
  expect(canvas.comment('c1').messages.map((m) => m.id)).toEqual(['c1', 'r2']);
});

test('[CANVAS-COMMENT-004] an edit undone after another edit is refused; a delete undone restores only it', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      {
        type: 'addComment',
        id: 'c1',
        anchor: { kind: 'page', page: 'p1', x: 0, y: 0 },
        text: 'One',
      },
      { type: 'replyComment', comment: 'c1', id: 'r1', text: 'Two' },
    ],
    by(ana, 1),
  );
  const edited = canvas.apply({ type: 'editComment', comment: 'c1', text: 'Uno' }, by(ana, 2));
  canvas.apply({ type: 'editComment', comment: 'c1', text: 'Eins' }, by(bob, 3));
  expect(refusal(() => canvas.apply(edited.reverse, by(ana, 4))).code).toBe('conflict');
  expect(canvas.comment('c1').messages[0]?.text).toBe('Eins');
  const deleted = canvas.apply({ type: 'deleteComment', comment: 'r1' }, by(ana, 5));
  canvas.apply({ type: 'replyComment', comment: 'c1', id: 'r3', text: 'Three' }, by(bob, 6));
  canvas.apply(deleted.reverse, by(ana, 7));
  expect(canvas.comment('c1').messages.map((m) => m.id)).toEqual(['c1', 'r1', 'r3']);
  expect(
    refusal(() =>
      canvas.apply({ type: 'replyComment', comment: 'r9', id: 'r4', text: 'x' }, by(ana, 8)),
    ).message,
  ).toContain('comment');
});

test('[CANVAS-AGENT-021] restoring operations from outside meet the inline-data rule and locks', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createToken', id: 't1', name: '--brand', kind: 'color', value: '#0055ff' },
      {
        type: 'addFrame',
        id: 'F',
        page: 'p1',
        html: '<p style="color: var(--brand)">a</p><p>b</p>',
      },
    ],
    by(ana, 1),
  );
  // The unguarded restore is the engine's own.
  expect(
    refusal(() =>
      canvas.apply({ type: 'restoreHtml', frame: 'F', edits: [], ids: [] } as never, by(ana, 2)),
    ).code,
  ).toBe('invalid_value');
  const written = canvas.apply(
    { type: 'setText', frame: 'F', element: 'e5', index: 0, text: 'c' },
    by(ana, 2),
  );
  const region = written.reverse[0] as Extract<Op, { type: 'restoreRegion' }>;
  expect(region.type).toBe('restoreRegion');
  const tampered = { ...region, edit: { ...region.edit, text: `<img src="${base64}">` } };
  expect(refusal(() => canvas.apply(tampered, by(ana, 3))).code).toBe('inline_data');
  expect(
    refusal(() =>
      canvas.apply(
        {
          type: 'setDocument',
          frame: 'F',
          html: `<img src="${base64}">`,
          ids: ['e1', 'e2', 'e3', 'e4'],
        },
        by(ana, 3),
      ),
    ).code,
  ).toBe('inline_data');
  const renamed = canvas.apply({ type: 'setToken', token: 't1', name: '--ink' }, by(ana, 4));
  const restore = renamed.reverse.find((op) => op.type === 'restoreSource') as Extract<
    Op,
    { type: 'restoreSource' }
  >;
  canvas.apply({ type: 'updateFrame', frame: 'F', locked: true }, by(ana, 5));
  expect(refusal(() => canvas.apply(region, by(ana, 6))).code).toBe('locked');
  expect(
    refusal(() => canvas.apply({ type: 'truncateSource', frame: 'F', chunk: '</p>' }, by(ana, 6)))
      .code,
  ).toBe('locked');
  expect(refusal(() => canvas.apply({ ...restore, cause: 'stream' }, by(ana, 6))).code).toBe(
    'invalid_value',
  );
  expect(
    refusal(() =>
      canvas.apply(
        {
          ...restore,
          restore: { type: 'restoreHtml', frame: 'F', edits: [], ids: [] } as never,
        },
        by(ana, 6),
      ),
    ).code,
  ).toBe('invalid_value');
  // A consequential cause reaches a locked frame when its guard holds.
  canvas.apply(renamed.reverse, by(ana, 7));
  expect(canvas.frameHtml('F')).toBe('<p style="color: var(--brand)">a</p><p>c</p>');
});

test('[CANVAS-AGENT-001] a frame put back is last changed by whoever put it back', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<p>a</p>' }, by(ana, 1));
  const deleted = canvas.apply({ type: 'deleteFrame', frame: 'F' }, by(ana, 2));
  canvas.apply(deleted.reverse, by(bob, 3));
  expect(canvas.frame('F')).toMatchObject({ createdBy: ana, updatedBy: bob, updatedAt: 3 });
});

test('[CANVAS-AGENT-006] a rollback ignores the batches’ ifRevision, and nested units keep each context', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<p>a</p>' }, by(ana, 1));
  canvas.beginUnit();
  canvas.beginUnit();
  canvas.apply(
    { type: 'setText', frame: 'F', element: 'e4', index: 0, text: 'b' },
    by(ana, 2, { F: 1 }),
  );
  canvas.commitUnit();
  canvas.apply(
    { type: 'setText', frame: 'F', element: 'e4', index: 0, text: 'c' },
    by(bob, 3, { F: 2 }),
  );
  canvas.rollbackUnit();
  expect(canvas.frameHtml('F')).toBe('<p>a</p>');
});

test('[CANVAS-AGENT-006] a rollback that reopens a stream reopens the frame’s stream too', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '' }, by(ana, 1));
  canvas.apply({ type: 'beginStream', frame: 'F', chunk: '<p>a</p>' }, by(ana, 2));
  canvas.beginUnit();
  canvas.apply({ type: 'endStream', frame: 'F' }, by(ana, 3));
  canvas.rollbackUnit();
  expect(canvas.streams().map((s) => s.frame)).toEqual(['F']);
  canvas.apply({ type: 'appendStream', frame: 'F', chunk: '<p>b</p>' }, by(ana, 4));
  canvas.apply({ type: 'endStream', frame: 'F' }, by(ana, 5));
  expect(canvas.frameHtml('F')).toBe('<p>a</p><p>b</p>');
});

test('[CANVAS-AGENT-018] closing another author’s idle stream adds no chunk', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '' }, by(ana, 1));
  canvas.apply({ type: 'beginStream', frame: 'F', chunk: '<p>a</p>' }, by(ana, 2));
  expect(
    refusal(() =>
      canvas.apply({ type: 'endStream', frame: 'F', ifLastAt: 2, chunk: '<p>b</p>' }, by(bob, 9)),
    ).code,
  ).toBe('conflict');
  canvas.apply({ type: 'endStream', frame: 'F', ifLastAt: 2 }, by(bob, 9));
  expect(canvas.frameHtml('F')).toBe('<p>a</p>');
});

test('[CANVAS-AGENT-003] a batch that changes nothing net moves no revision', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', x: 10 }, by(ana, 1));
  const revision = canvas.revision();
  const applied = canvas.apply(
    [
      { type: 'updateFrame', frame: 'F', x: 50 },
      { type: 'updateFrame', frame: 'F', x: 10 },
    ],
    by(ana, 2),
  );
  expect(applied.changes).toEqual([]);
  expect(canvas.revision()).toBe(revision);
  expect(canvas.frame('F').revision).toBe(1);
});

test('[CANVAS-MODEL-002] an undefined property is left out, never sent as null', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', rotation: 30 }, by(ana, 1));
  canvas.apply({ type: 'updateFrame', frame: 'F', rotation: undefined, x: 5 }, by(ana, 2));
  expect(canvas.frame('F')).toMatchObject({ rotation: 30, x: 5 });
});

test('[CANVAS-AGENT-007] check gives ok: false for an operation it cannot read', () => {
  using canvas = Canvas.create();
  const checked = canvas.check({ type: 'noSuchOperation' } as never, by(ana, 1));
  expect(checked).toMatchObject({ ok: false, code: 'invalid_value' });
});

test('[CANVAS-MODEL-016] asset bytes in a reverse cross as a Uint8Array', () => {
  using canvas = Canvas.create();
  const png = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0,
    1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0,
  ]);
  canvas.apply(
    { type: 'addAsset', id: 'a1', name: 'a.png', mime: 'image/png', bytes: png },
    by(ana, 1),
  );
  const removed = canvas.apply({ type: 'removeAsset', asset: 'a1' }, by(ana, 2));
  const add = removed.reverse.find((op) => op.type === 'addAsset');
  expect(add?.type === 'addAsset' && add.bytes).toEqual(png);
  canvas.apply(removed.reverse, by(ana, 3));
  expect(canvas.assetBytes('a1')).toEqual(png);
});

test('[CANVAS-MODEL-002] a file that would not be written back the same is refused', () => {
  using canvas = Canvas.create();
  canvas.apply(
    { type: 'addComment', id: 'c1', anchor: { kind: 'page', page: 'p1', x: 0, y: 0 }, text: 'Hi' },
    by(ana, 1),
  );
  const file = JSON.parse(canvas.toJson()) as Record<string, unknown> & {
    comments: [{ messages: [{ text: string }] }];
  };
  const long = structuredClone(file);
  long.comments[0].messages[0].text = 'x'.repeat(20_000);
  expect(refusal(() => Canvas.fromJson(JSON.stringify(long))).code).toBe('invalid_file');
  const unknown = { ...structuredClone(file), extra: 1 };
  expect(refusal(() => Canvas.fromJson(JSON.stringify(unknown))).code).toBe('invalid_file');
  using again = Canvas.fromJson(JSON.stringify(file));
  expect(again.toJson()).toBe(canvas.toJson());
});

// Interleaved authors through wasm: Ana's undo after Bob's write gives the logical result or a
// conflict, never a corrupted frame.

test('[CANVAS-AGENT-004] an attribute edit undone after another author’s attribute edits', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<p>a</p><p>b</p>' }, by(ana, 1));
  const first = canvas.apply(
    { type: 'setAttribute', frame: 'F', element: 'e4', name: 'title', value: 'Ana' },
    by(ana, 2),
  );
  const second = canvas.apply(
    { type: 'setAttribute', frame: 'F', element: 'e5', name: 'title', value: 'Ana' },
    by(ana, 3),
  );
  canvas.apply(
    { type: 'setAttribute', frame: 'F', element: 'e4', name: 'lang', value: 'en' },
    by(bob, 4),
  );
  canvas.apply(
    { type: 'setAttribute', frame: 'F', element: 'e5', name: 'title', value: 'Bob' },
    by(bob, 5),
  );
  canvas.apply(first.reverse, by(ana, 6));
  expect(refusal(() => canvas.apply(second.reverse, by(ana, 7))).code).toBe('conflict');
  expect(canvas.frameHtml('F')).toBe('<p lang="en">a</p><p title="Bob">b</p>');
});

test('[CANVAS-AGENT-004] a structural edit undone after another author’s edits', () => {
  using canvas = Canvas.create();
  canvas.apply(
    { type: 'addFrame', id: 'F', page: 'p1', html: '<div><p>a</p></div><p>b</p>' },
    by(ana, 1),
  );
  const inserted = canvas.apply(
    {
      type: 'insertElements',
      frame: 'F',
      to: { element: 'e4', place: 'last' },
      html: '<p>Ana</p>',
    },
    by(ana, 2),
  );
  canvas.apply({ type: 'setText', frame: 'F', element: 'e6', index: 0, text: 'Bob' }, by(bob, 3));
  canvas.apply(inserted.reverse, by(ana, 4));
  expect(canvas.frameHtml('F')).toBe('<div><p>a</p></div><p>Bob</p>');
  // Bob writes inside what Ana inserted: her undo is refused.
  const again = canvas.apply(
    {
      type: 'insertElements',
      frame: 'F',
      to: { element: 'e4', place: 'last' },
      html: '<p>Ana</p>',
    },
    by(ana, 5),
  );
  const made = canvas.frameHtml('F');
  const inside = again.changes.flatMap((c) => c.elements?.added ?? [])[0];
  canvas.apply(
    { type: 'setText', frame: 'F', element: inside ?? '', index: 0, text: 'Bob' },
    by(bob, 6),
  );
  const before = canvas.frameHtml('F');
  expect(before).not.toBe(made);
  expect(refusal(() => canvas.apply(again.reverse, by(ana, 7))).code).toBe('conflict');
  expect(canvas.frameHtml('F')).toBe(before);
});

test('[CANVAS-AGENT-004] a token rename undone after another author’s edit elsewhere in the frame', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createToken', id: 't1', name: '--brand', kind: 'color', value: '#0055ff' },
      {
        type: 'addFrame',
        id: 'F',
        page: 'p1',
        html: '<p style="color: var(--brand)">a</p><p>b</p>',
      },
    ],
    by(ana, 1),
  );
  const renamed = canvas.apply({ type: 'setToken', token: 't1', name: '--ink' }, by(ana, 2));
  canvas.apply({ type: 'setText', frame: 'F', element: 'e5', index: 0, text: 'Bob' }, by(bob, 3));
  canvas.apply(renamed.reverse, by(ana, 4));
  expect(canvas.frameHtml('F')).toBe('<p style="color: var(--brand)">a</p><p>Bob</p>');
});

test('[CANVAS-AGENT-004] a version restore undone after another author’s edit is refused', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '<p>one</p>' }, by(ana, 1));
  canvas.apply({ type: 'saveVersion', frame: 'F' }, by(ana, 2));
  canvas.apply({ type: 'setText', frame: 'F', element: 'e4', index: 0, text: 'two' }, by(ana, 3));
  const version = 'v1';
  const restored = canvas.apply({ type: 'restoreVersion', frame: 'F', version }, by(ana, 4));
  expect(canvas.frameHtml('F')).toBe('<p>one</p>');
  canvas.apply({ type: 'setText', frame: 'F', element: 'e4', index: 0, text: 'Bob' }, by(bob, 5));
  expect(refusal(() => canvas.apply(restored.reverse, by(ana, 6))).code).toBe('conflict');
  expect(canvas.frameHtml('F')).toBe('<p>Bob</p>');
  // Untouched since, it is undone.
  const again = canvas.apply({ type: 'restoreVersion', frame: 'F', version }, by(ana, 7));
  canvas.apply(again.reverse, by(ana, 8));
  expect(canvas.frameHtml('F')).toBe('<p>Bob</p>');
});

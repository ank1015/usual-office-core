// The canvas-wide parts of spec/canvas/agents.md through the engine's TypeScript interface.
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const bot = { id: 'a1', kind: 'agent', name: 'Claude' } as const;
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

function withFrame(html = '<p>base</p>'): Canvas {
  const canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html }, by(ana, 1));
  return canvas;
}

test('[CANVAS-AGENT-001] each frame keeps who made and last changed it', () => {
  using canvas = withFrame();
  canvas.apply({ type: 'updateFrame', frame: 'F', x: 3 }, by(bot, 2));
  expect(canvas.frame('F')).toMatchObject({
    createdBy: ana,
    createdAt: 1,
    updatedBy: bot,
    updatedAt: 2,
  });
  expect(
    refusal(() => canvas.apply({ type: 'updateFrame', frame: 'F', x: 4 }, by(ana, 1.5))).code,
  ).toBe('invalid_value');
});

test('[CANVAS-AGENT-002] change records', () => {
  using canvas = withFrame();
  const applied = canvas.apply(
    [
      { type: 'updateFrame', frame: 'F', y: 9 },
      { type: 'updateFrame', frame: 'F', name: 'B', x: 1 },
      { type: 'setDocument', frame: 'F', html: '<p>b</p>' },
    ],
    by(ana, 2),
  );
  expect(applied.changes.map((c) => c.kind)).toEqual(['frame.meta', 'version.saved', 'frame.html']);
  expect(applied.changes[0]).toMatchObject({
    frame: 'F',
    page: 'p1',
    fields: ['name', 'x', 'y'],
    author: ana,
    at: 2,
    revision: 2,
  });
});

test('[CANVAS-AGENT-003] [CANVAS-AGENT-004] revisions and conflicts', () => {
  using canvas = withFrame();
  const read = canvas.frame('F').revision;
  canvas.apply({ type: 'updateFrame', frame: 'F', x: 2 }, by(ana, 2));
  const before = canvas.toJson();
  const conflict = refusal(() =>
    canvas.apply({ type: 'updateFrame', frame: 'F', x: 3 }, by(bot, 3, { F: read })),
  );
  expect(conflict.code).toBe('conflict');
  expect(conflict.details).toEqual({ frames: [{ frame: 'F', revision: read + 1 }] });
  expect(canvas.toJson()).toBe(before);
  canvas.apply({ type: 'updateFrame', frame: 'F', x: 3 }, by(bot, 3, { F: read + 1 }));
  expect(canvas.frame('F').x).toBe(3);
});

test('[CANVAS-AGENT-006] units', () => {
  using canvas = withFrame();
  canvas.beginUnit();
  canvas.apply({ type: 'setDocument', frame: 'F', html: '<p>one</p>' }, by(bot, 2));
  canvas.apply({ type: 'updateFrame', frame: 'F', x: 5 }, by(bot, 3));
  expect(refusal(() => canvas.toJson()).code).toBe('conflict');
  canvas.rollbackUnit();
  expect(canvas.frameHtml('F')).toBe('<p>base</p>');
  expect(canvas.frame('F').x).toBe(120);

  canvas.beginUnit();
  canvas.apply({ type: 'updateFrame', frame: 'F', x: 5 }, by(bot, 4));
  canvas.apply({ type: 'updateFrame', frame: 'F', y: 5 }, by(bot, 5));
  const unit = canvas.commitUnit();
  expect(unit.changes.map((c) => c.kind)).toEqual(['frame.meta', 'frame.meta']);
  canvas.apply(unit.reverse, by(ana, 6));
  expect([canvas.frame('F').x, canvas.frame('F').y]).toEqual([120, 120]);
});

test('[CANVAS-AGENT-007] check runs a batch and undoes it', () => {
  using canvas = withFrame();
  const revision = canvas.revision();
  const checked = canvas.check({ type: 'setDocument', frame: 'F', html: '<p>x</p>' }, by(bot, 2));
  expect(checked).toMatchObject({ ok: true });
  expect(canvas.revision()).toBe(revision);
  expect(canvas.frameHtml('F')).toBe('<p>base</p>');
  const inline = canvas.check(
    {
      type: 'setDocument',
      frame: 'F',
      html: '<img src="data:image/png;base64,iVBORw0KGgo=">',
    },
    by(bot, 2),
  );
  expect(inline).toMatchObject({ ok: false, code: 'inline_data' });
});

test('[CANVAS-AGENT-008] the summary', () => {
  using canvas = withFrame();
  const summary = canvas.summary();
  expect(summary.pages).toHaveLength(1);
  expect(summary.frames[0]).toMatchObject({
    id: 'F',
    page: 'p1',
    revision: 1,
    sourceBytes: 11,
    versionCount: 0,
    order: 0,
  });
  expect(refusal(() => canvas.summary({ page: 'nope' })).code).toBe('not_found');
});

test('[CANVAS-AGENT-016] [CANVAS-AGENT-019] a stream, and undoing it', () => {
  using canvas = withFrame();
  const begin = canvas.apply({ type: 'beginStream', frame: 'F', chunk: '<section>' }, by(bot, 10));
  expect(begin.changes.map((c) => c.kind)).toEqual([
    'version.saved',
    'stream.started',
    'frame.html',
  ]);
  canvas.apply({ type: 'appendStream', frame: 'F', chunk: '<p>hi</p>' }, by(bot, 11));
  expect(canvas.streams()).toMatchObject([{ frame: 'F', owner: bot, startedAt: 10, lastAt: 11 }]);
  expect(
    refusal(() => canvas.apply({ type: 'appendStream', frame: 'F', chunk: 'x' }, by(ana, 12))).code,
  ).toBe('conflict');
  const end = canvas.apply({ type: 'endStream', frame: 'F', chunk: '</section>' }, by(bot, 13));
  expect(canvas.frameHtml('F')).toBe('<section><p>hi</p></section>');
  expect(canvas.streams()).toEqual([]);
  expect(end.streamReverse).toBeDefined();
  canvas.apply(end.streamReverse ?? [], by(ana, 14));
  expect(canvas.frameHtml('F')).toBe('<p>base</p>');
});

test('[CANVAS-AGENT-018] an idle stream is closed by another author', () => {
  using canvas = withFrame();
  canvas.apply({ type: 'beginStream', frame: 'F', chunk: '<p>' }, by(bot, 10));
  expect(
    refusal(() => canvas.apply({ type: 'endStream', frame: 'F', ifLastAt: 9 }, by(ana, 50))).code,
  ).toBe('conflict');
  canvas.apply({ type: 'endStream', frame: 'F', ifLastAt: 10 }, by(ana, 50));
  expect(canvas.streams()).toEqual([]);
});

test('[CANVAS-AGENT-023] escaped HTML is repaired, with an issue', () => {
  using canvas = Canvas.create();
  const applied = canvas.apply(
    { type: 'addFrame', id: 'F', page: 'p1', html: '&lt;p&gt;Hi&lt;/p&gt;' },
    by(bot, 1),
  );
  expect(canvas.frameHtml('F')).toBe('<p>Hi</p>');
  expect(applied.issues.map((i) => i.code)).toEqual(['escaped_html_repaired']);
});

test('[CANVAS-AGENT-025] approval drops on a source edit and comes back on undo', () => {
  using canvas = withFrame();
  const revision = canvas.frame('F').revision;
  expect(
    refusal(() =>
      canvas.apply(
        { type: 'setApproval', frame: 'F', status: 'ready_for_dev', revision },
        by(bot, 2),
      ),
    ).code,
  ).toBe('invalid_value');
  canvas.apply(
    { type: 'setApproval', frame: 'F', status: 'ready_for_dev', revision, onBehalfOf: ana },
    by(bot, 2),
  );
  expect(canvas.frame('F').approval).toMatchObject({ status: 'ready_for_dev', by: ana, via: bot });
  const edit = canvas.apply({ type: 'setDocument', frame: 'F', html: '<p>x</p>' }, by(ana, 3));
  expect(canvas.frame('F').approval?.status).toBe('needs_review');
  canvas.apply(edit.reverse, by(ana, 4));
  expect(canvas.frame('F').approval?.status).toBe('ready_for_dev');
});

test('[CANVAS-AGENT-026] the design context reads the shared style', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addFrame', id: 'a', page: 'p1', html: '<style>p{color:#FFFFFF}</style>' },
      { type: 'addFrame', id: 'b', page: 'p1', html: '<style>p{color:#ffffff}</style>' },
    ],
    by(bot, 1),
  );
  expect(canvas.designContext().sharedStyle).toMatchObject({
    frames: 2,
    colours: [{ value: '#ffffff', frames: 2 }],
  });
});

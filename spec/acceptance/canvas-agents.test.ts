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

test('[CANVAS-AGENT-009] bounded reads: a slice, and a query with matches', () => {
  using canvas = withFrame('<p>alpha</p><p>beta alpha</p>');
  const slice = canvas.readHtml('F', { form: 'source', offset: 3, limit: 5 });
  expect(slice).toMatchObject({ text: 'alpha', offset: 3, end: 8, revision: 1 });
  const found = canvas.readHtml('F', { form: 'source', query: 'alpha' });
  expect('matches' in found && found.total).toBe(2);
  const agent = canvas.readHtml('F', { element: 'e5', inner: true });
  expect('text' in agent && agent.text).toBe('beta alpha');
});

test('[CANVAS-AGENT-011] [CANVAS-AGENT-012] the outline and search', () => {
  using canvas = withFrame('<section><h1>Title</h1><p>Body text</p></section>');
  const outline = canvas.outline('F', { root: 'e4' });
  expect(outline.text).toContain('e5');
  expect(outline.truncated).toBe(false);
  const searched = canvas.search('body', { in: 'text' });
  expect(searched.results).toMatchObject([{ frame: 'F', element: 'e6', where: 'text' }]);
  expect(canvas.search('Body', { caseSensitive: true, in: 'text' }).total).toBe(1);
  expect(canvas.search('body', { caseSensitive: true, in: 'text' }).total).toBe(0);
});

test('[CANVAS-AGENT-013] [CANVAS-AGENT-014] selector reads', () => {
  using canvas = withFrame('<ul class="list"><li>a</li><li class="on">b</li></ul>');
  canvas.apply(
    { type: 'addFrame', id: 'G', page: 'p1', html: '<li class="on">c</li>' },
    by(ana, 2),
  );
  expect(canvas.select('F', 'ul.list > li')).toMatchObject({ elements: ['e5', 'e6'], total: 2 });
  expect(canvas.select('F', 'li', { limit: 1 })).toMatchObject({
    elements: ['e5'],
    truncated: true,
  });
  expect(canvas.matches('F', 'e6', 'li.on')).toBe(true);
  expect(canvas.matches('F', 'e5', 'li.on')).toBe(false);
  const many = canvas.selectMany('all', 'li.on');
  expect(many.results.map((r) => [r.frame, r.elements])).toEqual([
    ['F', ['e6']],
    ['G', ['e4']],
  ]);
  expect(refusal(() => canvas.select('F', 'li[')).code).toBe('invalid_selector');
});

test('[CANVAS-AGENT-015] replaceText finds text that occurs once, and replaces it', () => {
  using canvas = withFrame('<p>cat</p><p>a cat</p>');
  expect(
    refusal(() =>
      canvas.apply({ type: 'replaceText', frame: 'F', find: 'cat', replace: 'dog' }, by(bot, 2)),
    ).code,
  ).toBe('text_ambiguous');
  const applied = canvas.apply(
    { type: 'replaceText', frame: 'F', find: 'a cat', replace: 'a dog' },
    by(bot, 2),
  );
  expect(canvas.frameHtml('F')).toBe('<p>cat</p><p>a dog</p>');
  canvas.apply(applied.reverse, by(ana, 3));
  expect(canvas.frameHtml('F')).toBe('<p>cat</p><p>a cat</p>');
});

test('[CANVAS-AGENT-021] base64 data is refused; asset references are fine', () => {
  using canvas = withFrame();
  const data = `data:image/png;base64,iVBORw0KGgo${'A'.repeat(200)}`;
  const refused = refusal(() =>
    canvas.apply({ type: 'setDocument', frame: 'F', html: `<img src="${data}">` }, by(bot, 2)),
  );
  expect(refused.code).toBe('inline_data');
  const applied = canvas.apply(
    { type: 'setDocument', frame: 'F', html: '<img src="asset:nope">' },
    by(bot, 2),
  );
  expect(applied.issues.map((i) => i.code)).toContain('asset_missing');
});

test('[CANVAS-AGENT-027] frame asset references', () => {
  using canvas = withFrame('<img src="asset:a9"><div style="background: url(asset:a9)"></div>');
  const assets = canvas.frameAssets('F');
  expect(assets.revision).toBe(1);
  expect(assets.refs.map((r) => [r.asset, r.element, r.missing])).toEqual([
    ['a9', 'e4', true],
    ['a9', 'e5', true],
  ]);
});

test('[CANVAS-AGENT-022] a stream past the element limit closes with too_large', () => {
  using canvas = withFrame();
  canvas.apply({ type: 'beginStream', frame: 'F', chunk: '' }, by(bot, 10));
  // One chunk just past the 100,000-element limit (700,007 bytes, under the 1,000,000-byte
  // chunk limit) instead of ten, which only repeated the appends.
  const chunk = '<i></i>'.repeat(100_001);
  canvas.apply({ type: 'appendStream', frame: 'F', chunk }, by(bot, 11));
  const end = canvas.apply({ type: 'endStream', frame: 'F' }, by(bot, 30));
  expect(end.issues.map((i) => i.code)).toContain('too_large');
  expect(canvas.streams()).toEqual([]);
  // Parsing 100,000 elements takes ~0.3 s alone but passes 5 s when the full suite runs in parallel.
}, 30_000);

test('[CANVAS-AGENT-030] an agent session: create, stream, select, edit by id, a conflict, undo', () => {
  using canvas = Canvas.create();
  canvas.apply({ type: 'addFrame', id: 'F', page: 'p1', html: '' }, by(bot, 1));
  canvas.apply({ type: 'beginStream', frame: 'F', chunk: '<main><h1>Plan' }, by(bot, 2));
  canvas.apply(
    { type: 'appendStream', frame: 'F', chunk: '</h1><p class="lead">Draft</p>' },
    by(bot, 3),
  );
  const streamed = canvas.apply({ type: 'endStream', frame: 'F', chunk: '</main>' }, by(bot, 4));
  expect(canvas.frameHtml('F')).toBe('<main><h1>Plan</h1><p class="lead">Draft</p></main>');

  const selected = canvas.select('F', 'p.lead');
  expect(selected.elements).toHaveLength(1);
  const lead = selected.elements[0] ?? '';
  const styled = canvas.apply(
    { type: 'setStyle', frame: 'F', element: lead, styles: { color: 'red' } },
    by(ana, 5),
  );
  const conflict = refusal(() =>
    canvas.apply(
      { type: 'setText', frame: 'F', element: lead, index: 0, text: 'Final' },
      by(bot, 6, { F: selected.revision }),
    ),
  );
  expect(conflict.code).toBe('conflict');

  const again = canvas.select('F', 'p.lead');
  expect(again.elements).toEqual([lead]);
  const edited = canvas.apply(
    { type: 'setText', frame: 'F', element: lead, index: 0, text: 'Final' },
    by(bot, 7, { F: again.revision }),
  );
  expect(canvas.frameHtml('F')).toBe(
    '<main><h1>Plan</h1><p class="lead" style="color: red;">Final</p></main>',
  );

  canvas.apply(edited.reverse, by(bot, 8));
  expect(canvas.elementHtml('F', lead)).toBe('<p class="lead" style="color: red;">Draft</p>');
  canvas.apply(styled.reverse, by(ana, 9));
  canvas.apply(streamed.streamReverse ?? [], by(bot, 10));
  expect(canvas.frameHtml('F')).toBe('');
});

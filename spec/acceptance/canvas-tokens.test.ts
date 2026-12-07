// spec/canvas/tokens.md through the canvas engine's TypeScript interface: the operations, the
// reads and the exports that need no element tree.
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context, type Op } from '../../packages/core/src/canvas.ts';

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

/** A native file without what only moves on: revisions and who last edited. */
function strip(json: string): unknown {
  const file = JSON.parse(json) as { revision?: number; frames: Record<string, unknown>[] };
  delete file.revision;
  for (const frame of file.frames)
    for (const key of ['revision', 'updatedAt', 'updatedBy']) delete frame[key];
  return file;
}

const color = (id: string, name: string, value: string): Op => ({
  type: 'createToken',
  id,
  name,
  kind: 'color',
  value,
});

test('[CANVAS-TOKEN-001] a token name is normalised and unique', () => {
  using canvas = Canvas.create();
  canvas.apply(color('t1', 'color primary', '#0055ff'), at(1));
  expect(canvas.tokens().map((t) => t.name)).toEqual(['--color-primary']);
  const twice = refusal(() => canvas.apply(color('t2', '--color-primary', '#000'), at(2)));
  expect(twice.code).toBe('invalid_value');
  expect(twice.message).toContain('t1');
  expect(refusal(() => canvas.apply({ type: 'addFrame', id: 't1', page: 'p1' }, at(3))).code).toBe(
    'duplicate_id',
  );
});

test('[CANVAS-TOKEN-002] nextTokenName takes the smallest free number', () => {
  using canvas = Canvas.create();
  canvas.apply(
    { type: 'createToken', id: 't1', name: '--radius-1', kind: 'radius', value: '8px' },
    at(1),
  );
  expect(canvas.nextTokenName('radius')).toBe('--radius-2');
});

test('[CANVAS-TOKEN-003] values, alias loops and resolving under a theme', () => {
  using canvas = Canvas.create();
  expect(refusal(() => canvas.apply(color('t1', '--a', 'red; x: y'), at(1))).code).toBe(
    'invalid_value',
  );
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      color('t1', '--ink', '#111'),
      {
        type: 'createToken',
        id: 't2',
        name: '--paper',
        kind: 'color',
        value: '#fff',
        themes: { 'th-dark': '#222' },
      },
      { type: 'createToken', id: 't3', name: '--surface', kind: 'color', value: 'var(--paper)' },
      color('t4', '--a', '#000'),
      { type: 'createToken', id: 't5', name: '--b', kind: 'color', value: 'var(--a)' },
    ],
    at(2),
  );
  expect(canvas.resolveToken('--surface')).toBe('#fff');
  expect(canvas.resolveToken('--surface', 'dark')).toBe('#222');
  expect(canvas.resolveToken('--missing')).toBeNull();
  expect(
    refusal(() => canvas.apply({ type: 'setToken', token: 't4', value: 'var(--b)' }, at(3))).code,
  ).toBe('alias_loop');
});

test('[CANVAS-TOKEN-004] themes are limited and never named default', () => {
  using canvas = Canvas.create();
  expect(
    refusal(() => canvas.apply({ type: 'createTheme', id: 'th0', name: 'default' }, at(1))).code,
  ).toBe('invalid_value');
  for (let i = 1; i <= 8; i++)
    canvas.apply({ type: 'createTheme', id: `th${i}`, name: `t${i}` }, at(1 + i));
  expect(canvas.tokenThemes()).toHaveLength(8);
  expect(
    refusal(() => canvas.apply({ type: 'createTheme', id: 'th9', name: 't9' }, at(20))).code,
  ).toBe('too_large');
});

test('[CANVAS-TOKEN-006] deleting an aliased token is refused; a theme value can be removed', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      color('t1', '--ink', '#111'),
      {
        type: 'createToken',
        id: 't2',
        name: '--text',
        kind: 'color',
        value: '#000',
        themes: { 'th-dark': 'var(--ink)' },
      },
    ],
    at(1),
  );
  expect(refusal(() => canvas.apply({ type: 'deleteToken', token: 't1' }, at(2))).code).toBe(
    'aliased',
  );
  canvas.apply({ type: 'setToken', token: 't2', themes: { 'th-dark': null } }, at(3));
  expect(canvas.resolveToken('--text', 'dark')).toBe('#000');
});

test('[CANVAS-TOKEN-007] renaming a theme rewrites data-uo-theme in every frame; one undo restores it', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        html: '<html data-uo-theme="dark"><body>x</body></html>',
      },
      {
        type: 'addFrame',
        id: 'f2',
        page: 'p1',
        locked: true,
        html: '<div data-uo-theme="dark">y</div>',
      },
    ],
    at(1),
  );
  expect(canvas.frameTheme('f1')).toBe('th-dark');
  const renamed = canvas.apply({ type: 'renameTheme', theme: 'th-dark', name: 'night' }, at(2));
  expect(canvas.frameHtml('f1')).toContain('data-uo-theme="night"');
  expect(canvas.frameHtml('f2')).toContain('data-uo-theme="night"');
  expect(renamed.changes.map((c) => c.kind)).toContain('theme.changed');
  expect(renamed.changes.filter((c) => c.cause === 'theme').map((c) => c.frame)).toEqual([
    'f1',
    'f2',
  ]);
  canvas.apply(renamed.reverse, at(3));
  expect(canvas.frameHtml('f1')).toBe('<html data-uo-theme="dark"><body>x</body></html>');
  expect(canvas.frameHtml('f2')).toBe('<div data-uo-theme="dark">y</div>');
  expect(canvas.tokenThemes()).toEqual([{ id: 'th-dark', name: 'dark' }]);
});

test('[CANVAS-TOKEN-007] deleting a theme removes its values, and its reverse puts them back', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      {
        type: 'createToken',
        id: 't1',
        name: '--paper',
        kind: 'color',
        value: '#fff',
        themes: { 'th-dark': '#222' },
      },
    ],
    at(1),
  );
  const deleted = canvas.apply({ type: 'deleteTheme', theme: 'th-dark' }, at(2));
  expect(canvas.tokens()[0]?.themes).toEqual({});
  canvas.apply(deleted.reverse, at(3));
  expect(canvas.resolveToken('--paper', 'dark')).toBe('#222');
});

test('[CANVAS-TOKEN-008] the token block holds what a frame names, aliases followed', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      color('t1', '--blue-500', '#0055ff'),
      {
        type: 'createToken',
        id: 't2',
        name: '--color-primary',
        kind: 'color',
        value: 'var(--blue-500)',
      },
      color('t3', '--unused', '#123'),
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        html: '<p style="color: var(--color-primary)">x</p>',
      },
      { type: 'addFrame', id: 'f2', page: 'p1', html: '<p>y</p>' },
    ],
    at(1),
  );
  const block = canvas.tokenBlock('f1') ?? '';
  expect(block).toContain('data-uo-tokens');
  expect(block).toContain('--blue-500');
  expect(block).toContain('--color-primary');
  expect(block).not.toContain('--unused');
  expect(canvas.tokenBlock('f2')).toBeNull();
});

test('[CANVAS-TOKEN-009] renaming a token rewrites frames and aliases, and one undo restores both', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      color('t1', '--brand', '#0055ff'),
      { type: 'createToken', id: 't2', name: '--accent', kind: 'color', value: 'var(--brand)' },
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        html: '<div style="background: var(--brand)">x</div>',
      },
    ],
    at(1),
  );
  const before = canvas.toJson();
  const renamed = canvas.apply({ type: 'setToken', token: 't1', name: '--color-brand' }, at(2));
  expect(canvas.frameHtml('f1')).toBe('<div style="background: var(--color-brand)">x</div>');
  expect(canvas.tokens({ namePattern: '--accent' })[0]?.value).toBe('var(--color-brand)');
  expect(canvas.tokenUsage('--color-brand').frames).toEqual([{ frame: 'f1', page: 'p1' }]);
  canvas.apply(renamed.reverse, at(3));
  expect(canvas.frameHtml('f1')).toBe('<div style="background: var(--brand)">x</div>');
  expect(strip(canvas.toJson())).toEqual(strip(before));
});

test('[CANVAS-TOKEN-010] changing a value writes no frame source', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      color('t1', '--color-primary', '#0055ff'),
      {
        type: 'addFrame',
        id: 'f1',
        page: 'p1',
        html: '<p style="color: var(--color-primary)">x</p>',
      },
    ],
    at(1),
  );
  const changed = canvas.apply({ type: 'setToken', token: 't1', value: '#ff0000' }, at(2));
  expect(canvas.frameHtml('f1')).toBe('<p style="color: var(--color-primary)">x</p>');
  expect(changed.changes.map((c) => c.kind)).toEqual(['token.changed']);
});

test('[CANVAS-TOKEN-011] tokens() filters by a name glob', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      color('t1', '--blue-500', '#00f'),
      color('t2', '--red-500', '#f00'),
      color('t3', '--blue-600', '#00a'),
    ],
    at(1),
  );
  expect(canvas.tokens({ namePattern: '*-500' }).map((t) => t.name)).toEqual([
    '--blue-500',
    '--red-500',
  ]);
  expect(canvas.tokensBrief()).toContain('--blue-500');
});

test('[CANVAS-TOKEN-012] exports', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      color('t1', '--primary', '#00f'),
      color('t2', '--color-primary', '#0af'),
    ],
    at(1),
  );
  expect(canvas.tokensTailwind()).toContain('@theme');
  expect(canvas.tokensTailwind()).toContain('--primary');
  expect(canvas.tokensCss()).toContain(':root');
  const markdown = canvas.tokensMarkdown();
  expect(markdown.match(/^### /gm)).toHaveLength(1);
  expect(markdown).toContain('dark');
});

test('[CANVAS-TOKEN-015] tokens and themes round-trip; unknown tokens are issues', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      { type: 'createTheme', id: 'th-compact', name: 'compact' },
      color('t1', '--ink', '#111'),
      {
        type: 'createToken',
        id: 't2',
        name: '--text',
        kind: 'color',
        value: 'var(--ink)',
        themes: { 'th-dark': '#eee' },
      },
    ],
    at(1),
  );
  const json = canvas.toJson();
  using back = Canvas.fromJson(json);
  expect(back.toJson()).toBe(json);
  expect(back.tokenThemes().map((t) => t.name)).toEqual(['dark', 'compact']);

  const added = canvas.apply(
    {
      type: 'addFrame',
      id: 'f1',
      page: 'p1',
      html: '<p style="color: var(--text); margin: var(--gap)">x</p>',
    },
    at(2),
  );
  expect(added.issues.map((i) => [i.code, i.frame])).toEqual([['unknown_token', 'f1']]);
});

test('[CANVAS-TOKEN-005] setTheme writes data-uo-theme, and frameTheme reads it back', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      { type: 'addFrame', id: 'f1', page: 'p1', html: '<p>x</p>' },
    ],
    at(1),
  );
  expect(canvas.frameTheme('f1')).toBeNull();
  const set = canvas.apply({ type: 'setTheme', frame: 'f1', theme: 'th-dark' }, at(2));
  expect(canvas.frameHtml('f1')).toContain('data-uo-theme="dark"');
  expect(canvas.frameTheme('f1')).toBe('th-dark');
  canvas.apply(set.reverse, at(3));
  expect(canvas.frameHtml('f1')).toBe('<p>x</p>');
  expect(canvas.frameTheme('f1')).toBeNull();
});

test('[CANVAS-AGENT-024] a written colour equal to a token is an issue naming the token', () => {
  using canvas = Canvas.create();
  canvas.apply(color('tk-brand', '--brand', '#0055ff'), at(1));
  const applied = canvas.apply(
    { type: 'addFrame', id: 'f1', page: 'p1', html: '<p style="color: #0055ff">x</p>' },
    at(2),
  );
  expect(applied.issues.find((i) => i.code === 'hardcoded_token_value')).toMatchObject({
    frame: 'f1',
    id: 'tk-brand',
  });
  const clean = canvas.apply(
    { type: 'setDocument', frame: 'f1', html: '<p style="color: var(--brand)">x</p>' },
    at(3),
  );
  expect(clean.issues.map((i) => i.code)).not.toContain('hardcoded_token_value');
});

test('[CANVAS-TOKEN-007] a theme rename undone and redone writes each frame once each way', () => {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'createTheme', id: 'th-dark', name: 'dark' },
      { type: 'addFrame', id: 'f1', page: 'p1', html: '<div data-uo-theme="dark">x</div>' },
    ],
    at(1),
  );
  const renamed = canvas.apply({ type: 'renameTheme', theme: 'th-dark', name: 'night' }, at(2));
  const undone = canvas.apply(renamed.reverse, at(3));
  expect(canvas.frameHtml('f1')).toBe('<div data-uo-theme="dark">x</div>');
  expect(undone.changes.filter((c) => c.kind === 'frame.html')).toHaveLength(1);
  canvas.apply(undone.reverse, at(4));
  expect(canvas.frameHtml('f1')).toBe('<div data-uo-theme="night">x</div>');
  expect(canvas.tokenThemes()).toEqual([{ id: 'th-dark', name: 'night' }]);
});

test('[CANVAS-TOKEN-009] a rename that would make a frame too large is refused, not a crash', () => {
  using canvas = Canvas.create();
  const rules = '.x{color:var(--a)}'.repeat(150_000);
  canvas.apply(
    [
      color('t1', '--a', '#000'),
      { type: 'addFrame', id: 'f1', page: 'p1', html: `<style>${rules}</style><p>x</p>` },
    ],
    at(1),
  );
  const before = canvas.frameHtml('f1');
  const refused = refusal(() =>
    canvas.apply({ type: 'setToken', token: 't1', name: '--a-much-longer-name' }, at(2)),
  );
  expect(refused.code).toBe('too_large');
  expect(canvas.frameHtml('f1')).toBe(before);
  expect(canvas.tokens()[0]?.name).toBe('--a');
  // The frame must come near the 3,000,000-byte source limit, so it is read a few times at ~3 MB:
  // ~0.4 s alone, past 5 s when the full suite runs in parallel.
}, 30_000);

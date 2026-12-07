// spec/canvas/comments.md through the engine's TypeScript interface.
import { expect, test } from 'vitest';

import { Canvas, CoreError, type Context } from '../../packages/core/src/canvas.ts';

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

function commented(): Canvas {
  const canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addFrame', id: 'f1', page: 'p1', html: '<p>a</p><button>b</button>' },
      {
        type: 'addComment',
        id: 'c1',
        anchor: { kind: 'element', frame: 'f1', element: 'e4' },
        text: 'Too small',
      },
      { type: 'addComment', id: 'c2', anchor: { kind: 'page', page: 'p1', x: 5, y: 5 }, text: 'x' },
    ],
    at(1),
  );
  return canvas;
}

test('[CANVAS-COMMENT-001] threads of messages', () => {
  using canvas = commented();
  canvas.apply({ type: 'replyComment', comment: 'c1', id: 'r1', text: 'Agreed' }, at(2));
  const thread = canvas.comment('r1');
  expect(thread).toMatchObject({ id: 'c1', page: 'p1', detached: false });
  expect(thread.messages.map((m) => [m.text, m.author.id, m.at])).toEqual([
    ['Too small', 'u1', 1],
    ['Agreed', 'u1', 2],
  ]);
  expect(
    refusal(() =>
      canvas.apply(
        { type: 'replyComment', comment: 'c1', id: 'r2', text: 'x'.repeat(4001) },
        at(3),
      ),
    ).code,
  ).toBe('invalid_value');
});

test('[CANVAS-COMMENT-002] anchors', () => {
  using canvas = commented();
  expect(
    refusal(() =>
      canvas.apply(
        {
          type: 'addComment',
          id: 'c3',
          anchor: { kind: 'element', frame: 'f1', element: 'e99' },
          text: 'x',
        },
        at(2),
      ),
    ).code,
  ).toBe('not_found');
});

test('[CANVAS-COMMENT-003] a thread whose element goes is detached, and undo brings it back', () => {
  using canvas = commented();
  const applied = canvas.apply({ type: 'setDocument', frame: 'f1', html: '<div>new</div>' }, at(2));
  // The new div has no id to keep, so the write also says it assigned one (CANVAS-EL-007).
  expect(applied.issues.map((i) => i.code)).toEqual([
    'element_ids_assigned',
    'comment_anchor_lost',
  ]);
  expect(canvas.comment('c1').detached).toBe(true);
  canvas.apply(applied.reverse, at(3));
  expect(canvas.comment('c1').detached).toBe(false);

  const deleted = canvas.apply({ type: 'deleteFrame', frame: 'f1' }, at(4));
  expect(canvas.comments().map((t) => t.id)).toEqual(['c2']);
  canvas.apply(deleted.reverse, at(5));
  expect(canvas.comments().map((t) => t.id)).toEqual(['c1', 'c2']);
});

test('[CANVAS-COMMENT-004] resolving, editing, moving and deleting, each with its reverse', () => {
  using canvas = commented();
  const resolved = canvas.apply({ type: 'resolveThread', comment: 'c1', resolved: true }, at(2));
  expect(resolved.changes.map((c) => c.kind)).toEqual(['comment.resolved']);
  expect(canvas.comment('c1')).toMatchObject({ resolved: true, resolvedBy: ana, resolvedAt: 2 });
  canvas.apply(resolved.reverse, at(3));
  expect(canvas.comment('c1').resolved).toBe(false);
  canvas.apply({ type: 'editComment', comment: 'c1', text: 'Much too small' }, at(4));
  expect(canvas.comment('c1').messages[0]).toMatchObject({ text: 'Much too small', editedAt: 4 });
  const moved = canvas.apply(
    { type: 'moveComment', comment: 'c1', anchor: { kind: 'frame', frame: 'f1', x: 1, y: 2 } },
    at(5),
  );
  canvas.apply(moved.reverse, at(6));
  expect(canvas.comment('c1').anchor).toMatchObject({ kind: 'element', element: 'e4' });
  const deleted = canvas.apply({ type: 'deleteComment', comment: 'c1' }, at(7));
  expect(refusal(() => canvas.comment('c1')).code).toBe('not_found');
  canvas.apply(deleted.reverse, at(8));
  expect(canvas.comment('c1').messages[0]?.text).toBe('Much too small');
});

test('[CANVAS-COMMENT-005] reads and counts', () => {
  using canvas = commented();
  canvas.apply({ type: 'resolveThread', comment: 'c2', resolved: true }, at(2));
  expect(canvas.comments({ status: 'active' }).map((t) => t.id)).toEqual(['c1']);
  expect(canvas.comments({ frame: 'f1' }).map((t) => t.id)).toEqual(['c1']);
  expect(canvas.commentCounts()).toEqual({ p1: { active: 1, resolved: 1 } });
});

test('[CANVAS-COMMENT-006] comments are kept in the file', () => {
  using canvas = commented();
  using back = Canvas.fromJson(canvas.toJson());
  expect(back.comments()).toEqual(canvas.comments());
});

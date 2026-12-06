// spec/canvas/prototypes.md through the engine's TypeScript interface: interactions written on
// elements, the reads over them, and what duplicating and deleting frames does to their targets.
import { expect, test } from 'vitest';

import { Canvas, type Context } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const at = (time: number): Context => ({ author: ana, at: time });

/** Frames a (a button, e4) and b on page p1. */
function twoFrames(): Canvas {
  const canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addFrame', id: 'a', page: 'p1', html: '<button id="go">Go</button>' },
      { type: 'addFrame', id: 'b', page: 'p1', html: '<p>B</p>' },
    ],
    at(1),
  );
  return canvas;
}

test('[CANVAS-PROTO-006] [CANVAS-PROTO-008] interaction operations write the element, with records and one reverse', () => {
  using canvas = twoFrames();
  const added = canvas.apply(
    {
      type: 'addInteraction',
      frame: 'a',
      element: 'e4',
      interaction: { id: 'i1', trigger: 'click', action: 'navigate', target: 'b' },
    },
    at(2),
  );
  expect(canvas.frameHtml('a')).toBe(
    '<button id="go" data-uo-on="click" data-uo-action="navigate:b" data-uo-interaction-id="i1">Go</button>',
  );
  expect(added.changes.map((c) => c.kind).toSorted()).toEqual([
    'frame.html',
    'interaction.created',
  ]);
  expect(canvas.interactions('a', 'e4')).toMatchObject([
    { id: 'i1', trigger: 'click', action: 'navigate', target: 'b' },
  ]);
  const removed = canvas.apply(
    { type: 'removeInteraction', frame: 'a', element: 'e4', at: { id: 'i1' } },
    at(3),
  );
  expect(canvas.frameHtml('a')).toBe('<button id="go">Go</button>');
  canvas.apply(removed.reverse, at(4));
  expect(canvas.interactions('a', 'e4')).toHaveLength(1);
  canvas.apply(added.reverse, at(5));
  expect(canvas.frameHtml('a')).toBe('<button id="go">Go</button>');
});

test('[CANVAS-PROTO-009] [CANVAS-PROTO-011] the prototype read lists wired elements and the flow start', () => {
  using canvas = twoFrames();
  canvas.apply(
    {
      type: 'setInteractions',
      frame: 'a',
      element: 'e4',
      interactions: [{ trigger: 'click', action: 'navigate', target: 'b' }],
    },
    at(2),
  );
  const prototype = canvas.prototype();
  expect(prototype.interactions).toMatchObject([
    { frame: 'a', element: 'e4', label: '#go', target: 'b' },
  ]);
  expect(canvas.flowStart('p1')).toMatchObject({ frame: 'a' });
});

test('[CANVAS-PROTO-010] duplicating a page points copied interactions at the copies', () => {
  using canvas = twoFrames();
  canvas.apply(
    {
      type: 'setInteractions',
      frame: 'a',
      element: 'e4',
      interactions: [{ trigger: 'click', action: 'navigate', target: 'b' }],
    },
    at(2),
  );
  const duplicated = canvas.apply(
    { type: 'duplicatePage', page: 'p1', id: 'p2', frames: { a: 'a2', b: 'b2' }, guides: {} },
    at(3),
  );
  expect(canvas.frameHtml('a2')).toContain('data-uo-action="navigate:b2"');
  expect(canvas.frameHtml('a')).toContain('data-uo-action="navigate:b"');
  canvas.apply(duplicated.reverse, at(4));
  expect(canvas.frames().map((f) => f.id)).toEqual(['a', 'b']);
});

test('[CANVAS-PROTO-010] an interaction whose target is no frame is an issue', () => {
  using canvas = Canvas.create();
  const applied = canvas.apply(
    {
      type: 'addFrame',
      id: 'a',
      page: 'p1',
      html: '<button data-uo-on="click" data-uo-action="navigate:nowhere">Go</button>',
    },
    at(1),
  );
  expect(applied.issues.find((i) => i.code === 'missing_target')).toMatchObject({
    frame: 'a',
    element: 'e4',
    id: 'nowhere',
  });
});

test('[CANVAS-PROTO-011] the prototype read of a loaded canvas parses no frame and names the same elements', () => {
  using canvas = twoFrames();
  canvas.apply(
    [
      {
        type: 'setInteractions',
        frame: 'a',
        element: 'e4',
        interactions: [{ trigger: 'click', action: 'navigate', target: 'b' }],
      },
      {
        type: 'addFrame',
        id: 'c',
        page: 'p1',
        html: '<style>p{}</style><p>Intro</p><a data-uo-on="click" data-uo-action="back">Café &amp; more</a>',
      },
    ],
    at(2),
  );
  const expected = canvas.prototype();
  using loaded = Canvas.fromJson(canvas.toJson());
  const parsed = loaded.parseCount();
  expect(loaded.prototype()).toEqual(expected);
  expect(loaded.parseCount()).toBe(parsed);
  expect(expected.interactions.map((i) => [i.frame, i.label])).toEqual([
    ['a', '#go'],
    ['c', '"Café & more"'],
  ]);
});

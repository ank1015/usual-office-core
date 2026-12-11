// spec/changes CHANGE-ID-001 through the engine's TypeScript interface: the element ids a change
// creates in a canvas frame are worked out from the change, the same on every copy.
import { expect, test } from 'vitest';

import { applyChange, Book, type Change, type Part } from '../../packages/core/src/book.ts';
import { Canvas } from '../../packages/core/src/canvas.ts';

const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const time = { unixMs: 1_765_190_400_000, utcOffsetMinutes: 60 };
const change = (id: string, ...parts: Part[]): Change => ({ id, author: ana, time, parts });

/** The first ids a change works out (`e2147483648` on). */
const CHANGE_IDS = 2 ** 31;

/** A copy of a workbook with one canvas tab (b), its canvas read from `file`. */
function copy(file: string) {
  const book = Book.from({
    id: 'w1',
    name: 'Board',
    timezone: 'UTC',
    tabs: [{ id: 'b', kind: 'canvas', name: 'Board' }],
  });
  const canvas = Canvas.fromJson(file);
  const holder = {
    book,
    document: () => undefined,
    sheets: () => undefined,
    canvas: (tab: string) => (tab === 'b' ? canvas : undefined),
  };
  return { canvas, holder };
}

/** The element ids of frame F, in tree order, as the file has them. */
function ids(canvas: Canvas): number[] {
  const file = JSON.parse(canvas.toJsonWithAssets()) as {
    frames: { id: string; elementIds: [number, number][] }[];
  };
  const frame = file.frames.find((f) => f.id === 'F');
  return (frame?.elementIds ?? []).flatMap(([start, count]) =>
    Array.from({ length: count }, (_, i) => start + i),
  );
}

const insert = (html: string): Part => ({
  kind: 'canvas',
  tab: 'b',
  ops: [{ type: 'insertElements', frame: 'F', to: { element: 'e4', place: 'after' }, html }],
});

test('[CHANGE-ID-001] the element ids a change creates are worked out from it', () => {
  const base = Canvas.create();
  base.apply(
    [
      { type: 'addFrame', id: 'F', page: 'p1' },
      { type: 'setDocument', frame: 'F', html: '<p>base</p>' },
    ],
    { author: ana, at: 1 },
  );
  const file = base.toJsonWithAssets();
  const before = ids(base);
  const made = (canvas: Canvas) => ids(canvas).filter((id) => !before.includes(id));

  // Two copies each make a change in the same frame, neither seeing the other's.
  const x = change('change-x', insert('<p>x</p><p>2</p>'));
  const y = change('change-y', insert('<p>y</p>'));
  const one = copy(file);
  applyChange(x, one.holder);
  const two = copy(file);
  applyChange(y, two.holder);
  const fromX = made(one.canvas);
  const fromY = made(two.canvas);
  expect(fromX).toHaveLength(2);
  expect(fromY).toHaveLength(1);
  expect(fromX.filter((id) => fromY.includes(id))).toEqual([]);
  expect([...fromX, ...fromY].every((id) => id >= CHANGE_IDS)).toBe(true);
  expect(one.canvas.element('F', `e${fromX[0]}`).tag).toBe('p');

  // Applied in the same order, the changes leave every copy the same, with the same ids.
  applyChange(y, one.holder);
  const three = copy(file);
  applyChange(x, three.holder);
  const reverse = applyChange(y, three.holder);
  expect(three.canvas.toJsonWithAssets()).toBe(one.canvas.toJsonWithAssets());
  expect(made(three.canvas)).toEqual(expect.arrayContaining([...fromX, ...fromY]));

  // The reverse takes the elements out; its own reverse gives them their ids back.
  const all = ids(three.canvas);
  const redo = applyChange(reverse, three.holder);
  expect(made(three.canvas)).toEqual(fromX);
  applyChange(redo, three.holder);
  expect(ids(three.canvas)).toEqual(all);

  for (const c of [base, one.canvas, two.canvas, three.canvas]) c.free();
});

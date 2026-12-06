import { describe, expect, test } from 'vitest';

import { align, distribute, pack, roundToPixel, tidy, type Placed } from './arrange.ts';

const box = (id: string, x: number, y: number, width = 100, height = 100): Placed => ({
  id,
  x,
  y,
  width,
  height,
});

describe('[CANVAS-STAGE-022] align and distribute', () => {
  const boxes = [box('a', 0, 0, 100, 50), box('b', 200, 40, 50, 100), box('c', 120, 300, 30, 30)];

  test('align to the selection’s bounds; frames already there are left out', () => {
    expect(align(boxes, 'left')).toEqual([
      { id: 'b', x: 0, y: 40 },
      { id: 'c', x: 0, y: 300 },
    ]);
    expect(align(boxes, 'right')).toEqual([
      { id: 'a', x: 150, y: 0 },
      { id: 'c', x: 220, y: 300 },
    ]);
    expect(align(boxes, 'middle')).toEqual([
      { id: 'a', x: 0, y: 140 },
      { id: 'b', x: 200, y: 115 },
      { id: 'c', x: 120, y: 150 },
    ]);
  });

  test('align needs two frames', () => {
    expect(align([box('a', 5, 5)], 'left')).toEqual([]);
  });

  test('distribute spacing makes equal gaps, the ends staying', () => {
    const row = [box('a', 0, 0, 100), box('b', 130, 0, 50), box('c', 400, 0, 100)];
    // Span 500, sizes 250: two gaps of 125.
    expect(distribute(row, 'horizontal')).toEqual([{ id: 'b', x: 225, y: 0 }]);
  });

  test('distribute centres spaces the middles evenly', () => {
    const row = [box('a', 0, 0, 100), box('b', 100, 0, 20), box('c', 300, 0, 100)];
    // Middles 50 and 350: b's middle goes to 200.
    expect(distribute(row, 'centers')).toEqual([{ id: 'b', x: 190, y: 0 }]);
  });

  test('distribute needs three frames, and results are whole px', () => {
    expect(distribute([box('a', 0, 0), box('b', 300, 0)], 'horizontal')).toEqual([]);
    const row = [box('a', 0, 0, 10), box('b', 50, 0, 10), box('c', 101, 0, 10)];
    expect(distribute(row, 'horizontal')).toEqual([{ id: 'b', x: 51, y: 0 }]);
  });
});

describe('[CANVAS-STAGE-023] tidy, pack and round', () => {
  test('tidy makes a grid from the bounds’ top-left with the average gap', () => {
    const messy = [box('a', 0, 0), box('b', 140, 10), box('c', 5, 150), box('d', 150, 170)];
    // Gaps: 40 and 45 in the rows, 40 between them → 42 (rounded average).
    const moved = new Map(tidy(messy).map((m) => [m.id, m]));
    expect(moved.get('a')).toBeUndefined();
    expect(moved.get('b')).toEqual({ id: 'b', x: 142, y: 0 });
    expect(moved.get('c')).toEqual({ id: 'c', x: 0, y: 142 });
    expect(moved.get('d')).toEqual({ id: 'd', x: 142, y: 142 });
  });

  test('tidy uses a gap of 40 when frames overlap', () => {
    const overlapping = [box('a', 0, 0), box('b', 50, 0)];
    expect(tidy(overlapping)).toEqual([{ id: 'b', x: 140, y: 0 }]);
  });

  test('pack sets frames side by side from the first', () => {
    const row = [box('b', 300, 0, 50), box('a', 10, 20, 100), box('c', 500, 0, 10)];
    expect(pack(row, 'horizontal')).toEqual([
      { id: 'b', x: 110, y: 0 },
      { id: 'c', x: 160, y: 0 },
    ]);
    expect(pack(row, 'vertical')).toEqual([
      { id: 'a', x: 10, y: 200 },
      { id: 'c', x: 500, y: 100 },
    ]);
  });

  test('round to pixel rounds the box, sizes at least 1', () => {
    expect(roundToPixel([box('a', 0.4, 1.6, 10.5, 0.2), box('b', 1, 2, 3, 4)])).toEqual([
      { id: 'a', x: 0, y: 2, width: 11, height: 1 },
    ]);
  });
});

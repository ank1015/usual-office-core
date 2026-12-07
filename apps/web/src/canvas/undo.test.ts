import { expect, test } from 'vitest';
import type { Op } from '@usual-office/core/canvas';

import { MAX_STEPS, UndoHistory } from './undo.ts';

const op = (x: number): Op[] => [{ type: 'updateFrame', frame: 'f1', x }];

test('[CANVAS-EDIT-045] batches with one key within 1,500 ms join one step', () => {
  const h = new UndoHistory();
  h.record(op(1), [], 'nudge:frames:f1', 0);
  h.record(op(2), [], 'nudge:frames:f1', 1000);
  h.record(op(3), [], 'nudge:frames:f1', 2400);
  h.record(op(4), [], 'nudge:frames:f1', 4500);
  expect(h.takeUndo()?.reverses).toEqual([op(4)]);
  expect(h.takeUndo()?.reverses).toEqual([op(1), op(2), op(3)]);
  expect(h.canUndo).toBe(false);
});

test('[CANVAS-EDIT-045] a text editing session is one step, however long its pauses', () => {
  const h = new UndoHistory();
  const key = 'text:f1:e1:s1';
  h.record(op(1), [], key, 0);
  h.record(op(2), [], key, 5000);
  h.record(op(3), [], key, 60_000);
  h.record(op(4), [], 'text:f1:e1:s2', 60_100);
  expect(h.takeUndo()?.reverses).toEqual([op(4)]);
  expect(h.takeUndo()?.reverses).toEqual([op(1), op(2), op(3)]);
  expect(h.canUndo).toBe(false);
});

test('[CANVAS-STAGE-034] an empty reverse adds no step; a new step clears redo', () => {
  const h = new UndoHistory();
  h.record([], [], undefined, 0);
  expect(h.canUndo).toBe(false);
  h.record(op(1), [], undefined, 0);
  const step = h.takeUndo();
  if (step) h.pushRedo(step);
  expect(h.canRedo).toBe(true);
  h.record(op(2), [], undefined, 10);
  expect(h.canRedo).toBe(false);
});

test('[CANVAS-EDIT-045] at most 100 steps; keys differ, no join', () => {
  const h = new UndoHistory();
  for (let i = 0; i < MAX_STEPS + 5; i++) h.record(op(i), [], undefined, i);
  let n = 0;
  while (h.takeUndo()) n++;
  expect(n).toBe(MAX_STEPS);
  h.record(op(1), [], 'a', 0);
  h.record(op(2), [], 'b', 1);
  expect(h.takeUndo()?.reverses).toEqual([op(2)]);
});

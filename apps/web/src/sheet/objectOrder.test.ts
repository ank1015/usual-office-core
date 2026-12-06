import type { Chart, Drawing } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import { arrangeOp, arranged, objectStack } from './objectOrder.ts';

const chart = (id: string, z?: number) => ({ id, ...(z === undefined ? {} : { z }) }) as Chart;
const drawing = (id: string, z?: number) => ({ id, ...(z === undefined ? {} : { z }) }) as Drawing;
const ids = (stack: { id: string }[]) => stack.map((o) => o.id);

describe('one stack of a sheet’s charts and drawings (SHEETS-OBJECTS-005)', () => {
  test('is by z, charts under drawings where z is the same, each in its list’s order', () => {
    expect(ids(objectStack([chart('c1'), chart('c2')], [drawing('d1'), drawing('d2')]))).toEqual([
      'c1',
      'c2',
      'd1',
      'd2',
    ]);
    expect(ids(objectStack([chart('c1', 3), chart('c2', 1)], [drawing('d1', 2)]))).toEqual([
      'c2',
      'd1',
      'c1',
    ]);
  });

  test('each command moves an object past every other kind', () => {
    const stack = objectStack([chart('c1', 1)], [drawing('d1', 2), drawing('d2', 3)]);
    const c1 = { kind: 'chart', id: 'c1' } as const;
    const d2 = { kind: 'drawing', id: 'd2' } as const;
    expect(arranged(stack, c1, 'front')).toBe(2);
    expect(arranged(stack, c1, 'forward')).toBe(1);
    expect(arranged(stack, c1, 'backward')).toBeUndefined();
    expect(arranged(stack, c1, 'back')).toBeUndefined();
    expect(arranged(stack, d2, 'back')).toBe(0);
    expect(arranged(stack, d2, 'backward')).toBe(1);
    expect(arranged(stack, d2, 'front')).toBeUndefined();
    expect(arrangeOp('s', stack, d2, 'back')).toEqual({
      type: 'reorderObject',
      sheet: 's',
      object: d2,
      to: 0,
    });
    expect(arrangeOp('s', stack, d2, 'forward')).toBeUndefined();
  });
});

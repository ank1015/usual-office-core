import type { PivotTable } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { placeField, removeEverywhere, removeField } from './model.ts';

const kinds = () => 'number' as const;

const pivot: PivotTable = {
  id: 'p',
  anchor: { row: 0, col: 0 },
  source: { type: 'missing' },
  rows: [0, 1],
  columns: [],
  measures: [
    { field: 2, aggregate: 'sum' },
    { field: 3, aggregate: 'sum' },
  ],
  filters: [],
  valueFilters: [{ field: 1, measure: 1, condition: { type: 'greater', value: 5 } }],
};

test('a value filter follows its value field, and goes with it or with its field', () => {
  // The value field it reads moved first: the filter reads it there.
  const moved = placeField(pivot, 3, 'values', 0, kinds, { area: 'values', index: 1 });
  expect(moved.valueFilters).toEqual([
    { field: 1, measure: 0, condition: { type: 'greater', value: 5 } },
  ]);
  // Another value field removed before it: it moves up.
  expect(removeField(pivot, 'values', 0).valueFilters?.[0]?.measure).toBe(0);
  // Its value field removed, or its field out of Rows: it goes.
  expect(removeField(pivot, 'values', 1).valueFilters).toBeUndefined();
  expect(removeEverywhere(pivot, 1).valueFilters).toBeUndefined();
  expect(placeField(pivot, 1, 'filters', undefined, kinds).valueFilters).toBeUndefined();
  // From Rows to Columns, it stays.
  expect(placeField(pivot, 1, 'columns', undefined, kinds).valueFilters).toHaveLength(1);
});

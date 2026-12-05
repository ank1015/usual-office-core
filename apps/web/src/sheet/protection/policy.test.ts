import { expect, test } from 'vitest';
import { selectableLine } from './policy.ts';

test('SHEETS-PROTECT-001 selection skips adjacent and overlapping locked or unlocked spans', () => {
  const areas = [
    { startRow: 0, endRow: 99, startCol: 3, endCol: 4 },
    { startRow: 1, endRow: 2, startCol: 2, endCol: 3 },
  ];
  expect(selectableLine(areas, 1, 0, 'col', 1, true)).toBe(2);
  expect(selectableLine(areas, 1, 4, 'col', -1, false)).toBe(1);
  expect(selectableLine(areas, 1, 2, 'col', 1, false)).toBe(5);
  expect(selectableLine(areas, 1, 5, 'col', 1, true)).toBeUndefined();
});

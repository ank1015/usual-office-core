import { expect, test } from 'vitest';
import { type Sequence, sequenceValue } from './sequence.ts';

const settings: Sequence = { across: false, kind: 'linear', unit: 'day', step: 2, stop: undefined };

test('SHEETS-HOME-UI-001 evaluates the requested linear and growth step', () => {
  expect(sequenceValue(10, 3, { ...settings, step: -0.5 })).toBe(8.5);
  expect(sequenceValue(3, 4, { ...settings, kind: 'growth' })).toBe(48);
});

test('SHEETS-HOME-UI-001 date steps skip weekends and clamp the day in shorter months', () => {
  // 2025-01-31 (Friday) and 2025-02-03 (Monday).
  expect(sequenceValue(45688, 1, { ...settings, kind: 'date', unit: 'weekday', step: 1 })).toBe(
    45691,
  );
  expect(sequenceValue(45691, 1, { ...settings, kind: 'date', unit: 'weekday', step: -1 })).toBe(
    45688,
  );
  expect(sequenceValue(45688, 1, { ...settings, kind: 'date', unit: 'month', step: 1 })).toBe(
    45716,
  );
  expect(sequenceValue(45688, 1, { ...settings, kind: 'date', unit: 'year', step: 1 })).toBe(46053);
});

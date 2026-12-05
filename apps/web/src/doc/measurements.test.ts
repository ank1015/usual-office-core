import { expect, test } from 'vitest';

import { measurePoints } from './measurements.ts';

test('[DOCS-LAYOUT-006] measurements convert explicit units and reject partial numbers', () => {
  expect(measurePoints('2 cm', 'in')).toBeCloseTo(56.6929, 4);
  expect(measurePoints('1.5"', 'pt')).toBe(108);
  expect(measurePoints('1.5″', 'pt')).toBe(108);
  expect(measurePoints('1 in', 'pt')).toBe(72);
  expect(measurePoints('12 pt', 'in')).toBe(12);
  expect(measurePoints('-1', 'in')).toBe(-72);
  expect(measurePoints('25.4 mm', 'pt')).toBeCloseTo(72);
  expect(measurePoints('1 pc', 'pt')).toBe(12);
  for (const invalid of ['', '2 cm please', '2e5', 'Infinity', '1.5.2']) {
    expect(measurePoints(invalid, 'pt')).toBeUndefined();
  }
});

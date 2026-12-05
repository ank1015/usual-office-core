import { describe, expect, test } from 'vitest';

import { functionCatalog, Workbook } from '@usual-office/core/sheets';
import type { FunctionCategory } from '@usual-office/core/sheets';

/** A cell of numbers, as the engine lists it. */
const cell = (row: number, col: number, input: string, n: number) => ({
  row,
  col,
  input,
  value: { type: 'number', value: n },
  display: String(n),
});

describe('the function library through the wasm engine', () => {
  test('[SHEETS-FORMULA-014] lists Excel functions with their category, syntax and description', () => {
    const catalog = functionCatalog();
    const sum = catalog.find((f) => f.name === 'SUM');
    expect(sum).toEqual({
      name: 'SUM',
      category: 'Math',
      syntax: 'SUM(number1, [number2], …)',
      description: 'Adds all the numbers in a range of cells.',
    });
    expect(catalog.map((f) => f.name)).not.toContain('SPLIT');
    expect(catalog.map((f) => f.name)).not.toContain('ARRAYFORMULA');
    const categories = new Set<FunctionCategory>(catalog.map((f) => f.category));
    expect([...categories].toSorted()).toEqual([
      'Compatibility',
      'Database',
      'Date',
      'Engineering',
      'Financial',
      'Info',
      'Logical',
      'Lookup',
      'Math',
      'Statistical',
      'Text',
    ]);
    expect(new Set(catalog.map((f) => f.name)).size).toBe(catalog.length);
    for (const f of catalog) {
      expect(f.syntax.startsWith(`${f.name}(`), f.name).toBe(true);
      expect(f.description.endsWith('.'), f.name).toBe(true);
    }
  });

  test('gives TODAY the time of the last change', () => {
    using workbook = Workbook.create();
    const sheet = workbook.sheets()[0]?.id ?? '';
    workbook.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '=TODAY()' });
    const [today] = workbook.cells(sheet);
    const now = new Date();
    // Days since 1899-12-30, in local time.
    const expected = Math.floor(
      (now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000 + 25_569,
    );
    expect(today?.value).toEqual({ type: 'number', value: expected });

    workbook.setClock({ unixMs: Date.UTC(2020, 0, 2, 18), utcOffsetMinutes: 0 });
    expect(workbook.cells(sheet)[0]?.value).toEqual({ type: 'number', value: 43_832 });
  });

  test('lists the cells an array formula spills into, with an empty input', () => {
    using workbook = Workbook.create();
    const sheet = workbook.sheets()[0]?.id ?? '';
    workbook.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '=SEQUENCE(2, 2)' });
    expect(workbook.cells(sheet)).toEqual([
      cell(0, 0, '=SEQUENCE(2, 2)', 1),
      cell(0, 1, '', 2),
      cell(1, 0, '', 3),
      cell(1, 1, '', 4),
    ]);
  });
});

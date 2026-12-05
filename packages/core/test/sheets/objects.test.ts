import { describe, expect, test } from 'vitest';

import { CoreError, Workbook, workbookFileVersion } from '@usual-office/core/sheets';
import type { ChartSpec, Op } from '@usual-office/core/sheets';

const sheet = 'sheet-1';

function filled(rows: string[][]): Workbook {
  const workbook = Workbook.create();
  rows.forEach((inputs, row) => {
    inputs.forEach((input, col) => {
      if (input !== '') workbook.apply({ type: 'setCell', sheet, row, col, input });
    });
  });
  return workbook;
}

function refusal(workbook: Workbook, op: Op): string {
  try {
    workbook.apply(op);
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return (error as CoreError).code;
  }
  throw new Error('the operation was applied');
}

const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

describe('links', () => {
  test('a cell links to a URL, with text typed into it', () => {
    using workbook = Workbook.create();
    workbook.apply({
      type: 'setLink',
      sheet,
      row: 0,
      col: 0,
      url: 'https://example.com',
      text: 'Example',
    });
    expect(workbook.links(sheet)).toEqual([{ row: 0, col: 0, url: 'https://example.com' }]);
    expect(workbook.cells(sheet)[0]?.input).toBe('Example');
    workbook.apply({ type: 'setLink', sheet, row: 0, col: 0, url: null });
    expect(workbook.links(sheet)).toEqual([]);
    expect(
      refusal(workbook, { type: 'setLink', sheet, row: 0, col: 0, url: 'javascript:void 0' }),
    ).toBe('invalid_link');
  });
});

describe('comments', () => {
  test('a thread with replies, edited and resolved', () => {
    using workbook = Workbook.create();
    workbook.apply({
      type: 'addComment',
      sheet,
      row: 1,
      col: 1,
      id: 'c1',
      author: 'Ana',
      text: 'Right?',
      at: 1000,
    });
    workbook.apply({
      type: 'replyComment',
      thread: 'c1',
      id: 'c2',
      author: 'Ben',
      text: 'Yes',
      at: 2000,
    });
    workbook.apply({ type: 'editComment', id: 'c2', text: 'Yes!', at: 3000 });
    workbook.apply({ type: 'resolveThread', thread: 'c1', resolved: true });
    expect(workbook.comments(sheet)).toEqual([
      {
        id: 'c1',
        row: 1,
        col: 1,
        resolved: true,
        messages: [
          { id: 'c1', author: 'Ana', text: 'Right?', at: 1000 },
          { id: 'c2', author: 'Ben', text: 'Yes!', at: 2000, editedAt: 3000 },
        ],
      },
    ]);
    workbook.apply({ type: 'deleteComment', id: 'c1' });
    expect(workbook.comments(sheet)).toEqual([]);
    expect(refusal(workbook, { type: 'deleteComment', id: 'c1' })).toBe('unknown_object');
  });
});

describe('filters and sorting', () => {
  test('a filter hides rows by values and conditions, and follows edits', () => {
    using workbook = filled([
      ['Name', 'Amount'],
      ['apple', '10'],
      ['pear', '25'],
      ['fig', ''],
    ]);
    expect(workbook.filter(sheet)).toBeNull();
    workbook.apply({ type: 'setFilter', sheet, range: range(0, 0, 3, 1) });
    workbook.apply({
      type: 'setFilterCriteria',
      sheet,
      column: 1,
      criteria: { condition: { type: 'greaterThan', value: 20 } },
    });
    expect(workbook.filteredRows(sheet)).toEqual([1, 3]);
    workbook.apply({ type: 'setCell', sheet, row: 1, col: 1, input: '50' });
    expect(workbook.filteredRows(sheet)).toEqual([3]);
    workbook.apply({
      type: 'setFilterCriteria',
      sheet,
      column: 0,
      criteria: { hiddenValues: ['pear'] },
    });
    expect(workbook.filteredRows(sheet)).toEqual([2, 3]);
    expect(workbook.filter(sheet)).toEqual({
      range: range(0, 0, 3, 1),
      criteria: [
        { column: 0, criteria: { hiddenValues: ['pear'] } },
        { column: 1, criteria: { condition: { type: 'greaterThan', value: 20 } } },
      ],
    });
    expect(
      refusal(workbook, {
        type: 'setFilterCriteria',
        sheet,
        column: 5,
        criteria: { condition: { type: 'isEmpty' } },
      }),
    ).toBe('invalid_filter');
  });

  test('sorting a range moves its rows and translates their formulas', () => {
    using workbook = filled([
      ['Name', 'Amount', 'Double'],
      ['b', '2', '=B2*2'],
      ['a', '3', '=B3*2'],
      ['c', '1', '=B4*2'],
    ]);
    workbook.apply({
      type: 'sortRange',
      sheet,
      range: range(0, 0, 3, 2),
      keys: [{ column: 1, ascending: true }],
      hasHeader: true,
    });
    const at = (row: number, col: number) =>
      workbook.cells(sheet).find((c) => c.row === row && c.col === col)?.input;
    expect([at(1, 0), at(2, 0), at(3, 0)]).toEqual(['c', 'b', 'a']);
    expect([at(1, 2), at(2, 2), at(3, 2)]).toEqual(['=B2*2', '=B3*2', '=B4*2']);
  });
});

describe('tables', () => {
  test('a table named from its header row, with typed columns', () => {
    using workbook = filled([
      ['Name', 'Done'],
      ['Ana', 'TRUE'],
    ]);
    workbook.apply({
      type: 'addTable',
      sheet,
      id: 't1',
      range: range(0, 0, 1, 1),
      name: 'Tasks',
      hasHeader: true,
    });
    workbook.apply({
      type: 'setTableColumn',
      table: 't1',
      column: 1,
      columnType: { type: 'checkbox' },
    });
    workbook.apply({ type: 'setTableStyle', table: 't1', style: { color: '#0B8043' } });
    expect(workbook.tables(sheet)).toEqual([
      {
        id: 't1',
        name: 'Tasks',
        range: range(0, 0, 1, 1),
        hasHeader: true,
        columns: [
          { name: 'Name', columnType: { type: 'auto' } },
          { name: 'Done', columnType: { type: 'checkbox' } },
        ],
        style: { color: '#0b8043' },
      },
    ]);
    workbook.apply({ type: 'insertRows', sheet, at: 1, count: 1 });
    expect(workbook.tables(sheet)[0]?.range).toEqual(range(0, 0, 2, 1));
    expect(
      refusal(workbook, {
        type: 'addTable',
        sheet,
        id: 't2',
        range: range(5, 0, 6, 0),
        name: 'tasks',
        hasHeader: true,
      }),
    ).toBe('duplicate_table_name');
  });
});

describe('charts', () => {
  test('a chart floats on the sheet and its data is read for drawing', () => {
    using workbook = filled([
      ['Month', 'Sales'],
      ['Jan', '10'],
      ['Feb', '20'],
    ]);
    const spec: ChartSpec = {
      kind: 'column',
      title: 'Sales',
      labels: { sheet, range: range(0, 0, 2, 0) },
      series: [{ range: { sheet, range: range(0, 1, 2, 1) }, color: '#4285F4' }],
      header: true,
    };
    workbook.apply({
      type: 'addChart',
      sheet,
      id: 'c1',
      spec,
      anchor: { row: 0, col: 3, dx: 0, dy: 0 },
      width: 400,
      height: 300,
    });
    const [chart] = workbook.charts(sheet);
    expect(chart?.spec.series[0]?.color).toBe('#4285f4');
    expect(chart?.anchor).toEqual({ row: 0, col: 3, dx: 0, dy: 0 });
    expect(workbook.chartData(sheet, 'c1')).toEqual({
      labels: ['Jan', 'Feb'],
      x: [null, null],
      series: [{ name: 'Sales', values: [10, 20], color: '#4285f4', rightAxis: false }],
    });
    workbook.apply({
      type: 'moveChart',
      chart: 'c1',
      anchor: { row: 5, col: 0, dx: 2, dy: 2 },
      width: 200,
      height: 100,
    });
    workbook.apply({ type: 'removeChart', chart: 'c1' });
    expect(workbook.charts(sheet)).toEqual([]);
    expect(() => workbook.chartData(sheet, 'c1')).toThrow(CoreError);
  });
});

describe('the file', () => {
  test('keeps every object in the current workbook format', () => {
    expect(workbookFileVersion()).toBe(2);
    using workbook = filled([['a', '1']]);
    workbook.apply({ type: 'setLink', sheet, row: 0, col: 0, url: 'example.com' });
    workbook.apply({
      type: 'addComment',
      sheet,
      row: 0,
      col: 1,
      id: 'c',
      author: 'Ana',
      text: 'hi',
      at: 1,
    });
    workbook.apply({ type: 'setFilter', sheet, range: range(0, 0, 0, 1) });
    workbook.apply({
      type: 'addTable',
      sheet,
      id: 't',
      range: range(2, 0, 3, 1),
      name: 'T',
      hasHeader: false,
    });
    using copy = Workbook.fromJson(workbook.toJson());
    expect(copy.toJson()).toBe(workbook.toJson());
    expect(copy.links(sheet)).toEqual(workbook.links(sheet));
    expect(copy.comments(sheet)).toEqual(workbook.comments(sheet));
    expect(copy.filter(sheet)).toEqual(workbook.filter(sheet));
    expect(copy.tables(sheet)).toEqual(workbook.tables(sheet));
  });
});

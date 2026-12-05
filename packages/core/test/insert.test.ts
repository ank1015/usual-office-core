import { expect, test } from 'vitest';

import {
  CoreError,
  insertChartCatalog,
  shapeCatalog,
  Workbook,
  type ChartKind,
  type ChartOptions,
  type Range,
} from '../src/index.ts';

const sheet = 'sheet-1';
const range = (startRow: number, startCol: number, endRow: number, endCol: number): Range => ({
  startRow,
  startCol,
  endRow,
  endCol,
});
const anchor = { row: 0, col: 10, dx: 0, dy: 0 };
const data = (col: number) => ({ sheet, range: range(0, col, 3, col) });

function write(book: Workbook, cells: string[][]) {
  for (const [row, values] of cells.entries()) {
    for (const [col, input] of values.entries()) {
      book.apply({ type: 'setCell', sheet, row, col, input });
    }
  }
}

test('checkbox formatting retains inputs and a refused toggle is atomic', () => {
  using book = Workbook.create();
  write(book, [['TRUE', '=TRUE()', 'keep']]);
  book.apply({ type: 'setCheckboxes', sheet, ranges: [range(0, 0, 0, 2)], enabled: true });
  const before = book.toJson();
  expect(() => {
    book.apply({ type: 'toggleCheckboxes', sheet, ranges: [range(0, 0, 0, 1)] });
  }).toThrow(CoreError);
  expect(book.toJson()).toBe(before);
  book.apply({ type: 'clearSelection', sheet, ranges: [range(0, 0, 0, 2)], mode: 'formats' });
  expect(book.formats(sheet)).toEqual([]);
  expect(book.cells(sheet).map(({ input }) => input)).toEqual(['TRUE', '=TRUE()', 'keep']);
});

test('pictures are kept offline, follow their row and are taken out by Clear Contents', () => {
  using book = Workbook.create();
  write(book, [['10'], ['1']]);
  // A one-pixel GIF, as base64.
  const bytes = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  book.apply({
    type: 'setDrawing',
    sheet,
    drawing: {
      id: 'image',
      placement: { type: 'inCell', cell: { row: 0, col: 0 } },
      content: { type: 'picture', format: 'gif', bytes, altText: 'One pixel' },
    },
  });
  using reopened = Workbook.fromJson(book.toJson());
  reopened.apply({
    type: 'sortRange',
    sheet,
    range: range(0, 0, 1, 0),
    keys: [{ column: 0, ascending: true }],
    hasHeader: false,
  });
  expect(reopened.drawings(sheet)).toEqual([
    {
      id: 'image',
      placement: { type: 'inCell', cell: { row: 1, col: 0 } },
      content: { type: 'picture', format: 'gif', bytes, altText: 'One pixel' },
    },
  ]);
  reopened.apply({ type: 'clearSelection', sheet, ranges: [range(1, 0, 1, 0)], mode: 'contents' });
  expect(reopened.drawings(sheet)).toEqual([]);
  expect(shapeCatalog().map(({ group }) => group)).toContain('Flowchart');
});

test('components round-trip through wasm, move, update fallback, and refuse invalid input', () => {
  using book = Workbook.create();
  write(book, [
    ['Metric', 'Value'],
    ['Sales', '120'],
  ]);
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  book.apply({
    type: 'setComponent',
    sheet,
    component: {
      id: 'comp-1',
      title: 'Sales Card',
      placement: { type: 'inRange', range: range(0, 3, 4, 6) },
      html: '<div id="out"></div>',
      fallback: { altText: 'Sales summary', image: { format: 'png', bytes: png } },
    },
  });
  expect(book.components(sheet)).toHaveLength(1);
  book.apply({
    type: 'moveComponent',
    sheet,
    id: 'comp-1',
    placement: { type: 'inRange', range: range(1, 3, 5, 7) },
  });
  book.apply({
    type: 'setComponentFallback',
    sheet,
    id: 'comp-1',
    fallback: { altText: 'Updated summary' },
  });
  using reopened = Workbook.fromJson(book.toJson());
  const [comp] = reopened.components(sheet);
  expect(comp?.title).toBe('Sales Card');
  expect(comp?.placement).toEqual({ type: 'inRange', range: range(1, 3, 5, 7) });
  expect(comp?.fallback).toEqual({ altText: 'Updated summary' });

  expect(() => {
    reopened.apply({
      type: 'setComponent',
      sheet,
      component: {
        id: 'bad',
        title: '   ',
        placement: { type: 'inRange', range: range(0, 0, 1, 1) },
        html: '',
      },
    });
  }).toThrow(CoreError);

  reopened.apply({ type: 'removeComponent', sheet, id: 'comp-1' });
  expect(reopened.components(sheet)).toEqual([]);
});

test('pivot fields follow structural edits across sheets and the file keeps its slicer', () => {
  using book = Workbook.create();
  write(book, [
    ['Type', 'Sale'],
    ['Book', '12'],
    ['Tools', '5'],
    ['Book', '9'],
  ]);
  book.apply({ type: 'addSheet', id: 'report', name: 'Report' });
  book.apply({
    type: 'setPivotTable',
    sheet: 'report',
    pivot: {
      id: 'report',
      source: { type: 'range', sheet, range: range(0, 0, 3, 1) },
      anchor: { row: 1, col: 1 },
      rows: [0],
      columns: [],
      measures: [
        { field: 1, aggregate: 'average' },
        { field: 1, aggregate: 'countNumbers' },
      ],
      filters: [],
    },
  });
  book.apply({
    type: 'setSlicer',
    sheet: 'report',
    slicer: {
      id: 'filter',
      pivots: ['report'],
      field: 0,
      selected: [{ type: 'text', value: 'BOOK' }],
      anchor,
      width: 140,
      height: 140,
    },
  });
  book.apply({ type: 'insertColumns', sheet, at: 1, count: 1 });
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.pivotData('report', 'report').grandTotals).toEqual([10.5, 2]);
  expect(reopened.slicerValues('report', 'filter')).toEqual([
    { type: 'text', value: 'Book' },
    { type: 'text', value: 'Tools' },
  ]);
  reopened.apply({ type: 'removeSheet', sheet });
  expect(reopened.slicers('report')).toEqual([]);
  expect(reopened.pivotData('report', 'report').values).toEqual([]);
});

test('gallery options produce bubble sizes, waterfalls, hierarchies and whiskers', () => {
  using book = Workbook.create();
  write(book, [
    ['A', '3', '2'],
    ['A', '-1', '4'],
    ['B', '7', '9'],
    ['B', '9', '16'],
  ]);
  function add(kind: ChartKind, options: ChartOptions = {}, labels = data(0)) {
    book.apply({
      type: 'addChart',
      sheet,
      id: kind,
      spec: {
        kind,
        labels,
        series: [{ range: data(1), rightAxis: false }],
        insertOptions: options,
      },
      anchor,
      width: 350,
      height: 200,
    });
    return book.insertChartData(sheet, kind);
  }

  expect(insertChartCatalog()).toHaveLength(36);
  expect(add('bubble', { bubbleSizes: data(2) }, data(2))).toMatchObject({
    type: 'bubble',
    sizes: [2, 4, 9, 16],
  });
  expect(add('waterfall', { totalPoints: [3] })).toEqual({
    type: 'waterfall',
    labels: ['A', 'A', 'B', 'B'],
    points: [
      { start: 0, end: 3, total: false },
      { start: 3, end: 2, total: false },
      { start: 2, end: 9, total: false },
      { start: 0, end: 9, total: true },
    ],
  });
  expect(add('sunburst', { hierarchy: [data(0), data(2)] })).toMatchObject({
    type: 'hierarchy',
    nodes: [
      { label: 'A', value: 3, children: [{ label: '2', value: 3 }] },
      { label: 'B', value: 16 },
    ],
  });
  expect(add('boxAndWhisker')).toEqual({
    type: 'boxAndWhisker',
    boxes: [
      {
        // Excel's exclusive median: the medians of the lower and upper halves.
        mean: 4.5,
        firstQuartile: 1,
        median: 5,
        thirdQuartile: 8,
        lowerWhisker: -1,
        upperWhisker: 9,
        outliers: [],
      },
    ],
  });
  expect(add('pareto')).toMatchObject({
    type: 'pareto',
    points: [
      { label: 'B', count: 16 },
      { label: 'A', count: 3, cumulative: 1 },
    ],
  });
});

test('histograms bin as Excel does and boxes take quartiles by exclusive median', () => {
  using book = Workbook.create();
  write(
    book,
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '100'].map((value) => [value]),
  );
  const chart = (id: string, kind: ChartKind, endRow: number) =>
    book.apply({
      type: 'addChart',
      sheet,
      id,
      spec: {
        kind,
        series: [{ range: { sheet, range: range(0, 0, endRow, 0) }, rightAxis: false }],
      },
      anchor,
      width: 300,
      height: 200,
    });
  chart('bins', 'histogram', 9);
  chart('box', 'boxAndWhisker', 9);
  chart('odd', 'boxAndWhisker', 8);
  // Scott's rule gives 3 bins over 1 to 100; each holds its end.
  const bins = book.insertChartData(sheet, 'bins');
  expect(bins.type === 'histogram' && bins.bins.map(({ count }) => count)).toEqual([9, 0, 1]);
  expect(book.insertChartData(sheet, 'box')).toEqual({
    type: 'boxAndWhisker',
    boxes: [
      {
        mean: 14.5,
        firstQuartile: 3,
        median: 5.5,
        thirdQuartile: 8,
        lowerWhisker: 1,
        upperWhisker: 9,
        outliers: [100],
      },
    ],
  });
  const odd = book.insertChartData(sheet, 'odd');
  expect(odd.type === 'boxAndWhisker' && odd.boxes[0]).toMatchObject({
    firstQuartile: 2.5,
    median: 5,
    thirdQuartile: 7.5,
  });
});

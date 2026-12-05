import { describe, expect, test } from 'vitest';

import { bookOf, metaOf, scriptWorld } from './harness.ts';

function world() {
  const book = bookOf({
    Data: [
      ['Region', 'Units', 'Price', 'Revenue'],
      ['EU', 10, 2, '=B2*C2'],
      ['US', 20, 3, '=B3*C3'],
      [null, null, null, null],
      ['Note below', null, null, null],
    ],
  });
  return scriptWorld([{ meta: metaOf('book-1', 'Sales'), book }]);
}

const open = `const wb = await workbooks.open('book-1'); const data = wb.sheet('Data');`;

describe('tables', () => {
  test('are made over a block, read as rows by header, and grow', async () => {
    const { run, ops } = world();
    const result = await run(`${open}
      const sales = data.addTable('A1:D3', { name: 'Sales', style: 'Medium 4' });
      const made = { id: sales.id, name: sales.name, headers: sales.headers, rows: sales.rows };
      sales.addRows([['APAC', 5, 4], { Region: 'LATAM', units: 1, Price: 9 }]);
      return {
        made,
        tables: data.tables.map((t) => t.name),
        rows: data.table('sales').rows,
        range: sales.range.address,
        data: sales.dataRange.address,
        units: sales.column('Units').values,
        below: data.range('A7').values,
        json: sales,
      };
    `);
    expect(result).toEqual({
      made: {
        id: 'n1',
        name: 'Sales',
        headers: ['Region', 'Units', 'Price', 'Revenue'],
        rows: [
          { Region: 'EU', Units: 10, Price: 2, Revenue: 20 },
          { Region: 'US', Units: 20, Price: 3, Revenue: 60 },
        ],
      },
      tables: ['Sales'],
      rows: [
        { Region: 'EU', Units: 10, Price: 2, Revenue: 20 },
        { Region: 'US', Units: 20, Price: 3, Revenue: 60 },
        { Region: 'APAC', Units: 5, Price: 4, Revenue: 20 },
        { Region: 'LATAM', Units: 1, Price: 9, Revenue: 9 },
      ],
      range: 'Data!A1:D5',
      data: 'Data!A2:D5',
      units: [[10], [20], [5], [1]],
      // The note below the table moved down as it grew over the empty row.
      below: [['Note below']],
      json: { name: 'Sales', address: 'Data!A1:D5' },
    });
    expect(ops('book-1')[0]).toMatchObject({
      type: 'addStyledTable',
      hasHeader: true,
      style: { preset: { family: 'medium', index: 4 } },
    });
  });

  test('get columns, names, styles, sizes, and are taken out', async () => {
    const { run } = world();
    const result = await run(`${open}
      const t = data.addTable('A1:C3');
      t.addColumn('Discount', '=C2*0.1');
      t.addColumn('Flag', [true, false]);
      const columns = t.headers;
      const discount = t.column('Discount').formulas;
      t.rename('Orders');
      t.setStyle('Light 9');
      t.resize('A1:B3');
      const resized = t.range.address;
      t.delete();
      return { name: t === undefined, columns, discount, resized, after: data.tables.length, kept: data.range('A1').values };
    `);
    expect(result).toEqual({
      name: false,
      columns: ['Region', 'Units', 'Price', 'Discount', 'Flag'],
      discount: [['=C2*0.1'], ['=C3*0.1']],
      resized: 'Data!A1:B3',
      after: 0,
      kept: [['Region']],
    });
    await expect(run(`${open} data.addTable('A1:B3', { style: 'Fancy' });`)).rejects.toThrow(
      'There is no table style "Fancy"',
    );
    await expect(
      run(`${open} data.addTable('A1:D3', { name: 'T' }).column('Nope');`),
    ).rejects.toThrow('The table "T" has no column "Nope". Its columns are: "Region"');
  });
});

describe('charts', () => {
  test('are made from data with headers, placed beside it, changed and deleted', async () => {
    const { run, ops } = world();
    const result = await run(`${open}
      const chart = data.addChart({ type: 'column', data: 'A1:C3', title: 'Units and price', legend: 'bottom',
        stacked: true, xAxisTitle: 'Region', yAxisTitle: 'Count', colors: ['#2F6FDE', '#E8A33D'] });
      const before = { id: chart.id, type: chart.type, title: chart.title, at: chart.at };
      chart.update({ type: 'line', title: 'Trend', at: 'H2', width: 600 });
      const after = { type: chart.type, title: chart.title, at: chart.at, list: data.charts.map((c) => c.id) };
      const described = wb.describe().tabs[0].charts;
      chart.delete();
      return { before, after, described, left: data.charts.length };
    `);
    expect(result).toEqual({
      before: { id: 'n1', type: 'column', title: 'Units and price', at: 'E1' },
      after: { type: 'line', title: 'Trend', at: 'H2', list: ['n1'] },
      described: [{ id: 'n1', type: 'line', title: 'Trend', at: 'H2' }],
      left: 0,
    });
    const [add] = ops('book-1');
    expect(add).toEqual({
      type: 'addChart',
      sheet: 'sheet-1',
      id: 'n1',
      spec: {
        kind: 'column',
        series: [
          {
            range: { sheet: 'sheet-1', range: { startRow: 0, startCol: 1, endRow: 2, endCol: 1 } },
            color: '#2F6FDE',
          },
          {
            range: { sheet: 'sheet-1', range: { startRow: 0, startCol: 2, endRow: 2, endCol: 2 } },
            color: '#E8A33D',
          },
        ],
        header: true,
        labels: { sheet: 'sheet-1', range: { startRow: 0, startCol: 0, endRow: 2, endCol: 0 } },
        title: 'Units and price',
        stacking: 'stacked',
        legend: 'bottom',
        xAxisTitle: 'Region',
        yAxisTitle: 'Count',
      },
      anchor: { row: 0, col: 4, dx: 0, dy: 0 },
      width: 480,
      height: 288,
    });
  });

  test("takes a table's name as its data, and series by rows", async () => {
    const { run, ops } = world();
    await run(`${open}
      data.addTable('A1:D3', { name: 'Sales' });
      data.addChart({ type: 'pie', data: 'Sales', at: 'G10', height: 300 });
      data.addChart({ type: 'bar', data: 'A1:C3', seriesByRows: true });
    `);
    const charts = ops('book-1').filter((op) => op.type === 'addChart');
    expect(charts[0]).toMatchObject({
      anchor: { row: 9, col: 6 },
      height: 300,
      spec: { kind: 'pie' },
    });
    expect(charts[0]?.type === 'addChart' && charts[0].spec.series).toHaveLength(3);
    expect(charts[1]).toMatchObject({
      spec: {
        kind: 'bar',
        labels: { range: { startRow: 0, endRow: 0, startCol: 0, endCol: 2 } },
        series: [
          { range: { range: { startRow: 1, endRow: 1 } } },
          { range: { range: { startRow: 2 } } },
        ],
      },
    });
    await expect(run(`${open} data.addChart({ type: 'spider', data: 'A1:B3' });`)).rejects.toThrow(
      "A chart's type is one of: column, bar",
    );
  });
});

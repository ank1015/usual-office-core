import { describe, expect, test } from 'vitest';

import { bookOf, pageWorld } from './harness.ts';

function world(access: 'edit' | 'view' = 'edit') {
  const book = bookOf({
    Data: [
      ['Region', 'Sales'],
      ['EU', 1200],
      ['US', 2000],
    ],
    Inputs: [['Rate', 0.2]],
  });
  book.apply({
    type: 'addStyledTable',
    sheet: 'sheet-1',
    id: 'table-1',
    range: { startRow: 0, startCol: 0, endRow: 2, endCol: 1 },
    name: 'Sales',
    hasHeader: true,
    style: {},
  });
  return pageWorld(book, access);
}

describe("a page's workbook", () => {
  test('reads cells and tables with one await each', async () => {
    const { run } = world();
    const result = await run(`
      const sales = workbook.sheet('Data').table('Sales');
      return {
        name: await workbook.name,
        sheets: (await workbook.sheets).map((s) => s.name),
        sheet: workbook.sheet('Data').name,
        rows: await sales.rows,
        headers: await sales.headers,
        tableName: await sales.name,
        tables: await Promise.all((await workbook.sheet('Data').tables).map((t) => t.name)),
        sales: await sales.column('Sales').values,
        data: await sales.dataRange.address,
        all: await sales.range.rowCount,
        rate: await workbook.range('Inputs!B1').text,
        used: await workbook.sheet('Data').usedRange.address,
        cell: await workbook.sheet('Data').range('A1:B3').cell(1, 1).values,
        row: await workbook.sheet('Data').range('A1:B3').row(2).formulas,
        column: await workbook.sheet('Data').range('A1:B3').column(0).columnCount,
        offset: await workbook.sheet('Data').range('A1').offset(1, 0).resize(2, 2).address,
      };
    `);
    expect(result).toEqual({
      name: 'Page book',
      sheets: ['Data', 'Inputs'],
      sheet: 'Data',
      rows: [
        { Region: 'EU', Sales: 1200 },
        { Region: 'US', Sales: 2000 },
      ],
      headers: ['Region', 'Sales'],
      tableName: 'Sales',
      tables: ['Sales'],
      sales: [[1200], [2000]],
      data: 'Data!A2:B3',
      all: 3,
      rate: [['0.2']],
      used: 'Data!A1:B3',
      cell: [[1200]],
      row: [['US', 2000]],
      column: 1,
      offset: 'Data!A2:B3',
    });
  });

  test('changes cells as one change per call, given to the app', async () => {
    const { run, submitted } = world();
    await run(`
      await workbook.range('Inputs!B1').setValues(0.25);
      await workbook.sheet('Data').table('Sales').addRows([{ Region: 'APAC', Sales: 900 }]);
      await workbook.range('Data!A1:B1').clear();
    `);
    expect(submitted).toEqual([
      [{ type: 'setCell', sheet: 'sheet-Inputs', row: 0, col: 1, input: '0.25' }],
      [
        { type: 'setCell', sheet: 'sheet-1', row: 3, col: 0, input: 'APAC' },
        { type: 'setCell', sheet: 'sheet-1', row: 3, col: 1, input: '900' },
        {
          type: 'resizeTable',
          table: 'table-1',
          range: { startRow: 0, startCol: 0, endRow: 3, endCol: 1 },
        },
      ],
      [
        {
          type: 'clearSelection',
          sheet: 'sheet-1',
          ranges: [{ startRow: 0, startCol: 0, endRow: 0, endCol: 1 }],
          mode: 'contents',
        },
      ],
    ]);
  });

  test('a value set as a property is written too', async () => {
    const { workbook, submitted, run } = world();
    await run(`workbook.range('Inputs!B1').values = 7;`);
    // The page cannot await the setter's promise; the change is made all the same.
    await Promise.resolve();
    expect(submitted).toHaveLength(1);
    expect(workbook).toBeDefined();
  });

  test('has only the Page part of the API', async () => {
    const { run, host } = world();
    await expect(run(`workbook.range('Data!A1').setFormat({ bold: true });`)).rejects.toThrow(
      'PageRange has no setFormat: a page reads cells and tables, and changes them only with setValues, clear and addRows.',
    );
    await expect(run(`workbook.addSheet('X');`)).rejects.toThrow('PageWorkbook has no addSheet');
    await expect(run(`workbook.sheet('Data').getRange('A1');`)).rejects.toThrow(
      'PageSheet has no getRange. Did you mean range(…)?',
    );
    expect(() =>
      host.call('range.setFormat', [{ wb: 'page-book', address: 'Data!A1' }, {}]),
    ).toThrow('range.setFormat is not for pages');
    // A link to a page is the server's, for scripts: a page has none.
    expect(() => host.call('page.preview', [{ wb: 'page-book', tab: 'page-1' }])).toThrow(
      'There is no page.preview.',
    );
    await expect(run(`await workbook.range('A1').values;`)).rejects.toThrow(
      'does not name its sheet',
    );
  });

  test('a view-only workbook refuses changes, and the page sees why', async () => {
    const { run, submitted } = world('view');
    await expect(run(`await workbook.range('Inputs!B1').setValues(1);`)).rejects.toThrow(
      'You may only view "Page book"',
    );
    expect(submitted).toEqual([]);
  });

  test('onChange listeners run when the transport says the workbook changed, until stopped', async () => {
    const { workbook } = world();
    const page = workbook as unknown as {
      onChange(listener: () => void): () => void;
      __changed(): void;
    };
    let calls = 0;
    const stop = page.onChange(() => calls++);
    page['__changed']();
    page['__changed']();
    stop();
    page['__changed']();
    expect(calls).toBe(2);
  });
});

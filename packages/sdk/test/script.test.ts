import { describe, expect, test } from 'vitest';

import { bookOf, metaOf, scriptWorld } from './harness.ts';

const SALES = [
  ['Region', 'Q1', 'Q2'],
  ['EU', 1200, 1500],
  ['US', 2000, 1800],
  ['APAC', 900, 1100],
];

function world() {
  const book = bookOf({ Data: SALES, Notes: [['Kept for later']] });
  return scriptWorld([{ meta: metaOf('book-1', 'Sales 2026'), book }]);
}

describe('a script', () => {
  test('lists, opens and describes a workbook', async () => {
    const { run } = world();
    const result = await run(`
      const [file] = await workbooks.list();
      const wb = await workbooks.open(file.id);
      return { file, map: wb.describe(), wb, sheet: wb.sheet('data'), range: wb.range('Data!A1:C4') };
    `);
    expect(result).toMatchObject({
      file: {
        id: 'book-1',
        name: 'Sales 2026',
        access: 'edit',
        tabs: [
          { name: 'Data', kind: 'sheet' },
          { name: 'Notes', kind: 'sheet' },
        ],
      },
      wb: { id: 'book-1', name: 'Sales 2026' },
      sheet: { name: 'Data', kind: 'sheet' },
      range: { address: 'Data!A1:C4' },
    });
    const map = (result as { map: { tabs: unknown[] } }).map;
    expect(map.tabs[0]).toEqual({
      name: 'Data',
      kind: 'sheet',
      hidden: false,
      used: 'A1:C4',
      frozen: { rows: 0, columns: 0 },
      blocks: [
        {
          address: 'A1:C4',
          headers: ['Region', 'Q1', 'Q2'],
          rows: 3,
          first: [
            ['EU', 1200, 1500],
            ['US', 2000, 1800],
            ['APAC', 900, 1100],
          ],
        },
      ],
      tables: [],
      charts: [],
      formulas: 0,
      errors: [],
      merged: [],
      conditionalFormats: 0,
      validations: 0,
      comments: 0,
    });
  });

  test('writes as a person types, fills one formula as Excel does, and reads it worked out', async () => {
    const { run, ops } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      const data = wb.sheet('Data');
      data.range('D1').setValues('Total');
      data.range('D2:D4').setValues('=B2+C2');
      data.range('E2').values = [['5%'], ['TRUE'], [null]];
      return {
        values: data.range('D1:D4').values,
        formulas: data.range('D2:D4').formulas,
        text: data.range('E2:E3').text,
        e: data.range('E2:E4').values,
      };
    `);
    expect(result).toEqual({
      values: [['Total'], [2700], [3800], [2000]],
      formulas: [['=B2+C2'], ['=B3+C3'], ['=B4+C4']],
      text: [['5%'], ['TRUE']],
      e: [[0.05], [true], [null]],
    });
    expect(ops('book-1').filter((op) => op.type === 'setCell')).toHaveLength(7);
  });

  test('says what is wrong with a grid of the wrong size', async () => {
    const { run } = world();
    await expect(
      run(`(await workbooks.open('book-1')).sheet('Data').range('A1:B2').setValues([[1, 2, 3]]);`),
    ).rejects.toThrow('Data!A1:B2 is 2 rows by 2 columns, and the values are 1 row by 3 columns');
  });

  test('a short row of a grid leaves the cells past its end as they are', async () => {
    const { run } = world();
    const values = await run(`
      const s = (await workbooks.open('book-1')).sheet('Data');
      s.range('A1').setValues([['Region', 'Total'], ['EU']]);
      return s.range('A1:C2').values;
    `);
    expect(values).toEqual([
      ['Region', 'Total', 'Q2'],
      ['EU', 1200, 1500],
    ]);
  });

  test("describe gives a formatted number's first rows as shown, the rest as they are", async () => {
    const { run } = world();
    const first = await run(`
      const wb = await workbooks.open('book-1');
      wb.sheet('Data').range('B2:B4').setNumberFormat('$#,##0');
      return wb.sheet('Data').describe().blocks[0].first[0];
    `);
    expect(first).toEqual(['EU', '$1,200', 1500]);
  });

  test("describe finds a model's headers over its row labels, the corner cell empty", async () => {
    const { run } = world();
    const block = await run(`
      const wb = await workbooks.open('book-1');
      const s = wb.addSheet('Model');
      s.range('A1').setValues([
        [null, 'Unit', 'FY2025A', 'FY2026E'],
        ['Revenue', 'Cr', 100, 120],
        ['EBITDA', 'Cr', 20, 26],
      ]);
      return s.describe().blocks[0];
    `);
    expect(block).toEqual({
      address: 'A1:D3',
      headers: ['', 'Unit', 'FY2025A', 'FY2026E'],
      rows: 2,
      first: [
        ['Revenue', 'Cr', 100, 120],
        ['EBITDA', 'Cr', 20, 26],
      ],
    });
  });

  test('names what there is when a sheet, a member or a table is not there', async () => {
    const { run } = world();
    await expect(run(`(await workbooks.open('book-1')).sheet('Sales');`)).rejects.toThrow(
      'There is no sheet "Sales". The sheets are: "Data", "Notes".',
    );
    await expect(
      run(`(await workbooks.open('book-1')).sheet('Data').range('A1').getValues();`),
    ).rejects.toThrow('Range has no getValues. Did you mean values (a property)?');
    await expect(
      run(`(await workbooks.open('book-1')).sheet('Data').getRange('A1');`),
    ).rejects.toThrow('Sheet has no getRange. Did you mean range(…)?');
    await expect(
      run(`(await workbooks.open('book-1')).sheet('Data').table('Sales');`),
    ).rejects.toThrow('There is no table "Sales" on "Data". It has no tables');
    await expect(run(`(await workbooks.open('book-1')).range('A1');`)).rejects.toThrow(
      'does not name its sheet',
    );
    await expect(
      run(`(await workbooks.open('book-1')).sheet('Data').range('A1').address = 'B2';`),
    ).rejects.toThrow('Range.address cannot be set: it is read-only.');
  });

  test('awaiting a handle gives the handle, and printing one is short', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      const sheet = await wb.sheet('Data');
      return { name: sheet.name, text: String(sheet.range('B2')), json: JSON.stringify(sheet.usedRange) };
    `);
    expect(result).toEqual({
      name: 'Data',
      text: '[Range {"address":"Data!B2"}]',
      json: '{"address":"Data!A1:C4"}',
    });
  });

  test('a view-only workbook refuses changes', async () => {
    const book = bookOf({ Data: SALES });
    const { run } = scriptWorld([{ meta: metaOf('ro', 'Read only', 'view'), book }]);
    await expect(
      run(`(await workbooks.open('ro')).sheet('Data').range('A1').setValues('x');`),
    ).rejects.toThrow('You may only view "Read only": it cannot be changed.');
  });

  test('whole columns and rows read to the used end; a grid on one cell fills from it', async () => {
    const { run } = world();
    const result = await run(`
      const data = (await workbooks.open('book-1')).sheet('Data');
      data.range('E1').setValues([[1, 2], [3, '=E2*F1']]);
      return {
        column: data.range('A:A').values.length,
        rows: data.range('A:A').rowCount,
        row: data.range('2:2').values,
        address: data.range('B:C').address,
        sheet: data.range('E1').sheet.name,
        filled: data.range('E1:F2').values,
      };
    `);
    expect(result).toEqual({
      column: 4,
      rows: 1048576,
      row: [['EU', 1200, 1500, null, 3, 6]],
      address: 'Data!B:C',
      sheet: 'Data',
      filled: [
        [1, 2],
        [3, 6],
      ],
    });
  });

  test('describe gives pages, and the formulas showing errors', async () => {
    const { run } = world();
    const result = await run(`
      const wb = await workbooks.open('book-1');
      wb.addPage('Live', { html: '<p>Hi</p>' });
      wb.sheet('Notes').range('B2').setValues('=1/0');
      const map = wb.describe();
      return { page: map.tabs[2], errors: map.tabs[1].errors, blocks: map.tabs[1].blocks };
    `);
    expect(result).toEqual({
      page: { name: 'Live', kind: 'page', hidden: false, size: 9 },
      errors: [{ cell: 'B2', formula: '=1/0', error: '#DIV/0!' }],
      blocks: [
        {
          address: 'A1:B2',
          headers: null,
          rows: 2,
          first: [
            ['Kept for later', null],
            [null, '#DIV/0!'],
          ],
        },
      ],
    });
  });
});

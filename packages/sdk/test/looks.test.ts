import { describe, expect, test } from 'vitest';

import { bookOf, metaOf, scriptWorld } from './harness.ts';

function world() {
  const book = bookOf({
    Data: [
      ['Region', 'Sales', 'Growth'],
      ['EU', 1200, 0.05],
      ['US', 2000, -0.02],
      ['APAC', 900, 0.12],
      ['Total', '=SUM(B2:B4)', null],
    ],
  });
  return scriptWorld([{ meta: metaOf('book-1', 'Sales'), book }]);
}

const open = `const wb = await workbooks.open('book-1'); const data = wb.sheet('Data');`;

describe('looks', () => {
  test('formats are set (only what is given) and read back', async () => {
    const { run, ops } = world();
    const result = await run(`${open}
      data.range('A1:C1').setFormat({ bold: true, fill: '#1F4E79', color: '#FFFFFF', align: 'center', wrap: true });
      data.range('A1').setFormat({ fill: null, font: 'Georgia', size: 14, italic: true, underline: true,
        strikethrough: false, verticalAlign: 'middle', indent: 1, numberFormat: null });
      data.range('B2:B5').setNumberFormat('$#,##0.00');
      data.range('C2:C4').numberFormat = '0.0%';
      return { formats: data.range('A1:C1').formats, text: data.range('B2:C2').text, nf: data.range('C3').formats };
    `);
    expect(result).toEqual({
      formats: [
        [
          {
            bold: true,
            italic: true,
            underline: true,
            strikethrough: false,
            font: 'Georgia',
            size: 14,
            color: '#ffffff',
            align: 'center',
            verticalAlign: 'middle',
            wrap: true,
            indent: 1,
          },
          { bold: true, color: '#ffffff', fill: '#1f4e79', align: 'center', wrap: true },
          { bold: true, color: '#ffffff', fill: '#1f4e79', align: 'center', wrap: true },
        ],
      ],
      text: [['$1,200.00', '5.0%']],
      nf: [[{ numberFormat: '0.0%' }]],
    });
    const first = ops('book-1')[0];
    expect(first).toMatchObject({
      type: 'setFormat',
      format: {
        bold: true,
        fillColor: '#1F4E79',
        textColor: '#FFFFFF',
        horizontalAlign: 'center',
        wrap: 'wrap',
      },
    });
  });

  test("number formats that are one of the engine's kinds are made that kind", async () => {
    const { run, ops } = world();
    await run(
      `${open} data.range('C2').setNumberFormat('0.00%'); data.range('C3').setNumberFormat('General');`,
    );
    expect(
      ops('book-1').map((op) => (op.type === 'setFormat' ? op.format.numberFormat : undefined)),
    ).toEqual([{ kind: 'percent' }, null]);
    await expect(run(`${open} data.range('C2').setNumberFormat('0.0.0[[');`)).rejects.toThrow(
      'is not a number format',
    );
    await expect(run(`${open} data.range('C2').setFormat({ colour: 'red' });`)).rejects.toThrow(
      'Format has no colour. It has: bold',
    );
  });

  test('styles, borders, merges and sizes', async () => {
    const { run, ops } = world();
    const result = await run(`${open}
      data.range('A1:C1').setStyle('Heading 1');
      data.range('A5:C5').style = 'total';
      data.range('A1:C5').setBorders('outside', { style: 'medium', color: '#333333' });
      data.range('A2:C4').setBorders('inside');
      data.range('A7:C7').merge();
      data.range('A8:C9').merge({ across: true });
      data.range('A8:C9').unmerge();
      data.range('A:A').setColumnWidth(120);
      data.range('1:1').setRowHeight(28);
      data.range('B:C').autofitColumns();
      return wb.describe().tabs[0].merged;
    `);
    expect(result).toEqual(['A7:C7']);
    const made = ops('book-1');
    expect(made.slice(0, 4)).toMatchObject([
      { type: 'applyCellStyle', style: { type: 'heading1' } },
      { type: 'applyCellStyle', style: { type: 'total' } },
      {
        type: 'applyBorderPreset',
        preset: 'outside',
        pen: { style: 'solidMedium', color: '#333333' },
      },
      { type: 'applyBorderPreset', preset: 'inside', pen: { style: 'solid', color: '#000000' } },
    ]);
    expect(made.slice(4, 7)).toMatchObject([
      { type: 'merge', how: 'all' },
      { type: 'merge', how: 'horizontally' },
      { type: 'unmerge' },
    ]);
    expect(made[7]).toMatchObject({ type: 'setColumnWidth', start: 0, end: 0, width: 120 });
    expect(made[8]).toMatchObject({ type: 'setRowHeight', start: 0, end: 0, height: 28 });
    // "Sales" and "Growth" in the header, and what B and C show: about as wide as their text.
    const fit = made.slice(9);
    expect(
      fit.map((op) => op.type === 'setColumnWidth' && [op.start, op.width > 40 && op.width < 90]),
    ).toEqual([
      [1, true],
      [2, true],
    ]);
    await expect(run(`${open} data.range('A1').setStyle('Heading 9');`)).rejects.toThrow(
      'There is no cell style "Heading 9"',
    );
  });

  test('conditional formats are added, listed, read and deleted', async () => {
    const { run } = world();
    const result = await run(`${open}
      const scale = data.range('B2:B4').addConditionalFormat({ type: 'colorScale' });
      data.range('B2:B4').addConditionalFormat({ type: 'dataBar', color: '#638EC6' });
      data.range('C2:C4').addConditionalFormat({ type: 'icons', set: 'threeArrows' });
      data.range('B2:B4').addConditionalFormat({ type: 'value', operator: '>', value: 1000, format: { fill: '#C6EFCE' } });
      data.range('B2:B4').addConditionalFormat({ type: 'value', operator: 'between', value: 1, value2: 5, format: { bold: true } });
      data.range('A2:A4').addConditionalFormat({ type: 'text', contains: 'EU', format: { color: '#9C0006' } });
      data.range('A2:C4').addConditionalFormat({ type: 'formula', formula: '=$C2<0', format: { fill: '#FFC7CE' } });
      data.range('B2:B4').addConditionalFormat({ type: 'top', count: 1, format: { bold: true } });
      data.range('B2:B4').addConditionalFormat({ type: 'bottom', count: 10, percent: true, format: { bold: true } });
      data.range('B2:B4').addConditionalFormat({ type: 'aboveAverage', format: { bold: true } });
      data.range('B2:B4').addConditionalFormat({ type: 'duplicates', format: { bold: true } });
      data.range('B2:B4').addConditionalFormat({ type: 'unique', format: { bold: true } });
      data.range('B2:B5').addConditionalFormat({ type: 'errors', format: { fill: '#FF0000' } });
      const listed = data.conditionalFormats.map((f) => f.type);
      const first = { range: scale.range.address, id: typeof scale.id };
      scale.delete();
      return { listed, first, after: data.conditionalFormats.length, described: wb.describe().tabs[0].conditionalFormats };
    `);
    expect(result).toEqual({
      listed: [
        'colorScale',
        'dataBar',
        'icons',
        'value',
        'value',
        'text',
        'formula',
        'top',
        'bottom',
        'aboveAverage',
        'duplicates',
        'unique',
        'errors',
      ],
      first: { range: 'Data!B2:B4', id: 'string' },
      after: 12,
      described: 12,
    });
  });

  test('validation, checkboxes, notes and links', async () => {
    const { run, ops } = world();
    await run(`${open}
      data.range('A2:A4').setValidation({ list: ['EU', 'US', 'APAC'], message: 'Pick a region' });
      data.range('D2:D4').setValidation({ listFrom: 'A2:A4' });
      data.range('B2:B4').setValidation({ wholeNumber: { min: 0 } });
      data.range('C2:C4').setValidation({ number: { min: -1, max: 1 }, warnOnly: true });
      data.range('E2').setValidation({ date: { min: '2026-01-01', max: '2026-12-31' } });
      data.range('F2').setValidation({ textLength: { max: 10 } });
      data.range('G2').setValidation({ formula: '=G2>0' });
      data.range('G2').setValidation(null);
      data.range('H2:H4').setCheckboxes();
      data.range('H4').setCheckboxes(false);
      data.range('A1').setNote('Where it was sold');
      data.range('A1').setNote(null);
      data.range('A5').setLink('https://example.com/report', 'Report');
    `);
    const made = ops('book-1');
    expect(made[0]).toMatchObject({
      type: 'setDataValidation',
      rule: {
        criteria: { type: 'list', source: { type: 'values', values: ['EU', 'US', 'APAC'] } },
        errorAlert: { style: 'blocking', message: { text: 'Pick a region' } },
      },
    });
    expect(made[1]).toMatchObject({
      rule: {
        criteria: {
          type: 'list',
          source: { type: 'range', source: { range: { startRow: 1, endRow: 3 } } },
        },
      },
    });
    expect(made[2]).toMatchObject({
      rule: {
        criteria: {
          type: 'wholeNumber',
          comparison: { operator: 'greaterOrEqual', first: { type: 'value', value: 0 } },
        },
      },
    });
    expect(made[3]).toMatchObject({
      rule: { criteria: { type: 'decimal' }, errorAlert: { style: 'warning' } },
    });
    expect(made[4]).toMatchObject({
      rule: {
        criteria: {
          type: 'date',
          comparison: { operator: 'between', first: { value: 46023 }, second: { value: 46387 } },
        },
      },
    });
    expect(made[5]).toMatchObject({
      rule: { criteria: { type: 'textLength', comparison: { operator: 'lessOrEqual' } } },
    });
    expect(made[6]).toMatchObject({ rule: { criteria: { type: 'custom', formula: '=G2>0' } } });
    expect(made[7]).toEqual({
      type: 'setDataValidation',
      sheet: 'sheet-1',
      range: { startRow: 1, startCol: 6, endRow: 1, endCol: 6 },
    });
    expect(made.slice(8).map((op) => op.type)).toEqual([
      'setCheckboxes',
      'setCheckboxes',
      'setNote',
      'setNote',
      'setLink',
    ]);
    expect(made[12]).toMatchObject({
      url: 'https://example.com/report',
      text: 'Report',
      row: 4,
      col: 0,
    });
  });

  test('sorting, copying and clearing', async () => {
    const { run } = world();
    const result = await run(`${open}
      data.range('A1:C4').sort([{ column: 'B', ascending: false }], { hasHeader: true });
      const sorted = data.range('A2:A4').values.map((r) => r[0]);
      data.range('A2:C4').sort([{ column: 0 }]);
      const byName = data.range('A2:A4').values.map((r) => r[0]);
      const copy = data.range('A5:B5').copyTo('E5');
      const values = data.range('A5:B5').copyTo('E7', { only: 'values' });
      data.range('B2').setFormat({ bold: true });
      data.range('B2').copyTo('F9', { only: 'formats' });
      const copied = { at: copy.address, formulas: copy.formulas, values: values.formulas, format: data.range('F9').formats };
      data.range('B2').clear('formats');
      data.range('A2').clear('contents');
      data.range('C2').clear();
      return { sorted, byName, copied, cleared: [data.range('A2:C2').values, data.range('B2').formats] };
    `);
    expect(result).toEqual({
      sorted: ['US', 'EU', 'APAC'],
      byName: ['APAC', 'EU', 'US'],
      copied: {
        at: 'Data!E5:F5',
        formulas: [['Total', '=SUM(F2:F4)']],
        values: [['Total', 4100]],
        format: [[{ bold: true }]],
      },
      cleared: [[[null, 900, null]], [[{}]]],
    });
  });
});

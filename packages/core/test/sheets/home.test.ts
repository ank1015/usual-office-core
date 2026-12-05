import { expect, test } from 'vitest';

import {
  cellStyleCatalog,
  formatNumber,
  homeNumberFormat,
  isValidNumberFormat,
  numberFormatPattern,
  tableStyleCatalog,
  themeColors,
  Workbook,
  type Range,
} from '@usual-office/core/sheets';

const sheet = 'sheet-1';
const area = (startRow: number, startCol: number, endRow: number, endCol: number): Range => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

function put(book: Workbook, row: number, col: number, input: string, id: string = sheet) {
  book.apply({ type: 'setCell', sheet: id, row, col, input });
}

test('Home styles, palette and number presets cross the WASM boundary', () => {
  using book = Workbook.create();
  expect(themeColors()).toHaveLength(10);
  expect(themeColors().every(({ shades }) => shades.length === 5)).toBe(true);
  expect(cellStyleCatalog().filter((style) => style.type === 'accent')).toHaveLength(24);
  expect(tableStyleCatalog()).toHaveLength(60);
  for (const preset of [
    'shortDate',
    'longDate',
    'comma',
    'fraction',
    'accountingDollar',
    'accountingPound',
    'accountingEuro',
    'accountingYuan',
    'accountingFranc',
    'zip',
    'zipPlusFour',
    'phone',
    'socialSecurity',
  ] as const) {
    expect(isValidNumberFormat(numberFormatPattern(homeNumberFormat(preset)) ?? ''), preset).toBe(
      true,
    );
  }
  expect(formatNumber(2.25, homeNumberFormat('fraction')).text).toBe('2 1/4');
  expect(formatNumber(123, homeNumberFormat('zip')).text).toBe('00123');
  expect(formatNumber(123456789, homeNumberFormat('socialSecurity')).text).toBe('123-45-6789');
  expect(formatNumber(1234567890, homeNumberFormat('phone')).text).toBe('(123) 456-7890');
  expect(formatNumber(123456789, homeNumberFormat('zipPlusFour')).text).toBe('12345-6789');
  expect(formatNumber(1, homeNumberFormat('accountingFranc')).text).toContain('CHF');

  book.apply({ type: 'applyCellStyle', sheet, range: area(0, 0, 0, 0), style: { type: 'good' } });
  expect(book.format(sheet, 0, 0)).toEqual({ textColor: '#006100', fillColor: '#c6efce' });
  book.apply({
    type: 'applyBorderPreset',
    sheet,
    range: area(0, 0, 1, 0),
    preset: 'topAndDoubleBottom',
    pen: { style: 'dashed', color: '#DDEF00' },
  });
  expect(book.borders(sheet).horizontal).toEqual([
    { row: 0, col: 0, border: { style: 'dashed', color: '#ddef00' } },
    { row: 2, col: 0, border: { style: 'double', color: '#ddef00' } },
  ]);
});

test('conditional visuals use full-range statistics and resolve priority per attribute', () => {
  using book = Workbook.create();
  const range = area(0, 0, 4, 0);
  for (const [row, input] of ['-10', '0', '5', '10', '10'].entries()) put(book, row, 0, input);
  book.apply({
    type: 'setConditionalRule',
    sheet,
    rule: {
      id: 'ranking',
      ranges: [range, area(3, 0, 3, 0)],
      effect: { type: 'rank', bottom: false, percent: false, count: 1, format: { bold: true } },
    },
  });
  book.apply({
    type: 'setConditionalRule',
    sheet,
    rule: { id: 'bar', ranges: [range], effect: { type: 'dataBar', color: '#AAAA00' } },
  });
  book.apply({
    type: 'setConditionalRule',
    sheet,
    rule: {
      id: 'scale',
      ranges: [range],
      effect: {
        type: 'colorScale',
        stops: [
          { at: { type: 'min' }, color: '#000000' },
          { at: { type: 'percent', value: 50 }, color: '#000000' },
          { at: { type: 'max' }, color: '#ffffff' },
        ],
      },
    },
  });
  book.apply({
    type: 'setConditionalRule',
    sheet,
    rule: {
      id: 'icons',
      ranges: [range],
      effect: {
        type: 'icons',
        set: 'threeFlags',
        thresholds: [
          { type: 'percent', value: 25 },
          { type: 'percent', value: 80 },
        ],
        reverse: true,
      },
    },
  });
  expect(book.conditionalFormats(sheet, area(2, 0, 4, 0))).toEqual([
    {
      row: 2,
      col: 0,
      dataBar: { color: '#aaaa00', fraction: 0.25, axis: 0.5 },
      format: { fillColor: '#808080' },
      icon: { set: 'threeFlags', index: 1 },
    },
    ...[3, 4].map((row) => ({
      row,
      col: 0,
      dataBar: { color: '#aaaa00', fraction: 0.5, axis: 0.5 },
      format: { bold: true, fillColor: '#ffffff' },
      icon: { set: 'threeFlags', index: 0 },
    })),
  ]);
  book.apply({ type: 'moveConditionalRule', sheet, id: 'ranking', to: 0 });
  expect(book.conditionalRules(sheet).map((rule) => rule.id)).toEqual([
    'ranking',
    'icons',
    'scale',
    'bar',
  ]);
});

test('clearing a custom rule keeps the original reference origin and insertions move it', () => {
  using book = Workbook.create();
  put(book, 0, 1, '0');
  put(book, 1, 1, '1');
  book.apply({
    type: 'setConditionalRule',
    sheet,
    rule: {
      id: 'formula',
      ranges: [area(0, 0, 1, 0)],
      effect: {
        type: 'condition',
        condition: { type: 'customFormula', formula: '=B1=1' },
        format: { italic: true },
      },
    },
  });
  book.apply({ type: 'clearConditionalRules', sheet, ranges: [area(0, 0, 0, 0)] });
  expect(book.conditionalFormats(sheet, area(0, 0, 2, 0))).toEqual([
    { row: 1, col: 0, format: { italic: true } },
  ]);
  book.apply({ type: 'insertRows', sheet, at: 0, count: 1 });
  expect(book.conditionalFormats(sheet, area(0, 0, 3, 0))).toEqual([
    { row: 2, col: 0, format: { italic: true } },
  ]);
});

test('range snapshots support formula-only, linked, width-preserving and insert paste', () => {
  using book = Workbook.create();
  put(book, 0, 0, '3');
  put(book, 0, 1, '=A1+2');
  put(book, 1, 0, '8');
  book.apply({ type: 'setColumnWidth', sheet, start: 0, end: 0, width: 155 });
  book.apply({
    type: 'setFormat',
    sheet,
    range: area(0, 0, 0, 0),
    format: { baseline: 'subscript' },
  });
  const source = book.copyRange(sheet, area(0, 0, 0, 1));
  book.apply({ type: 'pasteRange', sheet, at: { row: 1, col: 0 }, source, mode: 'formulas' });
  expect(book.cells(sheet).find(({ row, col }) => row === 1 && col === 0)?.display).toBe('8');
  expect(book.cells(sheet).find(({ row, col }) => row === 1 && col === 1)?.display).toBe('10');

  book.apply({ type: 'pasteRange', sheet, at: { row: 1, col: 3 }, source, mode: 'linkToSource' });
  put(book, 0, 0, '7');
  expect(book.cells(sheet).find(({ row, col }) => row === 1 && col === 4)?.display).toBe('9');

  book.apply({
    type: 'pasteRange',
    sheet,
    at: { row: 1, col: 6 },
    source,
    mode: 'withSourceWidths',
  });
  expect(book.layout(sheet).columns).toContainEqual({ col: 6, width: 155 });
  expect(book.format(sheet, 1, 6).baseline).toBe('subscript');
  expect(book.cells(sheet).find(({ row, col }) => row === 1 && col === 7)?.display).toBe('5');

  put(book, 3, 0, 'Keep this');
  book.apply({ type: 'insertCopiedCells', sheet, at: { row: 3, col: 0 }, source, shift: 'down' });
  expect(book.cells(sheet).find(({ row, col }) => row === 4 && col === 0)?.display).toBe(
    'Keep this',
  );
  expect(book.cells(sheet).find(({ row, col }) => row === 3 && col === 1)?.display).toBe('5');

  const before = book.toJson();
  expect(() => {
    book.apply({
      type: 'insertCopiedCells',
      sheet,
      at: { row: 3, col: 0 },
      source: { ...source, cells: [{ row: 0, col: 2, input: 'outside' }] },
      shift: 'down',
    });
  }).toThrow();
  expect(book.toJson()).toBe(before);
});

test('paste sheet resolves naming conflicts and keeps note, preset and local references', () => {
  using source = Workbook.create();
  using target = Workbook.create();
  put(source, 0, 0, '10');
  put(source, 0, 1, '=Sheet1!A1');
  source.apply({ type: 'setNote', sheet, row: 0, col: 0, text: 'Check' });
  source.apply({
    type: 'addStyledTable',
    sheet,
    range: area(2, 0, 5, 1),
    name: 'Data',
    id: 'data',
    hasHeader: true,
    style: { preset: { family: 'dark', index: 11 } },
  });
  target.apply({ type: 'pasteSheet', id: 'imported', snapshot: source.copySheet(sheet) });
  expect(target.sheets()[1]?.name).toBe('Copy of Sheet1');
  expect(target.cells('imported').find(({ row, col }) => row === 0 && col === 1)?.display).toBe(
    '10',
  );
  expect(target.notes('imported')).toEqual([{ row: 0, col: 0, text: 'Check' }]);
  expect(target.tables('imported')[0]?.style.preset).toEqual({ family: 'dark', index: 11 });
  target.apply({ type: 'deleteTableRows', table: 'imported:data', start: 3, end: 4 });
  expect(target.tables('imported')[0]?.range).toEqual(area(2, 0, 3, 1));
  target.apply({ type: 'deleteTableColumns', table: 'imported:data', start: 0, end: 1 });
  expect(target.tables('imported')).toEqual([]);
});

test('reapply filter repeats its persisted sort and AutoSum prefers the cells above', () => {
  using book = Workbook.create();
  put(book, 0, 0, 'Amount');
  put(book, 1, 0, '4');
  put(book, 2, 0, '1');
  book.apply({ type: 'setFilter', sheet, range: area(0, 0, 2, 0) });
  book.apply({ type: 'sortFilter', sheet, column: 0, ascending: true });
  put(book, 2, 0, '-5');
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.cells(sheet).map(({ display }) => display)).toEqual(['Amount', '1', '-5']);
  reopened.apply({ type: 'reapplyFilter', sheet });
  expect(reopened.cells(sheet).map(({ display }) => display)).toEqual(['Amount', '-5', '1']);
  expect(reopened.autoSumRange(sheet, { row: 3, col: 0 })).toEqual(area(1, 0, 2, 0));
  expect(reopened.autoSumRange(sheet, { row: 2, col: 1 })).toEqual(area(2, 0, 2, 0));
  expect(reopened.autoSumRange(sheet, { row: 0, col: 0 })).toBeNull();
});

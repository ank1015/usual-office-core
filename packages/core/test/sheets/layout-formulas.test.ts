import { expect, test } from 'vitest';

import { CoreError, functionCatalog, Workbook } from '@usual-office/core/sheets';

const sheet = 'sheet-1';
const selection = { startRow: 0, startCol: 0, endRow: 3, endCol: 1 };

test('WASM presents typed print plans and forwards sheet and scale errors', () => {
  using book = Workbook.create();
  const settings = book.pageLayout(sheet).setup;
  book.apply({
    type: 'setPageSetup',
    sheet,
    setup: {
      ...settings,
      paper: 'statement',
      orientation: 'landscape',
      color: 'blackAndWhite',
      scale: { type: 'custom', percent: 150 },
      centering: { horizontal: true, vertical: true },
    },
  });
  const [page] = book.printPlan({ sheet, scope: 'selection', selection });
  expect(page).toMatchObject({
    sheet,
    rows: [0, 1, 2, 3],
    columns: [0, 1],
    contentWidth: 192,
    scale: 1.5,
    paperWidth: 816,
    paperHeight: 528,
  });
  expect(page?.offsetX).toBeCloseTo((816 - 192) / 2);
  expect(() => book.pageLayout('unknown')).toThrow(CoreError);
  expect(() =>
    book.apply({
      type: 'setPageSetup',
      sheet,
      setup: { ...settings, scale: { type: 'custom', percent: 500 } },
    }),
  ).toThrow(expect.objectContaining({ code: 'out_of_bounds' }));
});

test('WASM lists workbook names and reopens manual results as they were shown', () => {
  using book = Workbook.create();
  const definition = {
    id: 'units',
    name: 'Units',
    sheet,
    refersTo: '=A1',
    comment: 'Number ordered',
  };
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '3' });
  book.apply({ type: 'setDefinedName', definition });
  book.apply({ type: 'setCell', sheet, row: 0, col: 1, input: '=Units*2' });
  book.apply({ type: 'setCalculationMode', mode: 'manual' });
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '7' });
  expect(book.cells(sheet)[1]?.display).toBe('6');
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.definedNames()).toEqual([definition]);
  expect(reopened.calculationMode()).toBe('manual');
  expect(reopened.cells(sheet)[1]?.display).toBe('6');
  reopened.apply({ type: 'calculateWorkbook' });
  expect(reopened.cells(sheet)[1]?.display).toBe('14');
});

test('WASM keeps a sheet-scoped name ahead of the workbook name and reaches it qualified', () => {
  using book = Workbook.create();
  book.apply({ type: 'addSheet', id: 'plan', name: 'Plan' });
  book.apply({
    type: 'setDefinedName',
    definition: { id: 'rate', name: 'Rate', sheet, refersTo: '=10' },
  });
  book.apply({
    type: 'setDefinedName',
    definition: { id: 'plan-rate', name: 'Rate', sheet: 'plan', refersTo: '=2', scope: 'plan' },
  });
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '=Rate+Plan!Rate' });
  book.apply({ type: 'setCell', sheet: 'plan', row: 0, col: 0, input: '=Rate' });
  expect(book.cells(sheet)[0]?.display).toBe('12');
  expect(book.cells('plan')[0]?.display).toBe('2');
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.definedNames().map((name) => name.scope ?? null)).toEqual([null, 'plan']);
});

test('Engineering formulas handle signed base conversions, shift limits and complex units', () => {
  using book = Workbook.create();
  const examples = [
    ['=DEC2HEX(-54, 2)', 'FFFFFFFFCA'],
    ['=BIN2OCT(1, 3)', '001'],
    ['=HEX2BIN("200")', '#NUM!'],
    ['=BITRSHIFT(15,-2)', '60'],
    ['=BITLSHIFT(2,47)', '#NUM!'],
    ['=COMPLEX(1,-1,"j")', '1-j'],
    ['=IMPRODUCT("1+2i","3-4i")', '11+2i'],
    ['=IMAGINARY("1E-2-3E-4j")', '-0.0003'],
    ['=IMSQRT("-9")', '3i'],
    ['=CONVERT(68,"F","C")', '20'],
    ['=CONVERT(1,"km^2","m2")', '1000000'],
    ['=CONVERT(1,"Mibyte","byte")', '1048576'],
    ['=CONVERT(1,"s","m")', '#N/A'],
  ] as const;
  examples.forEach(([input], row) => book.apply({ type: 'setCell', sheet, row, col: 0, input }));
  expect(book.cells(sheet).map((cell) => cell.display)).toEqual(
    examples.map(([, result]) => result),
  );
  expect(functionCatalog().filter((entry) => entry.category === 'Engineering')).toHaveLength(54);
});

test('ERF and ERFC retain precision for small inputs and upper tails', () => {
  using book = Workbook.create();
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '=ERF.PRECISE(1E-12)' });
  book.apply({ type: 'setCell', sheet, row: 0, col: 1, input: '=ERFC.PRECISE(4)' });
  const cells = book.cells(sheet);
  const small = cells[0]?.value;
  const tail = cells[1]?.value;
  if (small?.type !== 'number' || tail?.type !== 'number') {
    throw new Error('Expected two numeric formula results');
  }
  expect(small.value / 1e-12).toBeCloseTo(1.1283791670955126, 12);
  expect(tail.value / 1e-8).toBeCloseTo(1.541725790028002, 12);
});

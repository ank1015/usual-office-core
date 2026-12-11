import { describe, expect, test } from 'vitest';

import { argumentIndex, suggestionsFor, syntaxParts } from './catalog.ts';
import { suggestionsAt } from './suggest.ts';
import type { FormulaTable, RefContext } from './tableRefs.ts';
import {
  callAtCaret,
  canPointAt,
  closeParentheses,
  cycleReference,
  nameAtCaret,
  referenceColors,
  references,
  sheetPrefix,
  tokenize,
} from './tokens.ts';

const refs = (text: string) => references(tokenize(text)).map((r) => r.text);

describe('references', () => {
  test('cells, ranges, whole columns and rows, other sheets', () => {
    expect(refs('=SUM(B4:B8)+$A$1*c3')).toEqual(['B4:B8', '$A$1', 'c3']);
    expect(refs('=A:A+2:4+A2:A')).toEqual(['A:A', '2:4', 'A2:A']);
    expect(refs("=Sheet2!A1+'My costs'!B2:C3")).toEqual(['Sheet2!A1', "'My costs'!B2:C3"]);
    expect(references(tokenize("='It''s'!A1"))[0]?.sheet).toBe("It's");
  });

  test('not functions, text or names', () => {
    expect(refs('=LOG10(1)+"A1"+SUM+A')).toEqual([]);
  });

  test('the same cells have the same colour', () => {
    const colors = referenceColors(references(tokenize('=A1+B2+$A$1')));
    expect(colors[0]).toBe(colors[2]);
    expect(colors[0]).not.toBe(colors[1]);
  });
});

const area = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

describe('table references', () => {
  // Sales over B2:D5 of Sheet1: a header, then three rows.
  const sales: FormulaTable = {
    name: 'Sales',
    sheet: 'Sheet1',
    area: { startRow: 1, startCol: 1, endRow: 4, endCol: 3 },
    hasHeader: true,
    columns: ['Region', 'Units', 'Unit price'],
  };
  const context: RefContext = { tables: [sales], at: { sheet: 'Sheet1', row: 2, col: 3 } };
  const areas = (text: string) =>
    references(tokenize(text), context).map((r) => [r.text, r.area, r.sheet]);
  test('name the parts of a table they say', () => {
    expect(areas('=SUM(Sales[Units])+A1')).toEqual([
      ['Sales[Units]', area(2, 2, 4, 2), 'Sheet1'],
      ['A1', area(0, 0, 0, 0), undefined],
    ]);
    expect(areas('=ROWS(sales)')).toEqual([['sales', area(2, 1, 4, 3), 'Sheet1']]);
    expect(areas('=Sales[#All]')[0]?.[1]).toEqual(area(1, 1, 4, 3));
    expect(areas('=Sales[#Headers]')[0]?.[1]).toEqual(area(1, 1, 1, 3));
    expect(areas('=Sales[[#Headers],[Units]]')[0]?.[1]).toEqual(area(1, 2, 1, 2));
    expect(areas('=Sales[[Region]:[Units]]')[0]?.[1]).toEqual(area(2, 1, 4, 2));
    expect(areas('=Sales[@[Unit price]]')[0]?.[1]).toEqual(area(2, 3, 2, 3));
    expect(areas('=[@Units]*2')[0]?.[1]).toEqual(area(2, 2, 2, 2));
  });

  test('not what names no table, column or row, nor one still being typed', () => {
    expect(areas('=Other[Units]+Sales[Nope]+Sales[Uni')).toEqual([]);
    expect(
      references(tokenize('=[@Units]'), {
        tables: [sales],
        at: { sheet: 'Sheet1', row: 9, col: 9 },
      }),
    ).toEqual([]);
    expect(areas('=SALES(1)')).toEqual([]);
  });

  test('suggest the columns in the brackets, and tables by name', () => {
    const names = (text: string) =>
      suggestionsAt(text, text.length, context)?.list.map((s) => s.name);
    expect(names('=Sales[')).toEqual(['Region', 'Units', 'Unit price']);
    expect(names('=SUM(Sales[Un')).toEqual(['Units', 'Unit price']);
    expect(names('=Sales[[#All],[R')).toEqual(['Region']);
    expect(names('=[@U')).toEqual(['Units', 'Unit price']);
    expect(names('=Sales[#')).toEqual(['#All', '#Data', '#Headers', '#This Row', '#Totals']);
    expect(names('=Sal')).toEqual(['Sales']);
    expect(suggestionsAt('=Sales[Un', 9, context)?.list[1]?.insert).toBe('Unit price]');
  });
});

test('defined names are suggested with the functions, as in Excel', () => {
  const context: RefContext = {
    tables: [],
    names: [
      { name: 'TaxRate', refersTo: '=Sheet1!$B$1', comment: 'The rate' },
      { name: 'Targets', refersTo: '=Sheet1!$C$1:$C$9' },
    ],
  };
  const offered = suggestionsAt('=SUM(Ta', 7, context);
  const names = offered?.list.filter((s) => s.group === 'Names');
  expect(names?.map((s) => s.name)).toEqual(['Targets', 'TaxRate']);
  expect(names?.map((s) => s.description)).toEqual(['=Sheet1!$C$1:$C$9', 'The rate']);
  expect(names?.[0]?.insert).toBe('Targets');
  // Functions first: TAN, TANH, …
  expect(offered?.list[0]?.group).toBe('Functions');
  expect(suggestionsAt('=Tx', 3, context)).toBeUndefined();
});

const first = (typed: string) => suggestionsFor(typed).map((f) => f.name);

test('function suggestions are alphabetical', () => {
  expect(first('SU').slice(0, 3)).toEqual(['SUBSTITUTE', 'SUBTOTAL', 'SUM']);
  expect(first('CO')).toEqual(first('CO').toSorted((a, b) => a.localeCompare(b)));
  expect(first('IF')[0]).toBe('IF');
  expect(first('av').slice(0, 2)).toEqual(['AVEDEV', 'AVERAGE']);
});

describe('where a reference can go', () => {
  test.each([
    ['=', 1, true],
    ['=SUM(', 5, true],
    ['=SUM(A1,', 8, true],
    ['=1+', 3, true],
    ['=SUM()', 5, true],
    ['=A1', 3, false],
    ['=SUM', 4, false],
    ['=1%', 3, false],
    ['A', 1, false],
    ['=SUM(A1)', 5, false],
  ] as const)('%s at %i', (text, caret, can) => {
    expect(canPointAt(text, caret)).toBe(can);
  });
});

test('the name typed, for suggestions', () => {
  expect(nameAtCaret('=su', 3)).toEqual({ start: 1, name: 'su' });
  expect(nameAtCaret('=A1+COU', 7)).toEqual({ start: 4, name: 'COU' });
  expect(nameAtCaret('=Sheet1!A', 9)).toBeUndefined();
  expect(nameAtCaret('="su', 4)).toBeUndefined();
  expect(nameAtCaret('su', 2)).toBeUndefined();
});

test('the call around the caret, and its argument', () => {
  expect(callAtCaret('=SUM(', 5)).toEqual({ name: 'SUM', argument: 0 });
  expect(callAtCaret('=IF(A1, ROUND(2', 15)).toEqual({ name: 'ROUND', argument: 0 });
  expect(callAtCaret('=IF(A1, ROUND(2), 3', 19)).toEqual({ name: 'IF', argument: 2 });
  expect(callAtCaret('=SUM(1)', 7)).toBeUndefined();
});

test('F4 cycles the reference at the caret', () => {
  const seen = ['=A1+1'];
  for (let i = 0; i < 4; i++) seen.push(cycleReference(seen.at(-1) ?? '', 2)?.text ?? '');
  expect(seen).toEqual(['=A1+1', '=$A$1+1', '=A$1+1', '=$A1+1', '=A1+1']);
  expect(cycleReference('=Sheet2!A1:B2', 13)?.text).toBe('=Sheet2!$A$1:$B$2');
});

test('open parentheses are closed', () => {
  expect(closeParentheses('=SUM(A1, ROUND(2')).toBe('=SUM(A1, ROUND(2))');
  expect(closeParentheses('=")("')).toBe('=")("');
});

test('a sheet name is quoted when it needs to be', () => {
  expect(sheetPrefix('Sheet2')).toBe('Sheet2!');
  expect(sheetPrefix("My costs's")).toBe("'My costs''s'!");
});

test('a syntax’s arguments, and which one is typed', () => {
  const { args } = syntaxParts('SUM(number1, [number2], …)');
  expect(args).toEqual(['number1', '[number2]', '…']);
  expect(argumentIndex(args, 0)).toBe(0);
  expect(argumentIndex(args, 5)).toBe(1);
  expect(argumentIndex(['a', 'b'], 2)).toBeUndefined();
});

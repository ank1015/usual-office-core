import { expect, test } from 'vitest';

import { patchCells } from '../../src/sheetCells.ts';
import { type CellView, type Clock, type Op, Workbook } from '@usual-office/core/sheets';

// `openCells` keeps the open sheet's cells in step with what the engine reports changed. Two
// workbooks take the same random edits: one read through `openCells` (only what changed), the
// other through `cells` (the whole sheet); after every step they must read the same.

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const reverse = (applied: unknown) => (applied as { reverse: Op[] }).reverse;

const inputs = [
  '1',
  '2.5',
  '45000',
  'hello',
  '',
  'TRUE',
  '=A1+1',
  '=B2*2',
  '=SUM(A1:B6)',
  '=Two!A1*2',
  '=Second!A2&"x"',
  '=SEQUENCE(3)',
  '=SEQUENCE(2,3)',
  '=TODAY()',
  '=SUBTOTAL(9,A1:A8)',
  '=A1&"x"',
  '=1/0',
  '=IF(A1>1,A2,"no")',
  '=C3',
];
const formats = [
  { numberFormat: { kind: 'percent' } },
  { numberFormat: { kind: 'date' } },
  { numberFormat: { kind: 'currency' } },
  { numberFormat: null },
  { hidden: true },
  { bold: true },
] as const;

function edits(next: () => number, sheets: string[]): Op[] {
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  const n = (max: number) => Math.floor(next() * max);
  const sheet = pick(sheets);
  const range = () => {
    const row = n(8);
    const col = n(5);
    return { startRow: row, startCol: col, endRow: row + n(3), endCol: col + n(2) };
  };
  const kind = n(20);
  if (kind < 8) return [{ type: 'setCell', sheet, row: n(9), col: n(6), input: pick(inputs) }];
  if (kind < 9)
    return Array.from({ length: 3 }, () => ({
      type: 'setCell' as const,
      sheet,
      row: n(9),
      col: n(6),
      input: pick(inputs),
    }));
  if (kind < 10) return [{ type: 'clearCells', sheet, ranges: [range()] }];
  if (kind < 12) {
    const whole = next() < 0.3;
    const col = n(4);
    return [
      {
        type: 'setFormat',
        sheet,
        range: whole ? { startRow: 0, startCol: col, endRow: 1_048_575, endCol: col } : range(),
        format: pick(formats),
      },
    ];
  }
  if (kind < 13) return [{ type: 'insertRows', sheet, at: n(6), count: 1 + n(2) }];
  if (kind < 14) return [{ type: 'deleteRows', sheet, start: n(6), end: n(6) + 6 }];
  if (kind < 15) return [{ type: 'insertColumns', sheet, at: n(4), count: 1 }];
  if (kind < 16)
    return [{ type: next() < 0.5 ? 'hideRows' : 'showRows', sheet, start: n(6), end: n(6) + 6 }];
  if (kind < 17)
    return [{ type: 'setSheetProtection', sheet, protection: { enabled: next() < 0.6 } }];
  if (kind < 18)
    return [
      next() < 0.5
        ? { type: 'setCalculationMode', mode: next() < 0.5 ? 'manual' : 'automatic' }
        : { type: 'calculateWorkbook' },
    ];
  if (kind < 19) return [{ type: 'merge', sheet, range: range(), how: 'all' }];
  return [
    {
      type: 'renameSheet',
      sheet: 's2',
      name: next() < 0.5 ? 'Two' : 'Second',
    },
  ];
}

for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
  test(`open cells follow random edits (seed ${seed})`, () => {
    const next = random(seed);
    let clock: Clock = { unixMs: 1_800_000_000_000, utcOffsetMinutes: 60 };
    using followed = Workbook.create();
    using whole = Workbook.create();
    const both = (fn: (book: Workbook) => unknown) => {
      let a: unknown;
      let b: unknown;
      try {
        a = fn(followed);
      } catch (error) {
        a = error instanceof Error ? error.message : error;
      }
      try {
        b = fn(whole);
      } catch (error) {
        b = error instanceof Error ? error.message : error;
      }
      return [a, b] as const;
    };
    both((book) => book.setClock(clock));
    both((book) => book.apply({ type: 'addSheet', id: 's2', name: 'Two' }, clock));
    const sheets = ['sheet-1', 's2'];
    let open = 'sheet-1';
    const undos: [Op[], Op[]][] = [];
    for (let step = 0; step < 300; step++) {
      const roll = next();
      if (roll < 0.08 && undos.length) {
        const [a, b] = undos.pop() as [Op[], Op[]];
        const [x, y] = both((book) => book.applySummarized(book === followed ? a : b, true, clock));
        if (typeof x === 'string') expect(y).toBe(x);
      } else if (roll < 0.1) {
        clock = { ...clock, unixMs: clock.unixMs + 86_400_000 };
        expect(followed.tick(clock)).toBe(whole.tick(clock));
      } else if (roll < 0.12) {
        open = open === 'sheet-1' ? 's2' : 'sheet-1';
      } else if (roll < 0.13) {
        const file = whole.toJson();
        followed.reloadSnapshot(file);
        whole.reloadSnapshot(file);
        both((book) => book.setClock(clock));
      } else {
        const ops = edits(next, sheets);
        const [a, b] = both((book) =>
          next() < 0.5 ? book.applySummarized(ops, false, clock).applied : book.apply(ops, clock),
        );
        if (typeof a === 'string') expect(b).toBe(a);
        else {
          undos.push([reverse(a), reverse(b)]);
        }
      }
      // Read only now and then, so that changes add up between reads.
      if (next() < 0.6) {
        const before = followed.openCells(open);
        const again = followed.openCells(open);
        expect(again).toBe(before);
        expect(before).toEqual(whole.cells(open));
        expect(followed.cells(open)).toBe(before);
      }
    }
    expect(followed.openCells(open)).toEqual(whole.cells(open));
  });
}

test('an unchanged sheet comes back as the same list, another sheet as a new read', () => {
  using book = Workbook.create();
  book.apply({ type: 'addSheet', id: 's2', name: 'Two' });
  book.apply({ type: 'setCell', sheet: 's2', row: 0, col: 0, input: '5' });
  book.apply({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '=Two!A1' });
  const cells = book.openCells('sheet-1');
  book.apply({ type: 'setCell', sheet: 's2', row: 3, col: 3, input: 'elsewhere' });
  expect(book.openCells('sheet-1')).toBe(cells);
  book.apply({ type: 'setCell', sheet: 's2', row: 0, col: 0, input: '6' });
  const after = book.openCells('sheet-1');
  expect(after).not.toBe(cells);
  expect(after.map((c) => c.value)).toEqual([{ type: 'number', value: 6 }]);
  expect(cells.map((c) => c.value)).toEqual([{ type: 'number', value: 5 }]);
  book.apply({ type: 'removeSheet', sheet: 'sheet-1' });
  expect(() => book.openCells('sheet-1')).toThrow(/sheet/i);
});

const cell = (row: number, col: number, input = `${row}:${col}`): CellView => ({
  row,
  col,
  input,
  value: { type: 'text', value: input },
  display: input,
});

test('patching keeps order, replaces in place and adds and removes', () => {
  const old = [cell(0, 0), cell(0, 2), cell(1, 1), cell(3, 0), cell(5, 5)];
  expect(patchCells(old, { areas: [], cells: [], removed: [] })).toBe(old);
  // A replacement only: the same places, the new cell.
  const replaced = patchCells(old, { areas: [], cells: [cell(1, 1, 'new')], removed: [] });
  expect(replaced.map((c) => c.input)).toEqual(['0:0', '0:2', 'new', '3:0', '5:5']);
  expect(old[2]?.input).toBe('1:1');
  // An area emptied but for one new cell, a formula's cell added and a spill removed elsewhere.
  const patched = patchCells(old, {
    areas: [{ startRow: 0, startCol: 1, endRow: 1, endCol: 3 }],
    cells: [cell(0, 3), cell(4, 4), cell(9, 0)],
    removed: [{ row: 5, col: 5 }],
  });
  expect(patched.map((c) => [c.row, c.col])).toEqual([
    [0, 0],
    [0, 3],
    [3, 0],
    [4, 4],
    [9, 0],
  ]);
});

const shown = (cells: CellView[], row: number, col: number) =>
  cells.find((view) => view.row === row && view.col === col);

const dataLink = (names: string): Op => ({
  type: 'setDataLink',
  link: {
    link: { file: 'book-1', part: 'doc-1', at: { anchor: 'a-1' }, shown: names },
    cached: { type: 'value', value: 21 },
    checked: 1,
  },
});

test('a workbook replaced by a version reads its formulas again', () => {
  using book = Workbook.create();
  const sheet = book.sheets()[0]?.id ?? '';
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '1' });
  book.apply({ type: 'setCell', sheet, row: 99, col: 25, input: '=A1*2' });
  using version = Workbook.fromJson(book.toJson());
  version.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '5' });
  expect(shown(book.openCells(sheet), 99, 25)?.display).toBe('2');
  book.applySummarized({ type: 'replaceWorkbook', file: version.toJson() });
  expect(shown(book.openCells(sheet), 99, 25)?.display).toBe('10');
  using reopened = Workbook.fromJson(book.toJson());
  expect(book.openCells(sheet)).toEqual(reopened.cells(sheet));
});

test('a link renamed shows its new names in the formulas that name it', () => {
  using book = Workbook.create();
  const sheet = book.sheets()[0]?.id ?? '';
  book.apply(dataLink("'Q3 report'#Revenue summary"));
  book.apply({ type: 'setCell', sheet, row: 5, col: 5, input: "='Q3 report'#Revenue summary" });
  book.apply({ type: 'setCell', sheet, row: 7, col: 7, input: '=F6*2' });
  expect(shown(book.openCells(sheet), 5, 5)?.input).toBe("='Q3 report'#Revenue summary");
  book.applySummarized([dataLink('Results#Totals')]);
  expect(shown(book.openCells(sheet), 5, 5)?.input).toBe('=Results#Totals');
  using reopened = Workbook.fromJson(book.toJson());
  expect(book.openCells(sheet)).toEqual(reopened.cells(sheet));
});

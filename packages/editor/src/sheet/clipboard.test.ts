import { type Op, type Range, Sheets } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import {
  copyFromMenu,
  copyOf,
  dismissible,
  fromTsv,
  literal,
  pasteKept,
  togglePaint,
  toTsv,
} from './clipboard.ts';
import type { Editor } from './editor.tsx';
import { CellBorders, CellFormats, SHEET_ROWS, usedEnd } from './sheetData.ts';

const BLACK = { style: 'solid', color: '#000000' } as const;

function range(startRow: number, startCol: number, endRow = startRow, endCol = startCol): Range {
  return { startRow, startCol, endRow, endCol };
}

/** What copying and pasting use of an editor, on a workbook; `applied` counts the operations. */
function editorOf(workbook: Sheets) {
  const sheet = workbook.sheets()[0]?.id ?? '';
  const editor = {
    workbook,
    sheet,
    version: 0,
    cellInput: {},
    scope: new Map<object, unknown>(),
    get sheets() {
      return workbook.sheets();
    },
    applied: 0,
    selection: { active: { row: 0, col: 0 }, prior: [] as Range[], last: range(0, 0) },
    get ranges() {
      return [...this.selection.prior, this.selection.last];
    },
    get view() {
      const cells = workbook.cells(sheet);
      const regions = workbook.formatRegions(sheet);
      const merges = workbook.merges(sheet);
      return {
        layout: workbook.layout(sheet),
        cells,
        formats: new CellFormats(regions),
        borders: new CellBorders(workbook.borderRegions(sheet)),
        merges,
        used: usedEnd(cells, regions, merges),
      };
    },
    apply(ops: Op | Op[]) {
      const list = Array.isArray(ops) ? ops : [ops];
      for (const op of list) workbook.apply(op);
      this.applied += list.length;
      return true;
    },
    setSelection(selection: Editor['selection']) {
      this.selection = selection;
    },
    select(last: Range) {
      this.selection = { active: { row: last.startRow, col: last.startCol }, prior: [], last };
    },
  };
  return editor;
}

/** A sheet with column A formatted and bordered, two inputs in it, and one beside it. */
function sheetWithColumn() {
  const workbook = Sheets.create();
  const editor = editorOf(workbook);
  const { sheet } = editor;
  const column = range(0, 0, SHEET_ROWS - 1, 0);
  editor.apply([
    { type: 'setCell', sheet, row: 0, col: 0, input: 'a' },
    { type: 'setCell', sheet, row: 2, col: 0, input: 'c' },
    // Beside it, the used range's last row.
    { type: 'setCell', sheet, row: 4, col: 1, input: '5' },
    { type: 'setFormat', sheet, range: column, format: { bold: true } },
    { type: 'setBorders', sheet, range: column, borders: { left: BLACK } },
  ]);
  return { workbook, editor, column };
}

describe('a whole column', () => {
  test('copied, puts its text only to the used end on the clipboard, its format as one rectangle', () => {
    const { workbook, editor, column } = sheetWithColumn();
    const copied = copyOf(editor as unknown as Editor, column, false);
    expect(copied.text).toBe('a\n\nc\n\n');
    expect(copied.rows).toBe(SHEET_ROWS);
    expect(copied.formats).toEqual([{ range: column, format: { bold: true } }]);
    expect(copied.cells.map((c) => [c.row, c.input])).toEqual([
      [0, 'a'],
      [2, 'c'],
    ]);
    workbook.free();
  });

  test('pasted, is a few operations, its format and lines down all the column pasted into', () => {
    const { workbook, editor, column } = sheetWithColumn();
    editor.select(column);
    copyFromMenu(editor as unknown as Editor, false);
    editor.select(range(0, 2));
    editor.applied = 0;
    pasteKept(editor as unknown as Editor, 'all');
    expect(editor.applied).toBeLessThan(20);
    const { view } = editor;
    expect(view.cells.filter((c) => c.col === 2).map((c) => [c.row, c.input])).toEqual([
      [0, 'a'],
      [2, 'c'],
    ]);
    for (const row of [0, 600_000, SHEET_ROWS - 1]) {
      expect(view.formats.at(row, 2)).toEqual({ bold: true });
      expect(view.borders.before(row, 2)).toEqual(BLACK);
    }
    expect(editor.selection.last).toEqual(range(0, 2, SHEET_ROWS - 1, 2));
    workbook.free();
  });

  test('pasted into, gets a smaller copy repeated to the used end only', () => {
    const { workbook, editor } = sheetWithColumn();
    editor.select(range(0, 0));
    copyFromMenu(editor as unknown as Editor, false);
    editor.select(range(0, 3, SHEET_ROWS - 1, 3));
    pasteKept(editor as unknown as Editor, 'values');
    const pasted = editor.view.cells.filter((c) => c.col === 3).map((c) => c.row);
    expect(pasted).toEqual([0, 1, 2, 3, 4]);
    workbook.free();
  });
});

describe('tab-separated text', () => {
  test('is written as Sheets writes it: a cell with a line break or a tab quoted', () => {
    expect(
      toTsv([
        ['a', 'b'],
        ['c', ''],
      ]),
    ).toBe('a\tb\nc\t');
    expect(toTsv([['two\nlines', 'say "hi"', 'tab\there']])).toBe(
      '"two\nlines"\tsay "hi"\t"tab\there"',
    );
  });

  test('is read back, quotes undone and a last line break ignored', () => {
    expect(fromTsv('a\tb\r\nc\t\n')).toEqual([
      ['a', 'b'],
      ['c', ''],
    ]);
    expect(fromTsv('"two\nlines"\t"a ""quote"""')).toEqual([['two\nlines', 'a "quote"']]);
    for (const grid of [
      [['x', '"y"\tz', 'w\nv']],
      [['']],
      [
        ['1', '2'],
        ['3', '4'],
      ],
    ]) {
      expect(fromTsv(toTsv(grid))).toEqual(grid);
    }
  });

  test('a cell that only starts with a quote is not quoted', () => {
    expect(fromTsv('"hello" world\tnext')).toEqual([['"hello" world', 'next']]);
    expect(fromTsv('"open')).toEqual([['"open']]);
  });
});

test('a literal input reads back as the same text', () => {
  expect(literal('Rent')).toBe('Rent');
  for (const text of ['12', ' 1e5 ', 'TRUE', 'false', '=A1', "'quoted", '', '  ', '-.5']) {
    expect(literal(text)).toBe(`'${text}`);
  }
});

describe('two editors on a page', () => {
  test('each has its own Format Painter', () => {
    const one = sheetWithColumn().editor as unknown as Editor;
    const two = sheetWithColumn().editor as unknown as Editor;
    togglePaint(one);
    togglePaint(two);
    expect(dismissible(one)).toBe(true);
    expect(dismissible(two)).toBe(true);
    // Turned off in one, it still waits in the other.
    togglePaint(one);
    expect(dismissible(one)).toBe(false);
    expect(dismissible(two)).toBe(true);
    togglePaint(two);
  });

  test("a copy in one leaves the other's Paste Options", () => {
    const { editor: one } = sheetWithColumn();
    const { editor: two } = sheetWithColumn();
    one.select(range(0, 0));
    copyFromMenu(one as unknown as Editor, false);
    one.select(range(0, 3));
    pasteKept(one as unknown as Editor, 'all');
    // Drawn again after the paste, as an editor is after an edit.
    one.version += 1;
    expect(dismissible(one as unknown as Editor)).toBe(true);
    // The other editor copies: the clipboard's mark goes there, the options stay here.
    two.select(range(2, 0));
    copyFromMenu(two as unknown as Editor, false);
    expect(dismissible(one as unknown as Editor)).toBe(true);
  });
});

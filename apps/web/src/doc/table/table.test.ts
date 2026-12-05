import { type DocTable, type Op, Workbook } from '@usual-office/core';
import { expect, test } from 'vitest';
import { copied, fragmentText } from '../clipboard.ts';
import { insertBand, type TableCommand } from './commands.ts';
import { measureRows } from './pagination.ts';
import { paginate } from '../layout.ts';
import { caretAt, DocIndex } from '../model.ts';
import { backspace, deleteForward, selectionAfter } from '../edits.ts';

test('cell paragraphs are indexed in reading order and cannot join across cells', () => {
  using book = Workbook.create();
  book.apply({ type: 'addTab', id: 'doc', kind: 'doc', name: 'Memo' });
  book.apply({
    type: 'insertTable',
    sheet: 'doc',
    after: 'p1',
    table: {
      id: 'table',
      columns: [80, 80],
      rows: [
        {
          id: 'row',
          cells: ['a', 'b'].map((id) => ({
            id,
            paragraphs: [{ id: 'text-' + id, style: 'Normal' }],
          })),
        },
      ],
    },
  });
  const index = new DocIndex(book.doc('doc'));
  expect(index.paragraphs.map((p) => p.id)).toEqual(['p1', 'text-a', 'text-b']);
  expect(backspace(index, 'doc', caretAt({ paragraph: 'text-b', at: 0 }))).toBeUndefined();
  expect(deleteForward(index, 'doc', caretAt({ paragraph: 'text-a', at: 0 }))).toBeUndefined();
});

test('undoing a new last row leaves the caret in the surviving table', () => {
  using book = Workbook.create();
  book.apply({ type: 'addTab', id: 'doc', kind: 'doc', name: 'Memo' });
  book.apply({
    type: 'insertTable',
    sheet: 'doc',
    after: 'p1',
    table: {
      id: 't',
      columns: [100],
      rows: ['a', 'b'].map((id) => ({
        id: 'row-' + id,
        cells: [{ id: 'cell-' + id, paragraphs: [{ id, style: 'Normal' }] }],
      })),
    },
  });
  const before = new DocIndex(book.doc('doc'));
  const change: Op = { type: 'removeTableRows', sheet: 'doc', table: 't', rows: ['row-b'] };
  book.apply(change);
  expect(
    selectionAfter(
      before,
      new DocIndex(book.doc('doc')),
      [change],
      caretAt({ paragraph: 'b', at: 0 }),
    ),
  ).toEqual(caretAt({ paragraph: 'a', at: 0 }));
});

test('a vertical merge that fits on a fresh page stays with its covered row', () => {
  const table: DocTable = {
    id: 't',
    columns: [60, 60],
    rows: [
      {
        id: 'r1',
        cells: [
          { id: 'a', rowSpan: 2, paragraphs: [{ id: 'pa', style: 'Normal' }] },
          { id: 'b', paragraphs: [{ id: 'pb', style: 'Normal' }] },
        ],
      },
      { id: 'r2', cells: [{ id: 'c', paragraphs: [{ id: 'pc', style: 'Normal' }] }] },
    ],
  };
  const measured = measureRows(
    table,
    new Map([
      ['r1', 30],
      ['r2', 30],
    ]),
  );
  const layout = paginate(
    [{ id: 'body', before: 0, after: 0, lines: [60] }, ...measured],
    100,
    130,
  );
  expect(layout.pieces.get('r1')?.[0]?.page).toBe(1);
  expect(layout.pieces.get('r2')?.[0]?.page).toBe(1);
});

test('a backwards rectangle copies whole cells in reading order', () => {
  using book = Workbook.create();
  book.apply({ type: 'addTab', id: 'doc', name: 'Memo', kind: 'doc' });
  const rows = [
    ['a', 'b', 'c'],
    ['d', 'e', 'f'],
  ].map((ids, i) => ({
    id: 'r' + i,
    cells: ids.map((id) => ({
      id,
      paragraphs: [{ id: 'p-' + id, style: 'Normal', runs: [{ text: id + id }] }],
    })),
  }));
  book.apply({
    type: 'insertTable',
    sheet: 'doc',
    table: { id: 't', columns: [80, 80, 80], rows },
  });
  const index = new DocIndex(book.doc('doc'));
  expect(
    fragmentText(
      copied(index, { anchor: { paragraph: 'p-d', at: 1 }, focus: { paragraph: 'p-b', at: 1 } }),
    ),
  ).toBe('aa\nbb\ndd\nee');
});

test('inserting a band through a merge extends its span and keeps the other cells editable', () => {
  using book = Workbook.create();
  book.apply({ type: 'addTab', id: 'doc', kind: 'doc', name: 'Memo' });
  book.apply({
    type: 'insertTable',
    sheet: 'doc',
    table: {
      id: 't',
      columns: [60, 60, 60],
      rows: [
        ['a', 'b', 'c'],
        ['d', 'e', 'f'],
        ['g', 'h', 'i'],
      ].map((ids, i) => ({
        id: 'r' + i,
        cells: ids.map((id) => ({ id, paragraphs: [{ id: 'text-' + id, style: 'Normal' }] })),
      })),
    },
  });
  book.apply({ type: 'mergeTableCells', sheet: 'doc', table: 't', from: 'a', to: 'e' });
  const index = () => new DocIndex(book.doc('doc'));
  const apply = (command: TableCommand, paragraph: string) => {
    const edit = command(index(), caretAt({ paragraph, at: 0 }), 'doc');
    if (!edit) throw new Error('Missing table edit');
    for (const op of edit.ops) book.apply(op);
    expect(index().has(edit.selection.focus.paragraph)).toBe(true);
  };
  apply(insertBand('Left'), 'text-h');
  expect(index().cells.get('text-a')?.position.cell.span).toBe(3);
  apply(insertBand('Below'), 'text-c');
  expect(index().cells.get('text-a')?.position.cell.rowSpan).toBe(3);
  expect(index().tables.get('t')?.cells).toHaveLength(8);
});

test('a repeated heading stays with a row whose footnote needs a fresh page', () => {
  const table: DocTable = {
    id: 't',
    columns: [90],
    rows: [
      { id: 'head', header: true, cells: [] },
      { id: 'row', cells: [] },
    ],
  };
  const note = { id: 'note', paragraphs: [{ id: 'foot', before: 0, after: 0, lines: [20] }] };
  const rows = measureRows(
    table,
    new Map([
      ['head', 20],
      ['row', 25],
    ]),
    new Map([['row', [note]]]),
  );
  const layout = paginate([{ id: 'body', before: 0, after: 0, lines: [35] }, ...rows], 100, 120);
  for (const id of ['head', 'row', 'foot']) expect(layout.pieces.get(id)?.[0]?.page).toBe(1);
});

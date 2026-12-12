import { type DocTable, type Op, Document as LocalDocument } from '@usual-office/core/docs';
import { expect, test } from 'vitest';
import { copied, fragmentText } from '../clipboard.ts';
import { addRow, deleteBand, insertBand, type TableCommand } from './commands.ts';
import { measureRows } from './pagination.ts';
import { paginate } from '../layout.ts';
import { caretAt, DocIndex } from '../model.ts';
import { backspace, deleteForward, selectionAfter, typeText } from '../edits.ts';

test('cell paragraphs are indexed in reading order and cannot join across cells', () => {
  using book = LocalDocument.create();

  book.apply({
    type: 'insertTable',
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
  const index = new DocIndex(book.view());
  expect(index.paragraphs.map((p) => p.id)).toEqual(['p1', 'text-a', 'text-b']);
  expect(backspace(index, 'doc', caretAt({ paragraph: 'text-b', at: 0 }))).toBeUndefined();
  expect(deleteForward(index, caretAt({ paragraph: 'text-a', at: 0 }))).toBeUndefined();
});

test('undoing a new last row leaves the caret in the surviving table', () => {
  using book = LocalDocument.create();

  book.apply({
    type: 'insertTable',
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
  const before = new DocIndex(book.view());
  const change: Op = { type: 'removeTableRows', table: 't', rows: ['row-b'] };
  book.apply(change);
  expect(
    selectionAfter(before, new DocIndex(book.view()), [change], caretAt({ paragraph: 'b', at: 0 })),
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
  using book = LocalDocument.create();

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
    table: { id: 't', columns: [80, 80, 80], rows },
  });
  const index = new DocIndex(book.view());
  expect(
    fragmentText(
      copied(index, { anchor: { paragraph: 'p-d', at: 1 }, focus: { paragraph: 'p-b', at: 1 } }),
    ),
  ).toBe('aa\nbb\ndd\nee');
});

test('inserting a band through a merge extends its span and keeps the other cells editable', () => {
  using book = LocalDocument.create();

  book.apply({
    type: 'insertTable',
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
  book.apply({ type: 'mergeTableCells', table: 't', from: 'a', to: 'e' });
  const index = () => new DocIndex(book.view());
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

test('[DOCS-TABLE-108] a full-width merged header contracts around a deleted column', () => {
  using book = LocalDocument.create();
  const cells = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
    id,
    paragraphs: [{ id: 'p' + id, style: 'Normal', runs: [{ text: id }] }],
  }));
  book.apply({
    type: 'insertTable',
    table: {
      id: 't',
      style: 'Table Grid',
      columns: [40, 50, 60],
      rows: [
        { id: 'r1', cells: cells.slice(0, 3) },
        { id: 'r2', cells: cells.slice(3) },
      ],
    },
  });
  book.apply({ type: 'mergeTableCells', table: 't', from: 'a', to: 'c' });
  const before = book.toJson();
  const index = new DocIndex(book.view());
  const edit = deleteBand('Columns')(index, caretAt({ paragraph: 'pa', at: 0 }), 'doc');
  if (!edit) throw new Error('Expected a column deletion');
  const undo = book.apply(edit.ops);
  const t = new DocIndex(book.view()).tables.get('t')?.table;
  expect(t?.columns).toEqual([50, 60]);
  expect(t?.rows[0]?.cells[0]).toMatchObject({ id: 'a', span: 2 });
  expect(t?.rows[1]?.cells.map((c) => c.id)).toEqual(['e', 'f']);
  book.apply(undo);
  expect(book.toJson()).toBe(before);
});

test('[DOCS-TABLE-108] Tab carries each cell’s paragraph and text formatting to the new row', () => {
  using book = LocalDocument.create();
  book.apply({
    type: 'insertTable',
    table: {
      id: 't',
      columns: [80],
      rows: [
        {
          id: 'r',
          height: 21,
          cells: [
            {
              id: 'c',
              shading: '#ABCDEF',
              paragraphs: [
                {
                  id: 'p',
                  style: 'Normal',
                  align: 'right',
                  runs: [{ text: 'previous', font: 'Georgia', size: 14, bold: true }],
                },
              ],
            },
          ],
        },
      ],
    },
  });
  const grid = new DocIndex(book.view()).tables.get('t');
  if (!grid) throw new Error('Expected table');
  const add = addRow(grid, 1, 0);
  book.apply(add.ops);
  const next = new DocIndex(book.view());
  const type = typeText(next, add.selection, 'next');
  if (!type) throw new Error('Expected text edit');
  book.apply(type.ops);
  expect(new DocIndex(book.view()).tables.get('t')?.table.rows[1]).toMatchObject({
    height: 21,
    cells: [
      {
        shading: '#ABCDEF',
        paragraphs: [
          { align: 'right', runs: [{ text: 'next', font: 'Georgia', size: 14, bold: true }] },
        ],
      },
    ],
  });
});

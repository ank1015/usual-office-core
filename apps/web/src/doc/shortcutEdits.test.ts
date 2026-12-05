import { Document as LocalDocument } from '@usual-office/core';
import { expect, test } from 'vitest';
import { goToDestinations, registerBookmarkSource } from './ShortcutDialogs.tsx';
import { DocIndex, caretAt } from './model.ts';
import { moveRows, splitTable } from './shortcutEdits.ts';

test('[DOCS-KEY-014] a bookmark source contributes only while registered', () => {
  using book = LocalDocument.create();
  const place = { paragraph: 'p1', at: 0 };
  book.apply({
    type: 'setBookmarks',
    bookmarks: [
      { id: 'native', name: 'Chapter', range: { from: place, to: place } },
      { id: 'hidden', name: '_Ref1', range: { from: place, to: place } },
    ],
  });
  const index = new DocIndex(book.view());
  const native = { label: 'Chapter', place };
  expect(goToDestinations(index, [])['Bookmark']).toEqual([native]);
  const bookmarks = [{ label: 'Exhibit A', place: index.start() }];
  const remove = registerBookmarkSource(() => bookmarks);
  try {
    expect(goToDestinations(index, [])['Bookmark']).toEqual([native, ...bookmarks]);
  } finally {
    remove();
  }
  expect(goToDestinations(index, [])['Bookmark']).toEqual([native]);
});

const cell = (id: string) => ({
  id,
  paragraphs: [{ id: 'p' + id, style: 'Normal', runs: [{ text: id }] }],
});

test('[DOCS-KEY-014] row moves preserve vertical merges and split keeps their text above the break', () => {
  using book = LocalDocument.create();

  book.apply({
    type: 'insertTable',
    after: 'p1',
    table: {
      id: 't',
      columns: [80, 80],
      rows: [
        { id: 'r1', cells: [{ ...cell('a'), rowSpan: 2 }, cell('b')] },
        { id: 'r2', cells: [cell('c')] },
        { id: 'r3', cells: [cell('d'), cell('e')] },
      ],
    },
  });
  const original = book.toJson(),
    index = new DocIndex(book.view()),
    at = caretAt({ paragraph: 'pc', at: 0 });
  const move = moveRows(index, at, true);
  if (!move) throw Error('Expected a move');
  const undo = book.apply(move.ops);
  expect(new DocIndex(book.view()).tables.get('t')?.table.rows.map((r) => r.id)).toEqual([
    'r3',
    'r1',
    'r2',
  ]);
  book.apply(undo);
  expect(book.toJson()).toBe(original);
  const edit = splitTable(index, at);
  if (!edit) throw Error('Expected a split');
  const reverse = book.apply(edit.ops);
  const tables = [...new DocIndex(book.view()).tables.values()];
  expect(tables).toHaveLength(2);
  expect(tables[0]?.at(0, 0)?.cell.paragraphs[0]?.runs?.[0]?.text).toBe('a');
  expect(tables[1]?.at(0, 0)?.cell.paragraphs[0]?.runs ?? []).toHaveLength(0);
  expect(tables[1]?.at(0, 1)?.cell.id).toBe('c');
  book.apply(reverse);
  expect(book.toJson()).toBe(original);
});

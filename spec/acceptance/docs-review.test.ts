import { expect, test } from 'vitest';
import { Document as LocalDocument, type Op } from '../../packages/core/src/index.ts';

const paragraph = 'p1';
const mark = { id: 'revision', author: 'Ana', time: 42 };
const place = (at: number, p = paragraph) => ({ paragraph: p, at });
const insert = (at: number, text: string): Op => ({
  type: 'insertText',
  paragraph,
  at,
  text,
});
const del = (from: number, to: number): Op => ({ type: 'deleteText', paragraph, from, to });
function memo() {
  const book = LocalDocument.create();

  book.apply(insert(0, 'abcd'));
  return book;
}
function change(book: LocalDocument, ops: Op[]) {
  return { reverse: book.apply(ops) };
}
const comment = {
  type: 'addComment',
  from: place(1),
  to: place(3),
  id: 'thread',
  author: 'Ana',
  text: 'Why?',
  at: 42,
} as const;
test('[DOCS-COMMENT-001] anchors follow their text through typing, splits, joins and deletion', () => {
  using book = memo();
  book.apply(comment);
  book.apply(insert(1, '<'));
  book.apply(insert(4, '>'));
  book.apply(insert(3, 'X'));
  book.apply({ type: 'splitParagraph', paragraph, at: 3, id: 'second' });
  expect(book.comments()[0]).toMatchObject({ from: place(2), to: place(2, 'second') });
  book.apply({ type: 'joinParagraphs', paragraph });
  const before = book.toJson();
  const { reverse } = change(book, [del(1, 6)]);
  expect(book.comments()[0]).toMatchObject({ from: place(1), to: place(1), deleted: true });
  change(book, reverse);
  expect(book.toJson()).toBe(before);
  book.apply({ type: 'resolveThread', thread: 'thread', resolved: true });
  book.apply({
    type: 'replyComment',
    thread: 'thread',
    id: 'reply',
    author: 'Ben',
    text: 'Yes',
    at: 52,
  });
  expect(book.comments()[0]).toMatchObject({
    resolved: false,
    messages: [{ id: 'thread' }, { id: 'reply' }],
  });
  book.apply({ type: 'deleteComment', id: 'thread' });
  expect(book.comments()).toEqual([]);
});
test('[DOCS-SUGGEST-001] runs and paragraph breaks carry authorship', () => {
  using book = memo();
  book.apply({ type: 'formatText', paragraph, from: 1, to: 3, marks: { deleted: mark } });
  book.apply({ type: 'splitParagraph', paragraph, at: 2, id: 'next' });
  book.apply({ type: 'setParagraph', paragraph: 'next', settings: { inserted: mark } });
  expect(book.view().blocks).toMatchObject([
    { runs: [{ text: 'a' }, { text: 'b', deleted: mark }] },
    { inserted: mark, runs: [{ text: 'c', deleted: mark }, { text: 'd' }] },
  ]);
});
test('[DOCS-SUGGEST-002] selective accept and reject all undo exactly', () => {
  using book = memo();
  book.apply({ type: 'formatText', paragraph, from: 0, to: 2, marks: { deleted: mark } });
  book.apply({ type: 'splitParagraph', paragraph, at: 2, id: 'next' });
  book.apply({
    type: 'setParagraph',
    paragraph: 'next',
    settings: { inserted: { ...mark, id: 'break' } },
  });
  const before = book.toJson();
  const { reverse } = change(book, [{ type: 'acceptSuggestions', ids: [mark.id] }]);
  expect(book.view().blocks).toMatchObject([{ runs: [] }, { inserted: { id: 'break' } }]);
  change(book, reverse);
  expect(book.toJson()).toBe(before);
  const rejected = change(book, [{ type: 'rejectSuggestions' }]);
  expect(book.view().blocks).toMatchObject([{ runs: [{ text: 'abcd' }] }]);
  change(book, rejected.reverse);
  expect(book.toJson()).toBe(before);
});
test('[DOCS-SUGGEST-003] a reviewed document reopens with its marks and deleted anchor', () => {
  using book = memo();
  book.apply(comment);
  book.apply(del(1, 3));
  book.apply({ type: 'formatText', paragraph, from: 0, to: 1, marks: { inserted: mark } });
  const saved = book.toJson();
  expect(JSON.parse(saved).version).toBe(1);
  using reopened = LocalDocument.fromJson(saved);
  expect(reopened.toJson()).toBe(saved);
});
test('[DOCS-SUGGEST-007] deleting a mixture of original text and own inserted text', () => {
  using book = memo();
  const before = book.toJson();
  const ops = book.suggestEdits([insert(2, 'new'), del(1, 6)], mark);
  expect(book.toJson()).toBe(before);
  change(book, ops);
  expect(book.view().blocks).toMatchObject([
    { runs: [{ text: 'a' }, { text: 'bc', deleted: mark }, { text: 'd' }] },
  ]);
});

test('[DOCS-SUGGEST-007] replacing a range spanning three paragraphs preserves all three until review', () => {
  using book = memo();
  book.apply({
    type: 'insertParagraphs',
    after: paragraph,
    paragraphs: [
      { id: 'b', style: 'Normal', runs: [{ text: 'middle' }] },
      { id: 'c', style: 'Normal', runs: [{ text: 'last' }] },
    ],
  });
  const before = book.toJson();
  const ops: Op[] = [
    { type: 'deleteText', paragraph: 'c', from: 0, to: 2 },
    del(2, 4),
    { type: 'removeParagraphs', paragraphs: ['b'] },
    { type: 'joinParagraphs', paragraph },
    insert(2, 'X'),
    insert(4, 'Y'),
  ];
  using ordinary = LocalDocument.fromJson(before);
  change(ordinary, ops);
  change(book, book.suggestEdits(ops, mark));
  expect(book.view().blocks).toMatchObject([
    { joined: mark },
    { joined: mark, runs: [{ deleted: mark }] },
    { id: 'c' },
  ]);
  const reviewed = book.toJson();
  change(book, [{ type: 'rejectSuggestions' }]);
  expect(book.toJson()).toBe(before);
  using accepted = LocalDocument.fromJson(reviewed);
  change(accepted, [{ type: 'acceptSuggestions' }]);
  expect(accepted.view()).toEqual(ordinary.view());
});

const cell = (id: string) => ({
  id,
  paragraphs: [{ id: 'p-' + id, style: 'Normal', runs: [{ text: id }] }],
});

test('[DOCS-COMMENT-001] cell paragraphs keep their thread through merge, split, column removal and undo', () => {
  using book = memo();
  book.apply({
    type: 'insertTable',
    after: paragraph,
    table: {
      id: 'table',
      columns: [60, 60],
      rows: [{ id: 'row', cells: [cell('aa'), cell('bb')] }],
    },
  });
  book.apply({ ...comment, from: place(0, 'p-bb'), to: place(2, 'p-bb') });
  const before = book.toJson();
  const merge = change(book, [{ type: 'mergeTableCells', table: 'table', from: 'aa', to: 'bb' }]);
  expect(book.comments()[0]).toMatchObject({ from: place(0, 'p-bb'), to: place(2, 'p-bb') });
  const split = change(book, [
    { type: 'splitTableCell', cell: 'aa', ids: [{ cell: 'fresh', paragraph: 'empty' }] },
  ]);
  expect(book.comments()[0]).toMatchObject({ from: place(0, 'p-bb'), to: place(2, 'p-bb') });
  change(book, split.reverse);
  change(book, merge.reverse);
  expect(book.toJson()).toBe(before);
  const removed = change(book, [{ type: 'removeTableColumns', table: 'table', at: 1, count: 1 }]);
  expect(book.comments()[0]).toMatchObject({
    from: place(2, 'p-aa'),
    to: place(2, 'p-aa'),
    deleted: true,
  });
  change(book, removed.reverse);
  expect(book.toJson()).toBe(before);
});

test('[DOCS-COMMENT-001] removing a note reference or header keeps its thread and undo puts the anchor back', () => {
  using book = memo();
  const part = { id: 'inner', style: 'Normal', runs: [{ text: 'inner' }] };
  for (const kind of ['note', 'header'] as const) {
    const put: Op =
      kind === 'note'
        ? {
            type: 'insertNote',
            paragraph,
            at: 1,
            note: { id: 'fn', kind: 'foot', paragraphs: [part] },
          }
        : { type: 'setDocPart', part: 'header', paragraphs: [part] };
    const drop: Op =
      kind === 'note' ? del(1, 2) : { type: 'setDocPart', part: 'header', paragraphs: [] };
    const setup = change(book, [put]);
    book.apply({ ...comment, from: place(1, 'inner'), to: place(3, 'inner') });
    const before = book.toJson();
    const { reverse } = change(book, [drop]);
    expect(book.comments()[0]).toMatchObject({ from: place(4), to: place(4), deleted: true });
    change(book, reverse);
    expect(book.toJson()).toBe(before);
    book.apply({ type: 'deleteComment', id: 'thread' });
    change(book, setup.reverse);
  }
});

test('[DOCS-SUGGEST-002] accepting a deleted note reference restores its marked nested note on undo', () => {
  using book = LocalDocument.fromDoc({
    page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
    blocks: [
      {
        kind: 'paragraph',
        id: paragraph,
        style: 'Normal',
        runs: [{ text: '\uFFFC', object: { kind: 'note', note: 'outer' } }],
      },
    ],
    notes: [
      {
        id: 'inner',
        kind: 'foot',
        paragraphs: [{ id: 'inside', style: 'Normal', runs: [{ text: 'why', deleted: mark }] }],
      },
      {
        id: 'outer',
        kind: 'foot',
        paragraphs: [
          {
            id: 'outside',
            style: 'Normal',
            runs: [{ text: '\uFFFC', object: { kind: 'note', note: 'inner' }, deleted: mark }],
          },
        ],
      },
    ],
  });
  const before = book.toJson();
  const accepted = change(book, [{ type: 'acceptSuggestions' }]);
  expect(book.view().notes?.map((n) => n.id)).toEqual(['outer']);
  change(book, accepted.reverse);
  expect(book.toJson()).toBe(before);
});

import { expect, test } from 'vitest';
import { Workbook, engineVersion, type Op } from '../../packages/core/src/index.ts';

const sheet = 'memo';
const paragraph = 'p1';
const mark = { id: 'revision', author: 'Ana', time: 42 };
const place = (at: number, p = paragraph) => ({ paragraph: p, at });
const insert = (at: number, text: string): Op => ({
  type: 'insertText',
  sheet,
  paragraph,
  at,
  text,
});
const del = (from: number, to: number): Op => ({ type: 'deleteText', sheet, paragraph, from, to });
function memo() {
  const book = Workbook.create();
  book.apply({ type: 'addTab', id: sheet, name: 'Memo', kind: 'doc' });
  book.apply(insert(0, 'abcd'));
  return book;
}
function change(book: Workbook, ops: Op[]) {
  return book.applyEnvelope({
    id: 'change',
    device: 'test',
    count: 1,
    time: { unixMs: 42, utcOffsetMinutes: 0 },
    author: { id: 'ana', name: 'Ana' },
    engine: engineVersion(),
    ops,
  });
}
const comment = {
  type: 'addComment',
  sheet,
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
  book.apply({ type: 'splitParagraph', sheet, paragraph, at: 3, id: 'second' });
  expect(book.comments(sheet)[0]).toMatchObject({ from: place(2), to: place(2, 'second') });
  book.apply({ type: 'joinParagraphs', sheet, paragraph });
  const before = book.toJson();
  const { reverse } = change(book, [del(1, 6)]);
  expect(book.comments(sheet)[0]).toMatchObject({ from: place(1), to: place(1), deleted: true });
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
  expect(book.comments(sheet)[0]).toMatchObject({
    resolved: false,
    messages: [{ id: 'thread' }, { id: 'reply' }],
  });
  book.apply({ type: 'deleteComment', id: 'thread' });
  expect(book.comments(sheet)).toEqual([]);
});
test('[DOCS-SUGGEST-001] runs and paragraph breaks carry authorship', () => {
  using book = memo();
  book.apply({ type: 'formatText', sheet, paragraph, from: 1, to: 3, marks: { deleted: mark } });
  book.apply({ type: 'splitParagraph', sheet, paragraph, at: 2, id: 'next' });
  book.apply({ type: 'setParagraph', sheet, paragraph: 'next', settings: { inserted: mark } });
  expect(book.doc(sheet).blocks).toMatchObject([
    { runs: [{ text: 'a' }, { text: 'b', deleted: mark }] },
    { inserted: mark, runs: [{ text: 'c', deleted: mark }, { text: 'd' }] },
  ]);
});
test('[DOCS-SUGGEST-002] selective accept and reject all undo exactly', () => {
  using book = memo();
  book.apply({ type: 'formatText', sheet, paragraph, from: 0, to: 2, marks: { deleted: mark } });
  book.apply({ type: 'splitParagraph', sheet, paragraph, at: 2, id: 'next' });
  book.apply({
    type: 'setParagraph',
    sheet,
    paragraph: 'next',
    settings: { inserted: { ...mark, id: 'break' } },
  });
  const before = book.toJson();
  const { reverse } = change(book, [{ type: 'acceptSuggestions', sheet, ids: [mark.id] }]);
  expect(book.doc(sheet).blocks).toMatchObject([{ runs: [] }, { inserted: { id: 'break' } }]);
  change(book, reverse);
  expect(book.toJson()).toBe(before);
  const rejected = change(book, [{ type: 'rejectSuggestions', sheet }]);
  expect(book.doc(sheet).blocks).toMatchObject([{ runs: [{ text: 'abcd' }] }]);
  change(book, rejected.reverse);
  expect(book.toJson()).toBe(before);
});
test('[DOCS-SUGGEST-003] a reviewed document reopens with its marks and deleted anchor', () => {
  using book = memo();
  book.apply(comment);
  book.apply(del(1, 3));
  book.apply({ type: 'formatText', sheet, paragraph, from: 0, to: 1, marks: { inserted: mark } });
  const saved = book.toJson();
  expect(JSON.parse(saved).version).toBe(22);
  using reopened = Workbook.fromJson(saved);
  expect(reopened.toJson()).toBe(saved);
});
test('[DOCS-SUGGEST-007] deleting a mixture of original text and own inserted text', () => {
  using book = memo();
  const before = book.toJson();
  const ops = book.suggestEdits(sheet, [insert(2, 'new'), del(1, 6)], mark);
  expect(book.toJson()).toBe(before);
  change(book, ops);
  expect(book.doc(sheet).blocks).toMatchObject([
    { runs: [{ text: 'a' }, { text: 'bc', deleted: mark }, { text: 'd' }] },
  ]);
});

test('[DOCS-SUGGEST-007] replacing a range spanning three paragraphs preserves all three until review', () => {
  using book = memo();
  book.apply({
    type: 'insertParagraphs',
    sheet,
    after: paragraph,
    paragraphs: [
      { id: 'b', style: 'Normal', runs: [{ text: 'middle' }] },
      { id: 'c', style: 'Normal', runs: [{ text: 'last' }] },
    ],
  });
  const before = book.toJson();
  const ops: Op[] = [
    { type: 'deleteText', sheet, paragraph: 'c', from: 0, to: 2 },
    del(2, 4),
    { type: 'removeParagraphs', sheet, paragraphs: ['b'] },
    { type: 'joinParagraphs', sheet, paragraph },
    insert(2, 'X'),
    insert(4, 'Y'),
  ];
  using ordinary = Workbook.fromJson(before);
  change(ordinary, ops);
  change(book, book.suggestEdits(sheet, ops, mark));
  expect(book.doc(sheet).blocks).toMatchObject([
    { joined: mark },
    { joined: mark, runs: [{ deleted: mark }] },
    { id: 'c' },
  ]);
  const reviewed = book.toJson();
  change(book, [{ type: 'rejectSuggestions', sheet }]);
  expect(book.toJson()).toBe(before);
  using accepted = Workbook.fromJson(reviewed);
  change(accepted, [{ type: 'acceptSuggestions', sheet }]);
  expect(accepted.doc(sheet)).toEqual(ordinary.doc(sheet));
});

const cell = (id: string) => ({
  id,
  paragraphs: [{ id: 'p-' + id, style: 'Normal', runs: [{ text: id }] }],
});

test('[DOCS-COMMENT-001] cell paragraphs keep their thread through merge, split, column removal and undo', () => {
  using book = memo();
  book.apply({
    type: 'insertTable',
    sheet,
    after: paragraph,
    table: {
      id: 'table',
      columns: [60, 60],
      rows: [{ id: 'row', cells: [cell('aa'), cell('bb')] }],
    },
  });
  book.apply({ ...comment, from: place(0, 'p-bb'), to: place(2, 'p-bb') });
  const before = book.toJson();
  const merge = change(book, [
    { type: 'mergeTableCells', sheet, table: 'table', from: 'aa', to: 'bb' },
  ]);
  expect(book.comments(sheet)[0]).toMatchObject({ from: place(0, 'p-bb'), to: place(2, 'p-bb') });
  const split = change(book, [
    { type: 'splitTableCell', sheet, cell: 'aa', ids: [{ cell: 'fresh', paragraph: 'empty' }] },
  ]);
  expect(book.comments(sheet)[0]).toMatchObject({ from: place(0, 'p-bb'), to: place(2, 'p-bb') });
  change(book, split.reverse);
  change(book, merge.reverse);
  expect(book.toJson()).toBe(before);
  const removed = change(book, [
    { type: 'removeTableColumns', sheet, table: 'table', at: 1, count: 1 },
  ]);
  expect(book.comments(sheet)[0]).toMatchObject({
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
            sheet,
            paragraph,
            at: 1,
            note: { id: 'fn', kind: 'foot', paragraphs: [part] },
          }
        : { type: 'setDocPart', sheet, part: 'header', paragraphs: [part] };
    const drop: Op =
      kind === 'note' ? del(1, 2) : { type: 'setDocPart', sheet, part: 'header', paragraphs: [] };
    const setup = change(book, [put]);
    book.apply({ ...comment, from: place(1, 'inner'), to: place(3, 'inner') });
    const before = book.toJson();
    const { reverse } = change(book, [drop]);
    expect(book.comments(sheet)[0]).toMatchObject({ from: place(4), to: place(4), deleted: true });
    change(book, reverse);
    expect(book.toJson()).toBe(before);
    book.apply({ type: 'deleteComment', id: 'thread' });
    change(book, setup.reverse);
  }
});

test('[DOCS-SUGGEST-002] a decision keeps concurrent typing and suggestions it did not see', () => {
  using book = memo();
  book.apply({ type: 'formatText', sheet, paragraph, from: 0, to: 4, marks: { deleted: mark } });
  const accept: Op = { type: 'acceptSuggestions', sheet };
  const peer = { ...mark, id: 'peer', author: 'Ben' };
  const typed: Op = {
    type: 'insertText',
    sheet,
    paragraph,
    at: 2,
    text: 'new',
    marks: { inserted: peer },
  };
  using other = Workbook.fromJson(book.toJson());
  const [accepted, moved] = book.transformSequences([accept], [typed]);
  change(book, [typed, ...accepted]);
  change(other, [accept, ...moved]);
  expect(book.toJson()).toBe(other.toJson());
  expect(book.doc(sheet).blocks).toMatchObject([{ runs: [{ text: 'new', inserted: peer }] }]);
});

test('[DOCS-COMMENT-001] a comment converges when its text is accepted as deleted while a peer types inside it', () => {
  using base = memo();
  base.apply(comment);
  base.apply({ type: 'formatText', sheet, paragraph, from: 1, to: 3, marks: { deleted: mark } });
  const review: Op = { type: 'acceptSuggestions', sheet };
  const peer = insert(2, 'x');
  for (const [first, second] of [
    [peer, review],
    [review, peer],
  ] as const) {
    using a = Workbook.fromJson(base.toJson());
    using b = Workbook.fromJson(base.toJson());
    change(a, [first, ...base.transform(second, first, true)]);
    change(b, [second, ...base.transform(first, second, false)]);
    expect(b.comments(sheet)).toEqual(a.comments(sheet));
  }
});

test('[DOCS-COMMENT-001] undoing thread deletion after a peer edit restores its moved range', () => {
  using book = memo();
  book.apply(comment);
  const { reverse } = change(book, [{ type: 'deleteComment', id: 'thread' }]);
  const peer = insert(0, 'xyz');
  const [restore] = book.transformSequences(reverse, [peer]);
  change(book, [peer, ...restore]);
  expect(book.comments(sheet)[0]).toMatchObject({ from: place(4), to: place(6) });
});

test('[DOCS-SUGGEST-002] accepting a deleted note reference restores its marked nested note on undo', () => {
  using book = Workbook.fromDoc(sheet, 'Memo', {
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
  const accepted = change(book, [{ type: 'acceptSuggestions', sheet }]);
  expect(book.doc(sheet).notes?.map((n) => n.id)).toEqual(['outer']);
  change(book, accepted.reverse);
  expect(book.toJson()).toBe(before);
});

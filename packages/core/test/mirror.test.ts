import { expect, test } from 'vitest';
import { Document, type Op } from '../src/index.ts';

test.each([317, 923, 3941])(
  'editor mirror follows batches, refusals, undo and redo (DOCS-MODEL-005), seed %i',
  (seed) => {
    using book = Document.create();
    const check = () => {
      expect(book.editorView().doc).toStrictEqual(book.view());
      expect(book.editorView().comments).toStrictEqual(book.comments());
    };
    const execute = (ops: Op[]) => {
      const reverse = book.apply(ops);
      check();
      return reverse;
    };
    check();
    const undo: Op[][] = [];
    const apply = (...ops: Op[]) => undo.push(execute(ops));
    apply(
      { type: 'insertText', paragraph: 'p1', at: 0, text: 'Research' },
      { type: 'splitParagraph', paragraph: 'p1', at: 4, id: 'p2' },
      { type: 'insertText', paragraph: 'p2', at: 0, text: 'Pasted text' },
    );
    apply({
      type: 'addComment',
      id: 'thread',
      author: 'Editor',
      at: 1,
      text: 'Review',
      from: { paragraph: 'p1', at: 1 },
      to: { paragraph: 'p2', at: 2 },
    });
    apply({
      type: 'insertTable',
      after: 'p1',
      table: {
        id: 'table',
        columns: [60],
        rows: [
          { id: 'row', cells: [{ id: 'cell', paragraphs: [{ id: 'inside', style: 'Normal' }] }] },
        ],
      },
    });
    apply({ type: 'insertText', paragraph: 'inside', at: 0, text: 'Cell' });
    apply({ type: 'setDocPage', width: 640 });
    apply({
      type: 'insertParagraphs',
      after: 'p1',
      paragraphs: [{ kind: 'toc', id: 'toc', levels: 3 }],
    });
    apply({ type: 'setParagraph', paragraph: 'p2', style: 'Heading 1' });
    apply({
      type: 'setParagraph',
      paragraph: 'p1',
      settings: { list: { kind: 'number', level: 0 } },
    });
    apply({
      type: 'setParagraph',
      paragraph: 'p2',
      settings: { list: { kind: 'number', level: 0 } },
    });
    apply({
      type: 'replyComment',
      thread: 'thread',
      id: 'reply',
      author: 'Reader',
      text: 'Agreed',
      at: 2,
    });
    apply({
      type: 'formatText',
      paragraph: 'p2',
      from: 0,
      to: 1,
      marks: { inserted: { id: 'revision', author: 'Reader', time: 3 } },
    });
    apply({ type: 'rejectSuggestions' });
    apply({
      type: 'setBookmarks',
      bookmarks: [
        {
          id: 'bm',
          name: 'Research',
          range: {
            from: { paragraph: 'p1', at: 1 },
            to: { paragraph: 'p1', at: 2 },
          },
        },
      ],
    });
    apply({ type: 'setDocPart', part: 'header', paragraphs: [{ id: 'hdr', style: 'Header' }] });
    apply({
      type: 'insertNote',
      paragraph: 'p1',
      at: 0,
      note: { id: 'note', kind: 'foot', paragraphs: [{ id: 'foot', style: 'Normal' }] },
    });
    apply({ type: 'setBookmarks', bookmarks: [] });
    let state = seed;
    const random = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % n;
    };
    for (let i = 0; i < 65; i++) {
      const paragraphs = book.editorView().doc.blocks.filter((b) => b.kind === 'paragraph');
      const p = paragraphs[random(paragraphs.length)];
      if (!p) throw new Error('Missing paragraph');
      const length = (p.runs ?? []).reduce((n, r) => n + r.text.length, 0);
      const at = random(length + 1);
      switch (random(5)) {
        case 0:
          apply({ type: 'splitParagraph', paragraph: p.id, at, id: 'split' + i });
          break;
        case 1:
          apply({ type: 'setParagraph', paragraph: p.id, style: 'Heading 1' });
          break;
        case 2:
          apply({ type: 'deleteText', paragraph: p.id, from: Math.max(0, at - 1), to: at });
          break;
        default:
          apply({ type: 'insertText', paragraph: p.id, at, text: 'x' });
      }
    }
    const before = book.editorView();
    expect(() =>
      book.apply([
        { type: 'insertText', paragraph: 'p1', at: 0, text: 'x' },
        { type: 'joinParagraphs', paragraph: 'missing' },
      ]),
    ).toThrow();
    expect(book.editorView()).toBe(before);
    check();
    const redo = undo.toReversed().map(execute);
    redo.toReversed().forEach(execute);
  },
);

test('a worker receives exactly the requested revision, including edits since the last save', () => {
  using blank = Document.create();
  using book = Document.openEditor(blank.toJson());
  const op = { type: 'insertText', paragraph: 'p1', at: 0, text: 'first' } as const;
  const edit = { ...op, text: 'first' };
  book.apply(edit);
  edit.text = 'mutated input';
  const transfer = book.workerSnapshot();
  const expected = book.docx();
  book.apply({ ...op, text: 'second' });
  book.toJson();
  expect(book.workerSnapshot().pending).toEqual([]);
  using worker = Document.fromJson(transfer.content);
  worker.apply(transfer.pending);
  expect(worker.docx()).toEqual(expected);
});

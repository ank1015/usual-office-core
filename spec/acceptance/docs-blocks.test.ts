// Phase 3 documents through the same engine boundary as the editor.
import { expect, test } from 'vitest';

import { addAsset, Document as LocalDocument } from '../../packages/core/src/index.ts';

test('[DOCS-BLOCK-001] a new document has a paragraph block and empty parts', () => {
  using book = LocalDocument.create();

  expect(book.view()).toMatchObject({
    blocks: [{ kind: 'paragraph', id: 'p1', style: 'Normal', runs: [] }],
    header: [],
    footer: [],
    notes: [],
  });
});

const p = (id: string) => ({ id, style: 'Normal', runs: [{ text: id }] });

test('[DOCS-BLOCK-002] edits find paragraphs in each part and stay in their list', () => {
  using book = LocalDocument.fromDoc({
    page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
    blocks: [
      { kind: 'paragraph', ...p('body') },
      {
        kind: 'table',
        id: 'table',
        columns: [100],
        rows: [{ id: 'row', cells: [{ id: 'cell', paragraphs: [p('cell-text')] }] }],
      },
    ],
    header: [p('head')],
    footer: [p('foot')],
    notes: [{ id: 'note', kind: 'end', paragraphs: [p('note-text')] }],
  });
  for (const [container, id] of [
    ['header', 'head'],
    ['footer', 'foot'],
    ['cell', 'cell-text'],
    ['note', 'note-text'],
  ] as const) {
    book.apply({ type: 'insertText', paragraph: id, at: 0, text: '!' });
    book.apply({ type: 'splitParagraph', paragraph: id, at: 1, id: 'other' });
    book.apply({ type: 'joinParagraphs', paragraph: id });
    const before = book.toJson();
    expect(() => book.apply({ type: 'removeParagraphs', paragraphs: [id] })).toThrow();
    expect(() =>
      book.apply({ type: 'splitParagraph', paragraph: id, at: 1, id: 'body' }),
    ).toThrow();
    expect(() => book.apply({ type: 'joinParagraphs', paragraph: id })).toThrow();
    expect(book.toJson()).toBe(before);
    book.apply({
      type: 'insertParagraphs',
      after: { in: container },
      paragraphs: [p('before')],
    });
    book.apply({ type: 'removeParagraphs', paragraphs: ['before'] });
    expect(book.toJson()).toBe(before);
  }
  expect(book.view().header?.[0]?.runs).toEqual([{ text: '!head' }]);
  using reopened = LocalDocument.fromJson(book.toJson());
  expect(reopened.view()).toEqual(book.view());
});

test('[DOCS-BLOCK-006] stored paragraph operations replay on the upgraded body', () => {
  using book = LocalDocument.create();

  book.apply({ type: 'setDoc', paragraphs: [{ id: 'a', style: 'Title' }] });
  book.apply({
    type: 'insertParagraphs',
    after: 'a',
    paragraphs: [{ id: 'b', style: 'Normal' }],
  });
  expect(book.view().blocks.map((b) => [b.kind, b.id])).toEqual([
    ['paragraph', 'a'],
    ['paragraph', 'b'],
  ]);
  expect(JSON.parse(book.toJson())).toMatchObject({ version: 1 });
});

function memo() {
  const book = LocalDocument.create();

  return book;
}

test('[DOCS-OBJECT-001] objects occupy one UTF-16 position and keep their own runs', () => {
  using book = memo();
  const insert = { type: 'insertText', paragraph: 'p1', text: '\uFFFC' } as const;
  expect(() => book.apply({ ...insert, at: 0 })).toThrow();
  for (const at of [0, 1])
    book.apply({ ...insert, at, marks: { object: { kind: 'page' }, bold: true } });
  book.apply({ ...insert, at: 2, text: 'x' });
  const block = book.view().blocks[0];
  expect(block?.kind === 'paragraph' && block.runs).toEqual([
    { text: '\uFFFC', object: { kind: 'page' }, bold: true },
    { text: '\uFFFC', object: { kind: 'page' }, bold: true },
    { text: 'x', bold: true },
  ]);
  expect(() =>
    book.apply({ ...insert, text: 'xx', at: 0, marks: { object: { kind: 'pages' } } }),
  ).toThrow();
});

test('[DOCS-OBJECT-003] link marks accept web, mail and internal links', () => {
  using book = memo();
  const op = { type: 'insertText', paragraph: 'p1', text: 'x', at: 0 } as const;
  for (const link of ['https://example.com', 'http://example.com', 'mailto:a@example.com', '#p1'])
    book.apply({ ...op, marks: { link } });
  expect(() => book.apply({ ...op, marks: { link: 'javascript:bad' } })).toThrow();
  expect(book.docStyles().find((s) => s.name === 'Hyperlink')).toMatchObject({
    color: '#0563C1',
    underline: true,
  });
});

test('[DOCS-PAGE-101] a break is a clearable paragraph setting', () => {
  using book = memo();
  book.apply({
    type: 'setParagraph',
    paragraph: 'p1',
    settings: { pageBreakBefore: true },
  });
  expect(book.view().blocks[0]).toMatchObject({ pageBreakBefore: true });
});

test('[DOCS-PAGE-102] page setup checks the resulting printable area atomically', () => {
  using book = memo();
  book.apply({
    type: 'setDocPage',
    width: 800,
    color: '#AABBCC',
    headerDistance: 40,
  });
  const before = book.toJson();
  expect(() => book.apply({ type: 'setDocPage', width: 100, color: null })).toThrow();
  expect(book.toJson()).toBe(before);
  expect(book.view().page).toMatchObject({
    width: 800,
    color: '#AABBCC',
    headerDistance: 40,
    footerDistance: 36,
  });
});

test('[DOCS-BLOCK-003] header and footer styles are single spaced and their parts can be cleared', () => {
  using book = memo();
  for (const part of ['header', 'footer'] as const) {
    const style = part === 'header' ? 'Header' : 'Footer';
    book.apply({
      type: 'setDocPart',
      part,
      paragraphs: [{ ...p(part + '1'), style }],
    });
    expect(book.docStyles().find((s) => s.name === style)).toMatchObject({
      size: 11,
      spaceAfter: 0,
      spaceBefore: 0,
      lineSpacing: 1,
    });
    book.apply({ type: 'setDocPart', part, paragraphs: [] });
    expect(book.view()[part]).toEqual([]);
  }
});
const cell = (id: string) => ({ id, paragraphs: [p('text-' + id)] });
const row = (id: string, ...ids: string[]) => ({ id, cells: ids.map(cell) });
const grid = { id: 'grid', columns: [90, 110], rows: [row('r1', 'a', 'b'), row('r2', 'c', 'd')] };
function tableOf(book: LocalDocument) {
  const table = book.view().blocks.find((b) => b.kind === 'table');
  if (!table || table.kind !== 'table') throw new Error('no table');
  return table;
}
test('[DOCS-TABLE-001] table cells cover a rectangle and have editable paragraphs', () => {
  using book = memo();
  expect(book.docTableStyles().length).toBeGreaterThanOrEqual(21);
  expect(book.docTableStyles().map((s) => s.name)).toEqual(
    expect.arrayContaining([
      'Table Grid',
      'Plain Table 1',
      'Grid Table 1 Light',
      'Grid Table 4 - Accent 1',
      'List Table 3 - Accent 1',
    ]),
  );
  const insert = { type: 'insertTable', after: 'p1' } as const;
  expect(() => book.apply({ ...insert, table: { ...grid, rows: [row('r', 'only')] } })).toThrow();
  book.apply({ ...insert, table: { kind: 'table', ...grid } });
  book.apply({ type: 'insertText', paragraph: 'text-b', at: 0, text: '!' });
  expect(tableOf(book).rows[0]?.cells[1]?.paragraphs[0]?.runs).toEqual([{ text: '!text-b' }]);
  expect(() =>
    book.apply({ ...insert, after: 'text-b', table: { ...grid, id: 'nested' } }),
  ).toThrow();
});

test('[DOCS-TABLE-002] insert and remove bands, set properties, merge and split a rectangle', () => {
  using book = memo();
  const args = { documentId: 'memo', table: 'grid' };
  book.apply({ type: 'insertTable', table: grid });
  book.apply({ type: 'insertTableRows', ...args, at: 1, rows: [row('mid', 'x', 'y')] });
  book.apply({
    type: 'insertTableColumns',
    ...args,
    at: 1,
    widths: [80],
    cells: [[cell('u')], [cell('v')], [cell('w')]],
  });
  book.apply({ type: 'removeTableRows', ...args, rows: ['mid'] });
  book.apply({ type: 'removeTableColumns', ...args, at: 1, count: 1 });
  book.apply({
    type: 'setTable',
    ...args,
    settings: { style: 'Plain Table 1', align: 'center', indent: 4 },
  });
  book.apply({
    type: 'setTableCell',
    cell: 'a',
    settings: { shading: '#FFCC00', vAlign: 'top' },
  });
  book.apply({ type: 'mergeTableCells', ...args, from: 'd', to: 'a' });
  const merged = tableOf(book);
  expect(merged.rows[0]?.cells[0]).toMatchObject({
    id: 'a',
    span: 2,
    rowSpan: 2,
    shading: '#FFCC00',
    vAlign: 'top',
  });
  expect(merged.rows[0]?.cells[0]?.paragraphs.map((paragraph) => paragraph.id)).toEqual([
    'text-a',
    'text-b',
    'text-c',
    'text-d',
  ]);
  expect(merged.rows[1]?.cells).toEqual([]);
  book.apply({
    type: 'splitTableCell',
    cell: 'a',
    ids: ['b', 'c', 'd'].map((id) => ({ cell: id, paragraph: 'empty-' + id })),
  });
  expect(tableOf(book).rows.map((r) => r.cells.map((c) => c.id))).toEqual([
    ['a', 'b'],
    ['c', 'd'],
  ]);
  const before = book.toJson();
  expect(() => book.apply({ type: 'removeTableRows', ...args, rows: ['r1', 'r2'] })).toThrow();
  expect(() => book.apply({ type: 'removeTableColumns', ...args, at: 0, count: 2 })).toThrow();
  expect(book.toJson()).toBe(before);
});
test('[DOCS-TOC-001] contents follow current headings in body and table reading order', () => {
  using book = memo();
  book.apply({ type: 'insertTable', after: 'p1', table: grid });
  book.apply({ type: 'setParagraph', paragraph: 'text-b', style: 'Heading 2' });
  book.apply({ type: 'setParagraph', paragraph: 'p1', style: 'Heading 1' });
  book.apply({
    type: 'insertParagraphs',
    after: null,
    paragraphs: [{ kind: 'toc', id: 'toc' }],
  });
  const entries = () => book.view().blocks.find((b) => b.kind === 'toc');
  expect(entries()).toMatchObject({
    levels: 3,
    entries: [
      { paragraph: 'p1', level: 1, text: '' },
      { paragraph: 'text-b', level: 2, text: 'text-b' },
    ],
  });
  book.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: 'Title' });
  book.apply({ type: 'setToc', toc: 'toc', levels: 1 });
  expect(entries()).toMatchObject({ entries: [{ paragraph: 'p1', level: 1, text: 'Title' }] });
  expect(book.toJson()).not.toContain('"entries"');
});
test('[DOCS-OBJECT-002] note labels follow reference order and deleting their text removes notes', () => {
  using book = memo();
  for (const [id, kind] of [
    ['a', 'foot'],
    ['b', 'end'],
    ['c', 'foot'],
  ] as const) {
    book.apply({
      type: 'insertNote',
      paragraph: 'p1',
      at: 0,
      note: { id, kind, paragraphs: [p('note-' + id)] },
    });
  }
  const labels = () => Object.fromEntries((book.view().notes ?? []).map((n) => [n.id, n.label]));
  expect(labels()).toEqual({ c: '1', a: '2', b: 'i' });
  book.apply({ type: 'deleteText', paragraph: 'p1', from: 0, to: 1 });
  expect(labels()).toEqual({ a: '1', b: 'i' });
  book.apply({ type: 'setDoc', blocks: [{ kind: 'paragraph', ...p('new') }] });
  expect(book.view().notes).toEqual([]);
});

test('[DOCS-BLOCK-004] removing a table restores every span, paragraph, reference and note on undo', () => {
  using book = memo();
  book.apply({ type: 'insertTable', table: grid });
  book.apply({
    type: 'insertNote',
    paragraph: 'text-b',
    at: 0,
    note: { id: 'fn', kind: 'foot', paragraphs: [p('note-text')] },
  });
  book.apply({ type: 'mergeTableCells', table: 'grid', from: 'a', to: 'd' });
  const before = book.toJson();
  const gone = book.apply([{ type: 'removeParagraphs', paragraphs: ['grid'] }]);
  expect(book.view().notes).toEqual([]);
  const redo = book.apply(gone);
  expect(book.toJson()).toBe(before);
  book.apply(redo);
  expect(book.view().notes).toEqual([]);
});

test('[DOCS-BLOCK-006] all document parts round trip at v21 and derived content is recomputed', () => {
  using book = memo();
  book.apply({ type: 'insertTable', table: grid });
  book.apply({
    type: 'setDocPage',
    border: { style: 'dashed', width: 1, color: '#CCCCCC', offset: 12 },
  });
  book.apply({
    type: 'setDocPart',
    part: 'header',
    paragraphs: [
      { id: 'h', style: 'Header', runs: [{ text: '\uFFFC', object: { kind: 'pages' } }] },
    ],
  });
  book.apply({
    type: 'insertNote',
    at: 0,
    paragraph: 'text-c',
    note: { id: 'note', kind: 'end', paragraphs: [p('end')] },
  });
  book.apply({
    type: 'setParagraph',
    paragraph: 'p1',
    style: 'Heading 1',
    settings: { pageBreakBefore: true },
  });
  book.apply({
    type: 'insertParagraphs',
    paragraphs: [{ kind: 'toc', id: 'contents' }],
  });
  const json = book.toJson();
  expect(JSON.parse(json)).toMatchObject({ version: 1 });
  expect(json).not.toContain('"entries"');
  expect(json).not.toContain('"label"');
  using copy = LocalDocument.fromJson(json);
  expect(copy.view()).toEqual(book.view());
  expect(copy.toJson()).toBe(json);
});

test('[DOCS-BLOCK-004] deleting an anchor and a paragraph of its note restores the note exactly once', () => {
  using book = memo();
  book.apply({ type: 'insertParagraphs', paragraphs: [p('other')] });
  book.apply({
    type: 'insertNote',
    paragraph: 'p1',
    at: 0,
    note: { id: 'fn', kind: 'foot', paragraphs: [p('first'), p('second')] },
  });
  const before = book.toJson();
  const edit = book.apply([{ type: 'removeParagraphs', paragraphs: ['p1', 'second'] }]);
  expect(book.view().notes).toEqual([]);
  book.apply(edit);
  expect(book.toJson()).toBe(before);
});

test('[DOCS-OBJECT-001] pictures, fields and note references round trip as marked single characters', () => {
  using book = memo();
  const insert = { type: 'insertText', paragraph: 'p1', text: '\uFFFC' } as const;
  const picture = {
    kind: 'picture',
    format: 'gif',
    asset: addAsset(
      Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) =>
        c.charCodeAt(0),
      ),
      'gif',
    ),
    width: 12,
    height: 8,
    alt: 'Pixel',
  } as const;
  const objects = [
    picture,
    { kind: 'page' },
    { kind: 'pages' },
    { kind: 'note', note: 'foot' },
  ] as const;
  for (const [at, object] of objects.entries()) book.apply({ ...insert, at, marks: { object } });
  book.apply({
    type: 'formatText',
    paragraph: 'p1',
    from: 0,
    to: 4,
    marks: { bold: true, link: '#p1' },
  });
  const expected = objects.map((object) => ({ text: '\uFFFC', object, bold: true, link: '#p1' }));
  using copy = LocalDocument.fromJson(book.toJson());
  expect(copy.view().blocks[0]).toMatchObject({ runs: expected });
  const before = book.toJson();
  expect(() =>
    book.apply({ ...insert, at: 0, marks: { object: { ...picture, asset: '0'.repeat(64) } } }),
  ).toThrow();

  expect(book.toJson()).toBe(before);
});

test('[DOCS-BLOCK-004] undoing a note also restores an older standalone reference', () => {
  using book = memo();
  book.apply({
    type: 'insertText',
    paragraph: 'p1',
    at: 0,
    text: '\uFFFC',
    marks: { object: { kind: 'note', note: 'n' } },
  });
  const before = book.toJson();
  const undo = book.apply([
    {
      type: 'insertNote',
      paragraph: 'p1',
      at: 1,
      note: { id: 'n', kind: 'foot', paragraphs: [p('n-text')] },
    },
  ]);
  book.apply(undo);
  expect(book.toJson()).toBe(before);
});

test('[DOCS-PAGE-103] column setup and paragraph breaks survive saving and reject invalid gaps', () => {
  using book = LocalDocument.create();

  const columns = { count: 2, spacing: 36, widths: [144, 288], line: true };
  book.apply({ type: 'setDocPage', columns });
  book.apply({
    type: 'setParagraph',
    paragraph: 'p1',
    settings: { columnBreakBefore: true },
  });
  const saved = book.toJson();
  expect(JSON.parse(saved).version).toBe(1);
  using opened = LocalDocument.fromJson(saved);
  expect(opened.view()).toMatchObject({
    page: { columns },
    blocks: [{ columnBreakBefore: true }],
  });
  expect(() => book.apply({ type: 'setDocPage', columns: { count: 3, spacing: 234 } })).toThrow(
    expect.objectContaining({ code: 'invalid_doc' }),
  );
  expect(book.toJson()).toBe(saved);
});

// The acceptance tests of spec/docs/engine.md that the engine answers: a document's model, its
// operations, their undo, and the file.

import { assert, describe, expect, test } from 'vitest';

import {
  CoreError,
  type Op,
  type Paragraph,
  Document as LocalDocument,
} from '../../packages/core/src/index.ts';

function book(paragraphs?: Paragraph[]): LocalDocument {
  const model = LocalDocument.create();

  if (paragraphs !== undefined) model.apply({ type: 'setDoc', paragraphs });
  return model;
}

function refused(model: LocalDocument, op: Op): string {
  const before = model.toJson();
  try {
    model.apply(op);
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    expect(model.toJson()).toBe(before);
    return (error as CoreError).code;
  }
  throw new Error(`${JSON.stringify(op)} was not refused`);
}

function paragraphsOf(model: LocalDocument) {
  return model.view().blocks.map((block) => {
    assert(block.kind === 'paragraph', `expected paragraph at ${block.id}`);
    return block;
  });
}

const texts = (model: LocalDocument) =>
  paragraphsOf(model).map((p) => (p.runs ?? []).map((r) => r.text).join(''));

describe('[DOCS-MODEL-001] adding a document', () => {
  test('one empty Normal paragraph p1 on a Letter page', () => {
    using model = book();
    expect(model.view()).toEqual({
      page: {
        headerDistance: 36,
        footerDistance: 36,
        width: 612,
        height: 792,
        margins: { top: 72, right: 72, bottom: 72, left: 72 },
      },
      blocks: [{ kind: 'paragraph', id: 'p1', style: 'Normal', runs: [] }],
      header: [],
      footer: [],
      notes: [],
    });
  });
});

describe('[DOCS-MODEL-002] reading it', () => {
  test('runs are normalized: none empty, none the same as the one beside it', () => {
    using model = book([
      {
        id: 'p1',
        style: 'Normal',
        runs: [{ text: 'a' }, { text: '' }, { text: 'b' }, { text: 'c', bold: true }],
      },
    ]);
    expect(paragraphsOf(model)[0]?.runs).toEqual([{ text: 'ab' }, { text: 'c', bold: true }]);
  });

  test('labels are worked out from the paragraphs before, never kept', () => {
    using model = book([
      { id: 'a', style: 'Normal', runs: [], list: { kind: 'number', level: 0 } },
      { id: 'b', style: 'Normal', runs: [], list: { kind: 'number', level: 0 } },
      { id: 'c', style: 'Normal', runs: [], list: { kind: 'number', level: 1 } },
      { id: 'd', style: 'Normal', runs: [], list: { kind: 'number', level: 1 } },
      { id: 'e', style: 'Normal', runs: [], list: { kind: 'number', level: 2 } },
      { id: 'f', style: 'Normal', runs: [], list: { kind: 'number', level: 0, format: '(1)' } },
      { id: 'g', style: 'Normal', runs: [], list: { kind: 'number', level: 1 } },
      { id: 'h', style: 'Normal', runs: [], list: { kind: 'bullet', level: 1 } },
      { id: 'i', style: 'Normal', runs: [] },
      { id: 'j', style: 'Normal', runs: [], list: { kind: 'number', level: 0 }, label: '9.' },
    ]);
    expect(paragraphsOf(model).map((p) => p.label)).toEqual([
      '1.',
      '2.',
      'a.',
      'b.',
      'i.',
      '(3)',
      'a.',
      '○',
      undefined,
      '1.',
    ]);
    expect(model.toJson()).not.toContain('"label"');
  });

  test('offsets are UTF-16 code units, and tabs occupy one position', () => {
    using model = book([{ id: 'p1', style: 'Normal', runs: [{ text: 'a😀b' }] }]);
    model.apply({ type: 'insertText', paragraph: 'p1', at: 3, text: '!' });
    expect(texts(model)).toEqual(['a😀!b']);
    // Inside the emoji, and past the end.
    for (const at of [2, 6]) {
      expect(refused(model, { type: 'insertText', paragraph: 'p1', at, text: 'x' })).toBe(
        'invalid_offset',
      );
    }
    model.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: '\t' });
    expect(texts(model)).toEqual(['\ta😀!b']);
    for (const text of ['a\nb', 'a\rb']) {
      expect(refused(model, { type: 'insertText', paragraph: 'p1', at: 0, text })).toBe(
        'invalid_doc',
      );
    }
  });

  test('refused naming a tab that is not a document, or a paragraph that is not there', () => {
    using model = book();
    expect(refused(model, { type: 'insertText', paragraph: 'p9', at: 0, text: 'x' })).toBe(
      'unknown_paragraph',
    );
    expect(refused(model, { type: 'splitParagraph', paragraph: 'p1', at: 0, id: 'p1' })).toBe(
      'duplicate_id',
    );
  });
});

describe('[DOCS-MODEL-003] its styles', () => {
  test("Word's built-in styles", () => {
    using model = LocalDocument.create();
    const styles = model.docStyles();
    expect(styles.map((s) => s.name)).toEqual([
      'Normal',
      'No Spacing',
      'Heading 1',
      'Heading 2',
      'Heading 3',
      'Heading 4',
      'Heading 5',
      'Heading 6',
      'Title',
      'Subtitle',
      'Quote',
      'Header',
      'Footer',
      'Hyperlink',
      'Heading 7',
      'Heading 8',
      'Heading 9',
      'Intense Quote',
      'List Paragraph',
      'List Bullet',
      'List Number',
      'Caption',
      'Emphasis',
      'Subtle Emphasis',
      'Intense Emphasis',
      'Strong',
      'Book Title',
      'Footnote Text',
      'TOC Heading',
      'TOC 1',
      'TOC 2',
      'TOC 3',
      'TOC 4',
      'TOC 5',
      'TOC 6',
      'TOC 7',
      'TOC 8',
      'TOC 9',
      'Endnote Text',
      'Footnote Reference',
      'Endnote Reference',
    ]);
    expect(styles[0]).toEqual({
      name: 'Normal',
      font: 'Calibri',
      size: 11,
      color: '#000000',
      spaceBefore: 0,
      spaceAfter: 8,
      lineSpacing: 1.08,
    });
    expect(styles.find((s) => s.name === 'Heading 1')).toEqual({
      name: 'Heading 1',
      settings: { keepLines: true, keepNext: true },
      font: 'Calibri Light',
      size: 16,
      color: '#2F5496',
      spaceBefore: 12,
      spaceAfter: 0,
      lineSpacing: 1.08,
      next: 'Normal',
    });
    expect(styles.find((s) => s.name === 'Quote')).toEqual({
      name: 'Quote',
      font: 'Calibri',
      size: 11,
      color: '#404040',
      italic: true,
      align: 'center',
      spaceBefore: 10,
      spaceAfter: 8,
      lineSpacing: 1.08,
      indentLeft: 43.2,
      indentRight: 43.2,
    });
    expect(styles.find((s) => s.name === 'Title')?.letterSpacing).toBe(-0.5);
  });

  test('a style that is not one of them is refused', () => {
    using model = book();
    expect(refused(model, { type: 'setParagraph', paragraph: 'p1', style: 'Body' })).toBe(
      'unknown_style',
    );
  });
});

describe('[DOCS-MODEL-004] text', () => {
  test('typed text takes the marks before it, or after it at the start', () => {
    using model = book([
      { id: 'p1', style: 'Normal', runs: [{ text: 'ab', bold: true }, { text: 'cd' }] },
    ]);
    model.apply({ type: 'insertText', paragraph: 'p1', at: 2, text: 'X' });
    model.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: 'Y' });
    model.apply({
      type: 'insertText',
      paragraph: 'p1',
      at: 6,
      text: 'Z',
      marks: { italic: true },
    });
    expect(paragraphsOf(model)[0]?.runs).toEqual([
      { text: 'YabX', bold: true },
      { text: 'cd' },
      { text: 'Z', italic: true },
    ]);
  });

  test('formatText sets marks and null takes them out; deleteText takes text out', () => {
    using model = book([
      { id: 'p1', style: 'Normal', runs: [{ text: 'Hello world', color: '#FF0000' }] },
    ]);
    model.apply({
      type: 'formatText',
      paragraph: 'p1',
      from: 6,
      to: 11,
      marks: { bold: true, color: null },
    });
    expect(paragraphsOf(model)[0]?.runs).toEqual([
      { text: 'Hello ', color: '#FF0000' },
      { text: 'world', bold: true },
    ]);
    model.apply({ type: 'deleteText', paragraph: 'p1', from: 3, to: 8 });
    expect(paragraphsOf(model)[0]?.runs).toEqual([
      { text: 'Hel', color: '#FF0000' },
      { text: 'rld', bold: true },
    ]);
  });
});

describe('[DOCS-MODEL-005] paragraphs', () => {
  test('split at the end of a heading gives its next style; join puts the text back', () => {
    using model = book([
      { id: 'h', style: 'Heading 1', runs: [{ text: 'Plan' }] },
      { id: 'b', style: 'Normal', align: 'center', runs: [{ text: 'Body', italic: true }] },
    ]);
    model.apply({ type: 'splitParagraph', paragraph: 'h', at: 4, id: 'n' });
    model.apply({ type: 'splitParagraph', paragraph: 'h', at: 2, id: 'm' });
    expect(paragraphsOf(model).map((p) => [p.id, p.style])).toEqual([
      ['h', 'Heading 1'],
      ['m', 'Heading 1'],
      ['n', 'Normal'],
      ['b', 'Normal'],
    ]);
    model.apply({ type: 'joinParagraphs', paragraph: 'n' });
    expect(model.view().blocks.slice(2)).toEqual([
      { kind: 'paragraph', id: 'n', style: 'Normal', runs: [{ text: 'Body', italic: true }] },
    ]);
    expect(refused(model, { type: 'joinParagraphs', paragraph: 'n' })).toBe('invalid_doc');
  });

  test('setParagraph sets a style and settings, null taking one out', () => {
    using model = book();
    model.apply({
      type: 'setParagraph',
      paragraph: 'p1',
      style: 'Quote',
      settings: { align: 'justify', spaceAfter: 4, list: { kind: 'bullet', level: 0 } },
    });
    model.apply({
      type: 'setParagraph',
      paragraph: 'p1',
      settings: { spaceAfter: null },
    });
    expect(model.view().blocks).toEqual([
      {
        kind: 'paragraph',
        id: 'p1',
        style: 'Quote',
        runs: [],
        align: 'justify',
        list: { kind: 'bullet', level: 0 },
        label: '•',
      },
    ]);
  });

  test('insertParagraphs, removeParagraphs and setDoc; a document keeps one paragraph', () => {
    using model = book();
    model.apply({
      type: 'insertParagraphs',
      after: undefined,
      paragraphs: [{ id: 'a', style: 'Title', runs: [{ text: 'First' }] }],
    });
    model.apply({
      type: 'insertParagraphs',
      after: 'p1',
      paragraphs: [
        { id: 'b', style: 'Normal', runs: [{ text: 'Last' }] },
        { id: 'c', style: 'Normal', runs: [] },
      ],
    });
    expect(model.view().blocks.map((p) => p.id)).toEqual(['a', 'p1', 'b', 'c']);
    model.apply({ type: 'removeParagraphs', paragraphs: ['p1', 'c'] });
    expect(texts(model)).toEqual(['First', 'Last']);
    expect(refused(model, { type: 'removeParagraphs', paragraphs: ['a', 'b'] })).toBe(
      'invalid_doc',
    );
    model.apply({
      type: 'setDoc',
      paragraphs: [{ id: 'x', style: 'No Spacing', runs: [{ text: 'All new' }] }],
    });
    expect(texts(model)).toEqual(['All new']);
    expect(model.view().page.width).toBe(612);
    expect(refused(model, { type: 'setDoc', paragraphs: [] })).toBe('invalid_doc');
  });
});

describe('[DOCS-MODEL-006] undo', () => {
  const start: Paragraph[] = [
    { id: 'h', style: 'Heading 2', runs: [{ text: 'Notes' }] },
    {
      id: 'a',
      style: 'Normal',
      align: 'center',
      list: { kind: 'number', level: 0, format: 'a)' },
      runs: [{ text: 'One ' }, { text: 'two', bold: true, color: '#C00000' }, { text: ' 😀' }],
    },
    { id: 'b', style: 'Quote', runs: [{ text: 'Three', italic: false }] },
  ];
  const edits: Op[] = [
    { type: 'insertText', paragraph: 'a', at: 4, text: 'and ' },
    { type: 'deleteText', paragraph: 'a', from: 2, to: 8 },
    {
      type: 'formatText',
      paragraph: 'a',
      from: 0,
      to: 6,
      marks: { bold: null, size: 14, font: 'Georgia' },
    },
    { type: 'splitParagraph', paragraph: 'h', at: 5, id: 'n' },
    { type: 'splitParagraph', paragraph: 'a', at: 3, id: 'm' },
    { type: 'joinParagraphs', paragraph: 'h' },
    { type: 'joinParagraphs', paragraph: 'a' },
    {
      type: 'setParagraph',
      paragraph: 'a',
      style: 'Title',
      settings: { align: null, indentFirst: -18, list: null },
    },
    {
      type: 'insertParagraphs',
      after: 'a',
      paragraphs: [{ id: 'n', style: 'Normal', runs: [{ text: 'New' }] }],
    },
    { type: 'removeParagraphs', paragraphs: ['h', 'b'] },
    { type: 'setDoc', paragraphs: [{ id: 'z', style: 'Normal', runs: [] }] },
  ];

  for (const edit of edits) {
    test(`${edit.type} gives back what puts the document as it was`, () => {
      using model = book(start);
      const before = model.view();
      const applied = model.apply([edit]);
      expect(applied.length).toBeGreaterThan(0);
      expect(model.view()).not.toEqual(before);
      model.apply(applied);
      expect(model.view()).toEqual(before);
    });
  }

  test('a change of many edits is undone as one', () => {
    using model = book(start);
    const before = model.toJson();
    const applied = model.apply(edits.slice(0, 9));
    model.apply(applied);
    expect(model.toJson()).toBe(before);
  });
});

describe('[DOCS-MODEL-008] kept in the file', () => {
  test('a native document is written at version 1 and opened again the same', () => {
    using model = book([
      { id: 'h', style: 'Title', runs: [{ text: 'Report' }] },
      {
        id: 'a',
        style: 'Normal',
        align: 'justify',
        indentLeft: 36,
        indentRight: 12,
        indentFirst: -18,
        spaceBefore: 6,
        spaceAfter: 12,
        lineSpacing: 1.15,
        list: { kind: 'number', level: 2, format: 'I)' },
        runs: [
          { text: 'Sales ' },
          {
            text: 'rose',
            bold: true,
            italic: true,
            underline: true,
            strike: false,
            script: 'super',
            font: 'Georgia',
            size: 14.5,
            color: '#C00000',
            highlight: '#FFFF00',
          },
          { text: ' 12% 😀' },
        ],
      },
      { id: 'b', style: 'Normal', runs: [], list: { kind: 'bullet', level: 1, bullet: '★' } },
    ]);
    const json = model.toJson();
    const version = (JSON.parse(json) as { version: number }).version;
    using opened = LocalDocument.fromJson(json);
    expect(opened.view()).toEqual(model.view());
    expect(opened.toJson()).toBe(json);

    expect(version).toBe(1);
  });
});

test('[DOCS-MODEL-006] a refused operation leaves the entire batch unapplied', () => {
  using model = LocalDocument.create();
  const before = model.toJson();
  expect(() =>
    model.apply([
      { type: 'insertText', paragraph: 'p1', at: 0, text: 'Draft' },
      { type: 'insertText', paragraph: 'missing', at: 0, text: '!' },
    ]),
  ).toThrow(CoreError);
  expect(model.toJson()).toBe(before);
});

test('[DOCS-MODEL-008] the native reader checks the version and requires a document', () => {
  expect(() => LocalDocument.fromJson('{"version":2}')).toThrow(
    expect.objectContaining({ code: 'newer_file' }),
  );
  expect(() => LocalDocument.fromJson('{"version":1,"sheets":[]}')).toThrow(
    expect.objectContaining({ code: 'invalid_file' }),
  );
  using model = LocalDocument.create();
  expect(Object.keys(JSON.parse(model.toJson())).toSorted()).toEqual(['doc', 'version']);
});

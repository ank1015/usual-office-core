import { bodyParagraphs } from '@usual-office/core';
import { readFileSync } from 'node:fs';

import { Document as LocalDocument } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import { importDocx, leftOutNote, withoutDocx } from './docx.ts';

const NONE = {
  pictures: 0,
  tables: 0,
  textBoxes: 0,
  equations: 0,
  notes: 0,
  comments: 0,
  headersAndFooters: 0,
  links: 0,
  trackedChanges: 0,
  breaks: 0,
  styles: 0,
};

const word = () =>
  new Uint8Array(
    readFileSync(new URL('../../../../crates/core/tests/fixtures/word.docx', import.meta.url)),
  );

describe('names (DOCS-FILE-011)', () => {
  test('a model is named as its file without .docx, in any case', () => {
    expect(withoutDocx('Report.docx')).toBe('Report');
    expect(withoutDocx('Report.DOCX')).toBe('Report');
    expect(withoutDocx('notes.txt')).toBe('notes.txt');
    expect(withoutDocx('.docx')).toBe('Document');
  });
});

describe('what was left out (DOCS-FILE-011)', () => {
  test('nothing, no note', () => {
    expect(leftOutNote(NONE)).toBeUndefined();
  });

  test('what was left out, then what kept only its text', () => {
    expect(leftOutNote({ ...NONE, pictures: 2, comments: 1, tables: 1 })).toBe(
      'Left out: 2 pictures, 1 comment. Kept as text: 1 table.',
    );
    expect(leftOutNote({ ...NONE, links: 3 })).toBe('Kept as text: 3 links.');
    expect(leftOutNote({ ...NONE, notes: 1, headersAndFooters: 2 })).toBe(
      'Left out: 1 footnote or endnote, 2 headers and footers.',
    );
  });
});

describe('a .docx as a model (DOCS-FILE-011)', () => {
  test('one tab, the document, named after the file, with what was left out', () => {
    const opened = importDocx(word());
    expect(opened).toBeDefined();
    using model = LocalDocument.fromJson(opened?.content ?? '');
    expect(bodyParagraphs(model.view().blocks).length).toBeGreaterThan(0);
    expect(model.comments()).toMatchObject([{ messages: [{ author: 'Ann', text: 'Really?' }] }]);
    expect(opened?.note).toBe('Left out: 1 break. Kept as text: 1 text box, 1 paragraph style.');
  });

  test('a file that is not one is not', () => {
    expect(importDocx(new TextEncoder().encode('not a zip'))).toBeUndefined();
  });
});

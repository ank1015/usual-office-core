import { bodyParagraphs } from '@usual-office/core';
import { readFileSync } from 'node:fs';

import { Workbook } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import { docxWorkbook, leftOutNote, tabName, withoutDocx } from './docx.ts';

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
  test('a workbook is named as its file without .docx, in any case', () => {
    expect(withoutDocx('Report.docx')).toBe('Report');
    expect(withoutDocx('Report.DOCX')).toBe('Report');
    expect(withoutDocx('notes.txt')).toBe('notes.txt');
    expect(withoutDocx('.docx')).toBe('Document');
  });

  test("its tab, without what a tab's name cannot have, cut to 31 characters", () => {
    expect(tabName('Q3: plan [draft]/v2?.docx')).toBe('Q3  plan  draft  v2');
    expect(tabName("'quoted'.docx")).toBe('quoted');
    expect(tabName(`${'a'.repeat(40)}.docx`)).toBe('a'.repeat(31));
    expect(tabName('***.docx')).toBe('Document');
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

describe('a .docx as a workbook (DOCS-FILE-011)', () => {
  test('one tab, the document, named after the file, with what was left out', () => {
    const opened = docxWorkbook(word(), 'Word: report.docx');
    expect(opened).toBeDefined();
    using workbook = Workbook.fromJson(opened?.content ?? '');
    const sheets = workbook.sheets();
    expect(sheets.map((s) => [s.name, s.kind])).toEqual([['Word  report', 'doc']]);
    expect(bodyParagraphs(workbook.doc(sheets[0]?.id ?? '').blocks).length).toBeGreaterThan(0);
    expect(workbook.comments(sheets[0]?.id ?? '')).toMatchObject([
      { messages: [{ author: 'Ann', text: 'Really?' }] },
    ]);
    expect(opened?.note).toBe('Left out: 1 break. Kept as text: 1 text box, 1 paragraph style.');
  });

  test('a file that is not one is not', () => {
    expect(docxWorkbook(new TextEncoder().encode('not a zip'), 'x.docx')).toBeUndefined();
  });
});

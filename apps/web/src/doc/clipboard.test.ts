import { bodyParagraphs } from '@usual-office/core';
import { type Paragraph, Workbook } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import {
  copied,
  documentFragment,
  fragmentHtml,
  fragmentText,
  paste,
  textFragment,
} from './clipboard.ts';
import { caretAt, DocIndex, type DocSelection, stylesByName, textOf } from './model.ts';

const DOC = 'd';

function book(paragraphs: Paragraph[]) {
  const workbook = Workbook.create();
  workbook.apply({ type: 'addTab', id: DOC, name: 'Document1', kind: 'doc' });
  workbook.apply({ type: 'setDoc', sheet: DOC, paragraphs });
  return workbook;
}

const range = (a: string, from: number, b: string, to: number): DocSelection => ({
  anchor: { paragraph: a, at: from },
  focus: { paragraph: b, at: to },
});

const PARAGRAPHS: Paragraph[] = [
  { id: 'a', style: 'Heading 1', runs: [{ text: 'Plan' }] },
  {
    id: 'b',
    style: 'Normal',
    runs: [{ text: 'Do ' }, { text: 'this', bold: true, color: '#C00000' }],
  },
  { id: 'c', style: 'Normal', list: { kind: 'bullet', level: 0 }, runs: [{ text: 'one & <two>' }] },
];

describe('[DOCS-EDIT-004] copy and paste', () => {
  test('copied, the selection is its paragraphs cut at its ends, as text a line each', () => {
    const workbook = book(PARAGRAPHS);
    const fragment = copied(new DocIndex(workbook.doc(DOC)), range('a', 2, 'c', 3));
    expect(fragment.map((p) => (p.runs ?? []).map((r) => r.text).join(''))).toEqual([
      'an',
      'Do this',
      'one',
    ]);
    expect(fragmentText(fragment)).toBe('an\nDo this\none');
    expect(fragment[2]).toEqual({
      id: 'c',
      style: 'Normal',
      list: { kind: 'bullet', level: 0 },
      runs: [{ text: 'one' }],
    });
  });

  test('as HTML with its headings, marks and lists, carrying the paragraphs themselves', () => {
    const workbook = book(PARAGRAPHS);
    const styles = stylesByName(workbook.docStyles());
    // As copied: without the labels the document is read with.
    const paragraphs = bodyParagraphs(workbook.doc(DOC).blocks).map((paragraph) => {
      const { label: _, ...rest } = paragraph;
      return rest;
    });
    const html = fragmentHtml(paragraphs, styles);
    expect(html).toContain('<h1>');
    expect(html).toContain('<b><span style="font-size:11pt;color:#C00000">this</span></b>');
    expect(html).toContain(
      '<ul><li><span style="font-size:11pt">one &amp; &lt;two&gt;</span></li></ul>',
    );
    const back = documentFragment(html);
    expect(back).toEqual(PARAGRAPHS);
    expect(documentFragment('<p>elsewhere</p>')).toBeUndefined();
  });

  test('plain text is a paragraph a line', () => {
    expect(textFragment('one\r\ntwo\n\tthree').map((p) => p.runs?.[0]?.text)).toEqual([
      'one',
      'two',
      ' three',
    ]);
  });

  test("pasted from a document, its paragraphs between keep their styles, its text the caret's paragraph's", () => {
    const workbook = book([{ id: 'x', style: 'Normal', runs: [{ text: 'Start end' }] }]);
    const edit = paste(new DocIndex(workbook.doc(DOC)), DOC, caretAt({ paragraph: 'x', at: 6 }), {
      paragraphs: PARAGRAPHS,
      exact: true,
    });
    for (const op of edit?.ops ?? []) workbook.apply(op);
    const paragraphs = bodyParagraphs(workbook.doc(DOC).blocks);
    expect(paragraphs.map(textOf)).toEqual(['Start Plan', 'Do this', 'one & <two>end']);
    expect(paragraphs.map((p) => p.style)).toEqual(['Normal', 'Normal', 'Normal']);
    expect(paragraphs[1]?.runs?.[1]).toEqual({ text: 'this', bold: true, color: '#C00000' });
    expect(edit?.selection.focus).toEqual({ paragraph: paragraphs[2]?.id, at: 11 });
  });

  test("pasted at a paragraph's start, it takes the first one's style", () => {
    const workbook = book([{ id: 'x', style: 'Normal' }]);
    const edit = paste(new DocIndex(workbook.doc(DOC)), DOC, caretAt({ paragraph: 'x', at: 0 }), {
      paragraphs: PARAGRAPHS.slice(0, 2),
      exact: true,
    });
    for (const op of edit?.ops ?? []) workbook.apply(op);
    expect(bodyParagraphs(workbook.doc(DOC).blocks).map((p) => [p.style, textOf(p)])).toEqual([
      ['Heading 1', 'Plan'],
      ['Normal', 'Do this'],
    ]);
  });

  test('pasted at the end of a paragraph, the last one comes in whole: a list item a list one', () => {
    const workbook = book([{ id: 'x', style: 'Normal', runs: [{ text: 'Start' }] }]);
    const edit = paste(new DocIndex(workbook.doc(DOC)), DOC, caretAt({ paragraph: 'x', at: 5 }), {
      paragraphs: PARAGRAPHS,
      exact: true,
    });
    for (const op of edit?.ops ?? []) workbook.apply(op);
    expect(bodyParagraphs(workbook.doc(DOC).blocks).at(-1)?.list).toEqual({
      kind: 'bullet',
      level: 0,
    });
  });

  test('text pasted takes the marks at the caret', () => {
    const workbook = book([{ id: 'x', style: 'Normal', runs: [{ text: 'ab', italic: true }] }]);
    const edit = paste(new DocIndex(workbook.doc(DOC)), DOC, caretAt({ paragraph: 'x', at: 2 }), {
      paragraphs: textFragment('cd'),
      exact: false,
    });
    for (const op of edit?.ops ?? []) workbook.apply(op);
    expect(bodyParagraphs(workbook.doc(DOC).blocks)[0]?.runs).toEqual([
      { text: 'abcd', italic: true },
    ]);
  });
});

test('an external bold run ends at its closing tag', () => {
  const workbook = book([{ id: 'x', style: 'Normal' }]);
  const runs = [{ text: 'one', bold: true }, { text: ' two' }];
  const edit = paste(new DocIndex(workbook.doc(DOC)), DOC, caretAt({ paragraph: 'x', at: 0 }), {
    paragraphs: [{ id: 'p', style: 'Normal', runs }],
    exact: false,
  });
  for (const op of edit?.ops ?? []) workbook.apply(op);
  expect(bodyParagraphs(workbook.doc(DOC).blocks)[0]?.runs).toEqual(runs);
});

import { bodyParagraphs } from '@usual-office/core/docs';
import { type Paragraph, Document as LocalDocument } from '@usual-office/core/docs';
import { describe, expect, test } from 'vitest';

import {
  copied,
  copyBoxStories,
  documentFragment,
  fragmentHtml,
  fragmentText,
  paste,
  textFragment,
} from './clipboard.ts';
import { caretAt, DocIndex, type DocSelection, stylesByName, textOf } from './model.ts';

const DOC = 'd';

function book(paragraphs: Paragraph[]) {
  const model = LocalDocument.create();

  model.apply({ type: 'setDoc', paragraphs });
  return model;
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
    const model = book(PARAGRAPHS);
    const fragment = copied(new DocIndex(model.view()), range('a', 2, 'c', 3));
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
    const model = book(PARAGRAPHS);
    const styles = stylesByName(model.docStyles());
    // As copied: without the labels the document is read with.
    const paragraphs = bodyParagraphs(model.view().blocks).map((paragraph) => {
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
      '\tthree',
    ]);
  });

  test("pasted from a document, its paragraphs between keep their styles, its text the caret's paragraph's", () => {
    const model = book([{ id: 'x', style: 'Normal', runs: [{ text: 'Start end' }] }]);
    const edit = paste(new DocIndex(model.view()), DOC, caretAt({ paragraph: 'x', at: 6 }), {
      paragraphs: PARAGRAPHS,
      exact: true,
    });
    for (const op of edit?.ops ?? []) model.apply(op);
    const paragraphs = bodyParagraphs(model.view().blocks);
    expect(paragraphs.map(textOf)).toEqual(['Start Plan', 'Do this', 'one & <two>end']);
    expect(paragraphs.map((p) => p.style)).toEqual(['Normal', 'Normal', 'Normal']);
    expect(paragraphs[1]?.runs?.[1]).toEqual({ text: 'this', bold: true, color: '#C00000' });
    expect(edit?.selection.focus).toEqual({ paragraph: paragraphs[2]?.id, at: 11 });
  });

  test("pasted at a paragraph's start, it takes the first one's style", () => {
    const model = book([{ id: 'x', style: 'Normal' }]);
    const edit = paste(new DocIndex(model.view()), DOC, caretAt({ paragraph: 'x', at: 0 }), {
      paragraphs: PARAGRAPHS.slice(0, 2),
      exact: true,
    });
    for (const op of edit?.ops ?? []) model.apply(op);
    expect(bodyParagraphs(model.view().blocks).map((p) => [p.style, textOf(p)])).toEqual([
      ['Heading 1', 'Plan'],
      ['Normal', 'Do this'],
    ]);
  });

  test('pasted at the end of a paragraph, the last one comes in whole: a list item a list one', () => {
    const model = book([{ id: 'x', style: 'Normal', runs: [{ text: 'Start' }] }]);
    const edit = paste(new DocIndex(model.view()), DOC, caretAt({ paragraph: 'x', at: 5 }), {
      paragraphs: PARAGRAPHS,
      exact: true,
    });
    for (const op of edit?.ops ?? []) model.apply(op);
    expect(bodyParagraphs(model.view().blocks).at(-1)?.list).toEqual({
      kind: 'bullet',
      level: 0,
    });
  });

  test('text pasted takes the marks at the caret', () => {
    const model = book([{ id: 'x', style: 'Normal', runs: [{ text: 'ab', italic: true }] }]);
    const edit = paste(new DocIndex(model.view()), DOC, caretAt({ paragraph: 'x', at: 2 }), {
      paragraphs: textFragment('cd'),
      exact: false,
    });
    for (const op of edit?.ops ?? []) model.apply(op);
    expect(bodyParagraphs(model.view().blocks)[0]?.runs).toEqual([{ text: 'abcd', italic: true }]);
  });
});

test('an external bold run ends at its closing tag', () => {
  const model = book([{ id: 'x', style: 'Normal' }]);
  const runs = [{ text: 'one', bold: true }, { text: ' two' }];
  const edit = paste(new DocIndex(model.view()), DOC, caretAt({ paragraph: 'x', at: 0 }), {
    paragraphs: [{ id: 'p', style: 'Normal', runs }],
    exact: false,
  });
  for (const op of edit?.ops ?? []) model.apply(op);
  expect(bodyParagraphs(model.view().blocks)[0]?.runs).toEqual(runs);
});

test('[DOCS-REF-007] copying a text box gives its heading and internal link a new destination', () => {
  const source: Paragraph = {
    id: 'host',
    style: 'Normal',
    runs: [
      {
        text: '￼',
        object: {
          kind: 'shape',
          width: 120,
          height: 80,
          preset: 'rect',
          story: {
            id: 'box',
            paragraphs: [
              { id: 'title', style: 'Heading 1', runs: [{ text: 'Inset' }] },
              { id: 'jump', style: 'Normal', runs: [{ text: 'See inset', link: '#title' }] },
            ],
          },
        },
      },
    ],
  };
  const duplicate = copyBoxStories(source);
  using doc = book([source, { ...duplicate, id: 'other' }]);
  const shape = duplicate.runs?.[0]?.object;
  if (shape?.kind !== 'shape' || !shape.story) throw new Error('Expected a copied text box');
  const id = shape.story.paragraphs[0]?.id;
  expect(id).toBeDefined();
  expect(id).not.toBe('title');
  expect(shape.story.paragraphs[1]?.runs?.[0]?.link).toBe('#' + id);
  expect(doc.resolveAnchor(id ?? '')?.text).toBe('Inset');
});

import { bodyParagraphs } from '@usual-office/core';
import { engineVersion, type Op, type Paragraph, Workbook } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import { findAll, matchAt, replaceOps, resultsText, selectionOf, stepMatch } from './find.ts';
import { DocIndex, textOf } from './model.ts';

const DOC = 'd';
const PLAIN = { matchCase: false, wholeWord: false };
const at = (paragraph: string, offset: number) => ({ paragraph, at: offset });

/** A document of these paragraphs, its IDs `a`, `b`… */
function book(paragraphs: (string | Partial<Paragraph>)[]) {
  const workbook = Workbook.create();
  workbook.apply({ type: 'addTab', id: DOC, name: 'Document1', kind: 'doc' });
  workbook.apply({
    type: 'setDoc',
    sheet: DOC,
    paragraphs: paragraphs.map((p, i) => {
      const id = String.fromCharCode(97 + i);
      return typeof p === 'string'
        ? { id, style: 'Normal', ...(p === '' ? {} : { runs: [{ text: p }] }) }
        : { id, style: 'Normal', ...p };
    }),
  });
  const index = () => new DocIndex(workbook.doc(DOC));
  /** Applies `ops` as one change, giving the operations that undo it. */
  const apply = (ops: Op[]): Op[] =>
    workbook.applyEnvelope({
      id: 'c1',
      device: 'device',
      count: 1,
      time: { unixMs: 1_800_000_000_000, utcOffsetMinutes: 0 },
      author: { id: 'ann', name: 'Ann' },
      engine: engineVersion(),
      ops,
    }).reverse;
  const texts = () => bodyParagraphs(workbook.doc(DOC).blocks).map(textOf);
  return { workbook, index, apply, texts };
}

describe('[DOCS-FIND-002] finding', () => {
  test('in any case, in each paragraph in order; Match case only as typed', () => {
    const doc = book(['The cat sat.', 'CAT and cat', 'none']);
    expect(findAll(doc.index(), 'cat', PLAIN)).toEqual([
      { paragraph: 'a', from: 4, to: 7 },
      { paragraph: 'b', from: 0, to: 3 },
      { paragraph: 'b', from: 8, to: 11 },
    ]);
    expect(findAll(doc.index(), 'cat', { matchCase: true, wholeWord: false })).toHaveLength(2);
    expect(findAll(doc.index(), '', PLAIN)).toEqual([]);
  });

  test('Whole words only: not with a letter, digit or _ beside it', () => {
    const doc = book(['cat cats concat cat_ cat, 2cat']);
    expect(findAll(doc.index(), 'cat', { matchCase: false, wholeWord: true })).toEqual([
      { paragraph: 'a', from: 0, to: 3 },
      { paragraph: 'a', from: 21, to: 24 },
    ]);
  });

  test('what is typed is text, not a pattern', () => {
    const doc = book(['a.b axb (1+1)']);
    expect(findAll(doc.index(), 'a.b', PLAIN)).toHaveLength(1);
    expect(findAll(doc.index(), '(1+1)', PLAIN)).toEqual([{ paragraph: 'a', from: 8, to: 13 }]);
  });

  test('next and previous from a place, round the document', () => {
    const doc = book(['one x two x', 'x three']);
    const index = doc.index();
    const matches = findAll(index, 'x', PLAIN);
    expect(stepMatch(index, matches, at('a', 0), 1)).toBe(0);
    expect(stepMatch(index, matches, at('a', 4), 1)).toBe(1);
    expect(stepMatch(index, matches, at('b', 0), 1)).toBe(0);
    expect(stepMatch(index, matches, at('b', 0), 1, true)).toBe(2);
    expect(stepMatch(index, matches, at('a', 5), -1)).toBe(0);
    expect(stepMatch(index, matches, at('a', 0), -1)).toBe(2);
    const second = matches[1];
    expect(second && matchAt(index, matches, selectionOf(second))).toBe(1);
    expect(resultsText(1, 3)).toBe('2 of 3 results');
    expect(resultsText(0, 1)).toBe('1 of 1 result');
    expect(resultsText(-1, 0)).toBe('No results');
  });
});

describe('[DOCS-FIND-003] replacing', () => {
  test('each match, in the marks of what it replaces, in one change undone whole', () => {
    const doc = book([
      { runs: [{ text: 'a ' }, { text: 'cat', bold: true }, { text: ' and a cat' }] },
      'cat',
    ]);
    const before = doc.workbook.doc(DOC);
    const index = doc.index();
    const reverse = doc.apply(replaceOps(DOC, index, findAll(index, 'cat', PLAIN), 'dog\tcow'));
    expect(doc.texts()).toEqual(['a dog cow and a dog cow', 'dog cow']);
    expect(bodyParagraphs(doc.workbook.doc(DOC).blocks)[0]?.runs).toEqual([
      { text: 'a ' },
      { text: 'dog cow', bold: true },
      { text: ' and a dog cow' },
    ]);
    doc.apply(reverse);
    expect(doc.workbook.doc(DOC)).toEqual(before);
  });

  test('with nothing, the matches are taken out', () => {
    const doc = book(['a cat here']);
    const index = doc.index();
    doc.apply(replaceOps(DOC, index, findAll(index, 'cat ', PLAIN), ''));
    expect(doc.texts()).toEqual(['a here']);
  });
});

test('whole words check astral letters on either side and keep UTF-16 offsets', () => {
  const doc = book(['𐐀cat cat𐐀 😀cat', '𐐀']);
  expect(findAll(doc.index(), 'cat', { matchCase: false, wholeWord: true })).toEqual([
    { paragraph: 'a', from: 14, to: 17 },
  ]);
  expect(findAll(doc.index(), '𐐨', PLAIN)).toContainEqual({ paragraph: 'b', from: 0, to: 2 });
});

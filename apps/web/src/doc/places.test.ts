import { type Op, Workbook } from '@usual-office/core';
import { expect, test } from 'vitest';

import { DocIndex } from './model.ts';
import { movePlace } from './places.ts';

const sheet = 'd';
const p = (text: string) => ({ id: 'p', style: 'Normal', runs: [{ text }] });

test.each([
  ['abcd', 2, { type: 'splitParagraph', sheet, paragraph: 'p', at: 2, id: 'q' }],
  ['abc', 1, { type: 'setDoc', sheet, paragraphs: [p('😀abc')] }],
  ['a😀bc', 3, { type: 'setDoc', sheet, paragraphs: [p('a😼bc')] }],
] satisfies [string, number, Op][])(
  'the caret in %s at %i follows typing through %o',
  (text, at, past) => {
    const workbook = Workbook.create();
    workbook.apply({ type: 'addTab', id: sheet, name: 'Document1', kind: 'doc' });
    workbook.apply({ type: 'setDoc', sheet, paragraphs: [p(text)] });
    const place = { paragraph: 'p', at };
    const [typing] = workbook.transform(
      { type: 'insertText', sheet, ...place, text: '!' },
      past,
      false,
    );
    expect(typing).toMatchObject({
      type: 'insertText',
      ...movePlace(new DocIndex(workbook.doc(sheet)), sheet, place, [past]),
    });
  },
);

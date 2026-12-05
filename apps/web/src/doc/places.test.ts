import { type Op, Document as LocalDocument } from '@usual-office/core';
import { expect, test } from 'vitest';

import { DocIndex } from './model.ts';
import { movePlace } from './places.ts';

const p = (text: string) => ({ id: 'p', style: 'Normal', runs: [{ text }] });

test.each([
  ['abcd', 2, { type: 'splitParagraph', paragraph: 'p', at: 2, id: 'q' }, 'q', 0],
  ['abc', 1, { type: 'setDoc', paragraphs: [p('😀abc')] }, 'p', 3],
  ['a😀bc', 3, { type: 'setDoc', paragraphs: [p('a😼bc')] }, 'p', 1],
] satisfies [string, number, Op, string, number][])(
  'the caret in %s at %i follows typing through %o',
  (text, at, past, paragraph, offset) => {
    const model = LocalDocument.create();

    model.apply({ type: 'setDoc', paragraphs: [p(text)] });
    const place = { paragraph: 'p', at };
    expect(movePlace(new DocIndex(model.view()), place, [past])).toEqual({ paragraph, at: offset });
  },
);

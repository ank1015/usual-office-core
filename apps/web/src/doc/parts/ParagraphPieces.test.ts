import type { Doc, Paragraph } from '@usual-office/core';
import { expect, test } from 'vitest';

import { DocIndex, stylesByName } from '../model.ts';
import { ParagraphPieces } from './ParagraphPieces.tsx';

type Props = Parameters<typeof ParagraphPieces>[0];
const page = { width: 612, height: 792, margins: { top: 72, bottom: 72, left: 72, right: 72 } };
const layout = { pages: 1, pieces: new Map(), splitParagraphs: new Map() };
const styles = stylesByName([]);
const text = (id: string, words: string, more: Partial<Paragraph> = {}): Paragraph => ({
  id,
  style: 'Normal',
  runs: [{ text: words }],
  ...more,
});
const noted: Paragraph = {
  id: 'b',
  style: 'Normal',
  runs: [{ text: 'Noted' }, { text: '￼', object: { kind: 'note', note: 'n' } }],
};

// Each edit reads the whole document again: every paragraph is a new object.
function read(source: Doc, id = 'b'): Props {
  const body = new DocIndex(structuredClone(source));
  const paragraph = body.paragraph(id);
  if (!paragraph) throw new Error('Missing paragraph ' + id);
  return { paragraph, fields: { body, styles, layout, pages: 1 }, styles, layout };
}
function doc(blocks: Paragraph[], more: Partial<Doc> = {}): Doc {
  return { page, blocks: blocks.map((p) => ({ kind: 'paragraph', ...p })), ...more } as Doc;
}
// What React compares to decide whether to draw the paragraph again.
const { compare } = ParagraphPieces as unknown as { compare: (a: Props, b: Props) => boolean };
const redraws = (before: Doc, after: Doc) => !compare(read(before), read(after));

test('a paragraph is not drawn again for an edit elsewhere in the document', () => {
  const before = doc([
    text('a', 'Alpha'),
    text('b', 'Bravo'),
    text('c', 'Charlie'),
    text('d', 'D'),
  ]);
  const after = doc([
    text('a', 'Alpha'),
    text('b', 'Bravo'),
    text('c', 'Charlie'),
    text('d', 'Dx'),
  ]);
  expect(redraws(before, after)).toBe(false);
});

test('a paragraph is drawn again when a neighbour changes its spacing or borders', () => {
  const plain = doc([text('a', 'Alpha'), text('b', 'Bravo'), text('c', 'Charlie')]);
  expect(
    redraws(
      plain,
      doc([text('a', 'Alpha', { spaceAfter: 30 }), text('b', 'Bravo'), text('c', 'Charlie')]),
    ),
  ).toBe(true);
  expect(
    redraws(
      plain,
      doc([
        text('a', 'Alpha'),
        text('b', 'Bravo'),
        text('c', 'Charlie', { contextualSpacing: true }),
      ]),
    ),
  ).toBe(true);
  expect(redraws(plain, doc([text('a', 'Alpha'), text('b', 'Bravo')]))).toBe(true);
});

test('a paragraph is drawn again when the default tab stop or a note it refers to changes kind', () => {
  const notes = (kind: string) => [{ id: 'n', kind, paragraphs: [text('n1', 'Source')] }];
  const before = doc([text('a', 'Alpha'), noted], { notes: notes('foot') } as Partial<Doc>);
  const after = doc([text('a', 'Alpha'), noted], { notes: notes('end') } as Partial<Doc>);
  expect(redraws(before, after)).toBe(true);
  const tabs = doc([text('a', 'Alpha'), noted], {
    notes: notes('foot'),
    page: { ...page, defaultTabStop: 36 },
  } as Partial<Doc>);
  expect(redraws(before, tabs)).toBe(true);
});

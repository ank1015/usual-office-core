import { expect, test } from 'vitest';

import { setParagraphMeasure } from './edits.ts';
import { documentHeadings } from './headings.ts';
import { DocIndex } from './model.ts';
import { LETTER } from './pages.ts';
import { focusedLines } from './reader.ts';
import { indentLimits, markerPosition, snapIndent } from './ruler.ts';
import { countText, documentCount } from './words.ts';

const document = () =>
  new DocIndex({
    page: LETTER,
    blocks: [
      { kind: 'paragraph', id: 'a', style: 'Heading 1', runs: [{ text: 'one two' }] },
      { kind: 'paragraph', id: 'b', style: 'Normal', runs: [{ text: 'three' }] },
      { kind: 'paragraph', id: 'c', style: 'Heading 3' },
    ],
  });

test('headings are in document order and carry their outline levels', () => {
  expect(documentHeadings(document())).toEqual([
    { paragraph: 'a', level: 1, text: 'one two' },
    { paragraph: 'c', level: 3, text: 'Untitled heading' },
  ]);
});

test('ruler marks are measured from their margins and snap in nine-point steps', () => {
  const indents = { indentLeft: 36, indentFirst: -18, indentRight: 72 };
  expect(markerPosition('indentLeft', LETTER, indents)).toBe(108);
  expect(markerPosition('indentFirst', LETTER, indents)).toBe(90);
  expect(markerPosition('indentRight', LETTER, indents)).toBe(468);
  const limits = indentLimits('indentFirst', LETTER, indents);
  expect(snapIndent(-15, limits)).toBe(-18);
  expect(snapIndent(14, limits)).toBe(18);
  expect(snapIndent(-500, limits)).toBe(-108);
  expect(snapIndent(500, limits)).toBe(351);
  expect(snapIndent(-36, indentLimits('indentLeft', LETTER, indents))).toBe(0);
  expect(snapIndent(-36, indentLimits('indentRight', LETTER, indents))).toBe(0);
});

test('ruler creates one paragraph operation per changed paragraph in the selection', () => {
  const selection = { anchor: { paragraph: 'b', at: 2 }, focus: { paragraph: 'a', at: 1 } };
  expect(setParagraphMeasure(document(), new Map(), 'doc', selection, 'indentRight', 9)).toEqual({
    selection,
    ops: ['a', 'b'].map((paragraph) => ({
      type: 'setParagraph',
      sheet: 'doc',
      paragraph,
      settings: { indentRight: 9 },
    })),
  });
  expect(
    setParagraphMeasure(document(), new Map(), 'doc', selection, 'indentRight', 0),
  ).toBeUndefined();
});

test('line focus fills its window at the end and handles fewer lines than requested', () => {
  expect(focusedLines(-1, 50, 3)).toEqual({ start: 0, end: 3 });
  expect(focusedLines(49, 50, 5)).toEqual({ start: 45, end: 50 });
  expect(focusedLines(3, 2, 5)).toEqual({ start: 0, end: 2 });
  expect(focusedLines(0, 0, 1)).toEqual({ start: 0, end: 0 });
});

test('counts count Unicode code points, whitespace and nonempty paragraphs', () => {
  expect(countText([' hello 😺', '', '\tworld'])).toEqual({
    words: 3,
    characters: 14,
    spaces: 3,
    paragraphs: 2,
  });
});

test('a selection ending at a page break counts the text before its boundary', () => {
  const layout = new Map([
    [
      'a',
      [
        { from: 0, margin: 0, page: 0 },
        { from: 4, margin: 200, page: 1 },
      ],
    ],
  ]);
  const selection = { anchor: { paragraph: 'a', at: 4 }, focus: { paragraph: 'a', at: 0 } };
  expect(documentCount(document(), selection, 2, layout)).toEqual({
    pages: 1,
    words: 1,
    characters: 4,
    spaces: 1,
    paragraphs: 1,
  });
});

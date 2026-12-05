import { expect, test } from 'vitest';
import { DocIndex, caretAt } from '../model.ts';
import { allParagraphs } from '../parts/indexes.ts';
import { adjacent, commentRange, revisions } from './ranges.ts';

const place = (at: number, paragraph = 'p') => ({ paragraph, at });
const mark = { author: 'Robin', time: 42, id: 'tracked' };
const body = new DocIndex({
  page: { width: 612, height: 792, margins: { top: 72, bottom: 72, left: 72, right: 72 } },
  blocks: [
    {
      kind: 'paragraph',
      id: 'p',
      style: 'Normal',
      runs: [
        { text: '🖊 ' },
        { text: 'café', inserted: mark },
        { text: 'ine', italic: true, inserted: mark },
      ],
    },
  ],
  header: [{ id: 'head', style: 'Header', inserted: { ...mark, id: 'break' }, runs: [] }],
  footer: [],
  notes: [],
});
test('word anchors count UTF-16 units and preserve a backwards selection', () => {
  expect(commentRange(body, caretAt(place(5)))).toEqual({ from: place(3), to: place(10) });
  expect(commentRange(body, { anchor: place(5), focus: place(2) })).toEqual({
    from: place(2),
    to: place(5),
  });
});
test('review joins one insertion across formatting and visits a header break', () => {
  const index = allParagraphs(body);
  const changes = revisions(index);
  const [first, second] = changes;
  expect(first?.pieces).toEqual([
    { kind: 'Inserted', text: 'caféine', from: place(3), to: place(10) },
  ]);
  expect(second?.pieces).toEqual([
    { kind: 'Inserted', text: '¶', from: place(0, 'head'), to: place(0, 'head') },
  ]);
  expect(adjacent(index, changes, caretAt(place(5)), 1, first)).toBe(second);
  expect(adjacent(index, changes, caretAt(place(0, 'head')), 1, second)).toBe(first);
});

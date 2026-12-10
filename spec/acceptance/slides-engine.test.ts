import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { type Context, Deck } from '../../packages/core/src/slides.ts';

const context: Context = {
  author: { id: 'u1', kind: 'person', name: 'Ann' },
  at: 1_700_000_000_000,
};

test('slides WASM boundary: a PowerPoint file opens, takes a batch, undoes it, saves and reopens', () => {
  const bytes = readFileSync(new URL('../slides/corpus/powerpoint/05-text.pptx', import.meta.url));
  using deck = Deck.fromPptx(bytes);
  const start = deck.summary();
  const outline = deck.outline();
  const layout = start.slides[0]?.layout ?? '';
  expect(start.slideCount).toBeGreaterThan(0);

  const batch = [
    { type: 'addSlide', id: 'added', layout },
    {
      type: 'addShape',
      id: 'note',
      on: 'added',
      kind: 'shape',
      geometry: 'rect',
      x: 80,
      y: 80,
      width: 400,
      height: 120,
      text: 'Added from the boundary',
    },
  ] as const;
  const applied = deck.apply([...batch], context);
  expect(deck.summary().slideCount).toBe(start.slideCount + 1);
  expect(deck.plainText('note')).toBe('Added from the boundary');
  // The editor's reads: the new object's box, the layouts.
  const added = deck.slide('added').shapes.find((s) => s.id === 'note');
  expect(added).toMatchObject({ x: 80, y: 80, width: 400, height: 120, geometry: 'rect' });
  expect(deck.layouts().some((l) => l.id === layout)).toBe(true);

  // Undo: the batch's reverse gives the opened deck back, and it saves as it opened.
  deck.apply(applied.reverse, context);
  expect(deck.summary().slideCount).toBe(start.slideCount);
  expect(deck.outline()).toEqual(outline);
  using unchanged = Deck.fromPptx(deck.toPptx());
  expect(unchanged.outline()).toEqual(outline);

  // Redo, save, reopen: the new slide and its text are in the file.
  deck.apply([...batch], context);
  using reopened = Deck.fromPptx(deck.toPptx());
  expect(reopened.summary().slideCount).toBe(start.slideCount + 1);
  expect(reopened.outline().slice(0, outline.length)).toEqual(outline);
  // Ids are the file's again after it reopens: the new slide is the last.
  const last = reopened.summary().slides.at(-1)?.id;
  expect(reopened.describe(last, { fullText: true })).toContain('Added from the boundary');

  // The native file keeps the same deck.
  using native = Deck.fromJson(deck.toJson());
  expect(native.outline()).toEqual(deck.outline());
});

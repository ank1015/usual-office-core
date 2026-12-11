import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { applyChange, Book, type Change, type ChangeHolder } from '../../packages/core/src/book.ts';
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
  using native = Deck.fromJson(deck.toJsonWithAssets());
  expect(native.outline()).toEqual(deck.outline());
});

test('SLIDES-TAB-001: a change that adds a slides tab and a slide to it applies as one, and its reverse removes both', () => {
  using book = Book.from({
    id: 'w1',
    name: 'Talk',
    timezone: 'UTC',
    tabs: [{ id: 'd1', kind: 'document', name: 'Notes' }],
  });
  using deck = Deck.create();
  const layout = deck.summary().slides[0]?.layout ?? '';
  const tabs = () => book.value.tabs.map((t) => t.id);
  // The tab's deck is there once the book has the tab, as a workbook copy opens it.
  const holder: ChangeHolder = {
    book,
    document: () => undefined,
    sheets: () => undefined,
    canvas: () => undefined,
    slides: (tab) =>
      tab === 't1' && tabs().includes(tab)
        ? { apply: (ops) => deck.apply(ops, context) }
        : undefined,
  };
  const change: Change = {
    id: 'c1',
    author: { id: 'u1', kind: 'person', name: 'Ann' },
    time: { unixMs: context.at, utcOffsetMinutes: 0 },
    parts: [
      {
        kind: 'book',
        ops: [{ type: 'addTab', tab: { id: 't1', kind: 'slides', name: 'Slides 1' }, at: 0 }],
      },
      { kind: 'slides', tab: 't1', ops: [{ type: 'addSlide', id: 'added', layout }] },
    ],
  };
  const reverse = applyChange(change, holder);
  expect(tabs()).toEqual(['t1', 'd1']);
  expect(deck.summary().slideCount).toBe(2);
  applyChange(reverse, holder);
  expect(tabs()).toEqual(['d1']);
  expect(deck.summary().slideCount).toBe(1);
});

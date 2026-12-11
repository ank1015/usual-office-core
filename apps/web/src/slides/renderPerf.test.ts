import type { DisplayList, Op } from '@usual-office/core/slides';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { cachedPathGeometry, paintSlide, type Matrix } from './paint.ts';
import { SlidesView } from './view.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Slides paint.ts Path2D & bounds caching', () => {
  test('caches parsed Path2D and bounds by object identity and SVG path string', () => {
    let constructions = 0;
    class FakePath2D {
      readonly d: string;
      constructor(d = '') {
        this.d = d;
        constructions++;
      }
    }
    vi.stubGlobal('Path2D', FakePath2D);

    const item = { d: 'M 10 20 L 110 20 L 110 70 L 10 70 Z' };
    const first = cachedPathGeometry(item);
    expect(constructions).toBe(1);
    expect(first.box).toEqual({ x: 10, y: 20, w: 100, h: 50 });

    // Same PathItem object hits WeakMap directly.
    const second = cachedPathGeometry(item);
    expect(second).toBe(first);
    expect(constructions).toBe(1);

    // Distinct object with identical SVG path string hits string LRU cache.
    const third = cachedPathGeometry({ d: item.d });
    expect(third).toBe(first);
    expect(constructions).toBe(1);

    // Different path string parses once and caches separately.
    const other = cachedPathGeometry({ d: 'M 0 0 L 50 40' });
    expect(constructions).toBe(2);
    expect(other.box).toEqual({ x: 0, y: 0, w: 50, h: 40 });
  });

  test('paintSlide layer filtering separates static items from changed gesture items', () => {
    class FakePath2D {
      readonly d: string;
      constructor(d = '') {
        this.d = d;
      }
    }
    vi.stubGlobal('Path2D', FakePath2D);

    const filled: string[] = [];
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      transform: vi.fn(),
      fill: vi.fn((p: FakePath2D) => filled.push(p.d)),
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D;

    const list: DisplayList = {
      slide: 's1',
      width: 960,
      height: 540,
      items: [
        {
          type: 'path',
          id: 'bg',
          transform: [1, 0, 0, 1, 0, 0],
          d: 'M 0 0 L 960 540',
          fill: { type: 'solid', color: '#ffffff' },
        },
        {
          type: 'path',
          id: 'dragged',
          transform: [1, 0, 0, 1, 0, 0],
          d: 'M 10 10 L 50 50',
          fill: { type: 'solid', color: '#ff0000' },
        },
      ],
    };
    const changed = new Map<string, Matrix>([['dragged', [1, 0, 0, 1, 25, 15]]]);

    paintSlide(ctx, list, { scale: 1, changed, layer: 'static' });
    expect(filled).toEqual(['M 0 0 L 960 540']);

    filled.length = 0;
    paintSlide(ctx, list, { scale: 1, changed, layer: 'changed' });
    expect(filled).toEqual(['M 10 10 L 50 50']);
  });
});

describe('Slides Notes & Stage editing isolation', () => {
  test('Notes editing selector ignores caret movement inside slide shapes', () => {
    const view = new SlidesView();
    view.set({ slide: 's1', slides: ['s1'], objects: ['s1-1'], focus: 'slide' });

    const notesId = 's1:notes';
    const selectNotesEditing = () =>
      view.state.editing?.id === notesId ? view.state.editing : undefined;
    const selectStageEditingId = () => view.state.editing?.id;

    // Start editing a slide shape.
    view.set({ editing: { id: 's1-1', anchor: 0, focus: 0 } });
    expect(selectNotesEditing()).toBeUndefined();
    expect(selectStageEditingId()).toBe('s1-1');

    // Arrow-key caret moves inside s1-1 leave both Notes editing (undefined) and Stage editingId ('s1-1') identical.
    view.set({ editing: { id: 's1-1', anchor: 3, focus: 3 } });
    expect(selectNotesEditing()).toBeUndefined();
    expect(selectStageEditingId()).toBe('s1-1');

    // Focusing notes updates Notes editing while Stage editingId changes to the notes id.
    view.set({ focus: 'notes', objects: [], editing: { id: notesId, anchor: 0, focus: 2 } });
    expect(selectNotesEditing()).toEqual({ id: notesId, anchor: 0, focus: 2 });
  });
});

describe('SlidesBook granular revision isolation', () => {
  test('shape typing does not bump themeVersion, commentsVersion, or notesVersion', async () => {
    const { Deck } = await import('@usual-office/core/slides');
    const { SlidesBook } = await import('./slidesBook.ts');

    const deck = Deck.create();
    const firstSlide = deck.summary().slides[0]?.id ?? 's1';
    const shapeId = deck.slide(firstSlide).shapes[0]?.id ?? `${firstSlide}-1`;

    // Minimal OpenWorkbook stub sufficient to exercise SlidesBook.open() & apply().
    const listeners = new Set<Record<string, (...args: never[]) => void>>();
    const workbookStub = {
      failed: false,
      copy: { saved: true, revision: 1 },
      subscribe: (h: Record<string, (...args: never[]) => void>) => {
        listeners.add(h);
        return () => listeners.delete(h);
      },
      openSlides: async (
        _tab: string,
        adapt: (d: typeof deck) => { apply: (ops: Op[]) => Op[] },
      ) => {
        adapt(deck);
        return {
          engine: deck,
          versions: [],
          assets: [],
          applied: false,
          close: () => undefined,
        };
      },
      edit: (parts: { kind: string; ops: Op[] }[]) => ({
        parts: parts.map((p) => ({
          kind: p.kind,
          tab: 't1',
          ops: deck.apply(p.ops, { author: { id: 'a1', kind: 'person', name: 'A' }, at: 1000 })
            .reverse,
        })),
      }),
      flush: async () => undefined,
    };

    const book = await SlidesBook.open(
      workbookStub as unknown as Parameters<typeof SlidesBook.open>[0],
      't1',
    );
    expect(book).toBeDefined();
    if (!book) return;

    const theme0 = book.themeVersion;
    const comments0 = book.commentsVersion;
    const notes0 = book.notesVersion(firstSlide);
    const version0 = book.version;

    // 1. Typing into a slide shape bumps `version`, NOT theme/comments/notes revisions.
    book.apply([{ type: 'insertText', target: shapeId, at: 0, text: 'Hello' }]);
    expect(book.version).toBe(version0 + 1);
    expect(book.themeVersion).toBe(theme0);
    expect(book.commentsVersion).toBe(comments0);
    expect(book.notesVersion(firstSlide)).toBe(notes0);

    // 2. Typing into speaker notes bumps ONLY `notesVersion(firstSlide)`.
    book.apply([
      { type: 'insertText', target: `${firstSlide}:notes`, at: 0, text: 'Speaker note' },
    ]);
    expect(book.notesVersion(firstSlide)).toBe(notes0 + 1);
    expect(book.themeVersion).toBe(theme0);
    expect(book.commentsVersion).toBe(comments0);

    // 3. Adding a comment bumps `commentsVersion` and updates cached `openCommentCount`.
    expect(book.openCommentCount(firstSlide)).toBe(0);
    book.apply([
      {
        type: 'addComment',
        id: 'c1',
        slide: firstSlide,
        text: 'Nice slide',
      },
    ]);
    expect(book.commentsVersion).toBe(comments0 + 1);
    expect(book.openCommentCount(firstSlide)).toBe(1);
    expect(book.themeVersion).toBe(theme0);

    // 4. Setting background bumps `themeVersion`.
    book.apply([
      {
        type: 'setBackground',
        targets: [firstSlide],
        fill: { type: 'solid', color: { rgb: '#eeeeee' } },
      },
    ]);
    expect(book.themeVersion).toBe(theme0 + 1);

    await book.close();
  });
});

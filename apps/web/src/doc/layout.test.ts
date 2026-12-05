import { describe, expect, test } from 'vitest';

import { paginate, sameLayout } from './layout.ts';

// A page's text 100 pixels high, the next page's 120 pixels on.
const HEIGHT = 100;
const STRIDE = 120;

const lines = (count: number, height = 20) => Array.from({ length: count }, () => height);

describe('[DOCS-PAGE-002] text runs on to the next page', () => {
  test('what fits stays on one page', () => {
    const layout = paginate(
      [
        { id: 'a', before: 0, after: 10, lines: lines(2) },
        { id: 'b', before: 0, after: 0, lines: lines(2) },
      ],
      HEIGHT,
      STRIDE,
    );
    expect(layout.pages).toBe(1);
    expect(layout.pieces.get('b')).toEqual([{ line: 0, margin: 0, page: 0 }]);
  });

  test('a paragraph goes on from the line that does not fit, at the next page text top', () => {
    const layout = paginate([{ id: 'a', before: 0, after: 0, lines: lines(7) }], HEIGHT, STRIDE);
    // Five lines fill the first page (100 pixels); the sixth starts the second, at 120.
    expect(layout.pieces.get('a')).toEqual([
      { line: 0, margin: 0, page: 0 },
      { line: 5, margin: 20, page: 1 },
    ]);
    expect(layout.pages).toBe(2);
  });

  test('a paragraph whose first line does not fit goes to the next page whole', () => {
    const layout = paginate(
      [
        { id: 'a', before: 0, after: 15, lines: lines(4) },
        { id: 'b', before: 6, after: 0, lines: lines(2) },
      ],
      HEIGHT,
      STRIDE,
    );
    // `a` ends at 95: `b`'s first line, after its space before, would end at 121.
    expect(layout.pieces.get('b')).toEqual([{ line: 0, margin: 25, page: 1 }]);
  });

  test('a line taller than a page stays on its page, and pages are added as text grows', () => {
    const layout = paginate(
      [{ id: 'a', before: 0, after: 0, lines: [150, 20, ...lines(12)] }],
      HEIGHT,
      STRIDE,
    );
    expect(layout.pieces.get('a')?.map((p) => [p.line, p.page])).toEqual([
      [0, 0],
      [1, 1],
      [6, 2],
      [11, 3],
    ]);
    expect(layout.pages).toBe(4);
    expect(
      paginate([{ id: 'a', before: 0, after: 0, lines: lines(1) }], HEIGHT, STRIDE).pages,
    ).toBe(1);
  });

  test('layouts a rounding apart are the same', () => {
    const a = paginate([{ id: 'a', before: 0, after: 0, lines: lines(7) }], HEIGHT, STRIDE);
    const b = paginate([{ id: 'a', before: 0, after: 0, lines: lines(7, 20.01) }], HEIGHT, STRIDE);
    expect(sameLayout(a, b)).toBe(true);
    const c = paginate([{ id: 'a', before: 0, after: 0, lines: lines(8, 15) }], HEIGHT, STRIDE);
    expect(sameLayout(a, c)).toBe(false);
  });
});

test('[DOCS-LAYOUT-001] explicit breaks end a page even if its next paragraph would fit', () => {
  const layout = paginate(
    [
      { id: 'a', before: 0, after: 0, lines: lines(1), pageBreakBefore: true },
      { id: 'b', before: 0, after: 0, lines: lines(4), pageBreakBefore: true },
      { id: 'c', before: 0, after: 0, lines: lines(2), pageBreakBefore: true },
    ],
    HEIGHT,
    STRIDE,
  );
  expect(layout.pieces.get('a')).toEqual([{ line: 0, margin: 0, page: 0 }]);
  expect(layout.pieces.get('b')).toEqual([{ line: 0, margin: 100, page: 1 }]);
  // The last paragraph would overflow. The manual and automatic breaks count as one.
  expect(layout.pieces.get('c')).toEqual([{ line: 0, margin: 40, page: 2 }]);
  expect(layout.pages).toBe(3);
});
test('[DOCS-PAGE-101] a manual break starts a new page even when the paragraph fits', () => {
  const layout = paginate(
    [
      { id: 'a', before: 0, after: 5, lines: lines(1) },
      { id: 'b', before: 0, after: 0, lines: lines(1), pageBreakBefore: true },
      { id: 'c', before: 0, after: 0, lines: lines(1) },
    ],
    HEIGHT,
    STRIDE,
  );
  expect(layout.pages).toBe(2);
  expect(layout.pieces.get('b')).toEqual([{ line: 0, margin: 95, page: 1 }]);
  expect(layout.pieces.get('c')).toEqual([{ line: 0, margin: 0, page: 1 }]);
});

test('[DOCS-LAYOUT-004] a footnote in the second column reserves the foot of both columns', () => {
  const note = { id: 'n', paragraphs: [{ id: 'note', before: 0, after: 0, lines: [8] }] };
  const layout = paginate(
    [
      { id: 'body', before: 0, after: 0, lines: lines(6) },
      { id: 'reference', before: 0, after: 0, lines: [20], footnotes: new Map([[0, [note]]]) },
    ],
    HEIGHT,
    STRIDE,
    2,
  );
  // The note and rule take 20px, leaving room for four 20px lines in each column.
  expect(layout.pages).toBe(1);
  expect(layout.pieces.get('body')?.map((p) => [p.line, p.column])).toEqual([
    [0, 0],
    [4, 1],
  ]);
  expect(layout.pieces.get('reference')?.[0]).toMatchObject({ page: 0, column: 1, columnTop: 40 });
  expect(layout.pieces.get('note')?.[0]).toMatchObject({ page: 0, noteTop: 92 });
});

const para = (id: string, n: number) => ({ id, before: 0, after: 0, lines: lines(n) });

test('[DOCS-PARA-101] keeps a heading with the next paragraph and splits with two lines on each page', () => {
  const laid = paginate(
    [
      para('first', 3),
      { ...para('title', 1), keepNext: true },
      { ...para('body', 4), widowControl: true },
    ],
    HEIGHT,
    STRIDE,
  );
  expect(laid.pieces.get('title')?.[0]?.page).toBe(1);
  const together = paginate(
    [para('first', 3), { ...para('body', 3), keepLines: true }],
    HEIGHT,
    STRIDE,
  );
  expect(together.pieces.get('body')).toHaveLength(1);
  expect(together.pieces.get('body')?.[0]?.page).toBe(1);
  expect(
    paginate([{ ...para('body', 6), widowControl: true }], HEIGHT, STRIDE)
      .pieces.get('body')
      ?.map((p) => p.line),
  ).toEqual([0, 4]);
});

test('[DOCS-LAYOUT-008] section numbering follows visual lines and skips unnumbered rows', () => {
  const drawing = paginate(
    [
      { id: 'first', before: 5, after: 0, lines: lines(2), numbered: true },
      { id: 'table-row', before: 0, after: 0, lines: [20] },
      { id: 'last', before: 0, after: 0, lines: lines(1), numbered: true, sectionBreakAfter: true },
      { id: 'suppressed', before: 0, after: 0, lines: lines(1) },
      { id: 'new-section', before: 0, after: 0, lines: lines(2), numbered: true },
    ],
    HEIGHT,
    STRIDE,
    1,
    undefined,
    { restart: 'newSection', start: 1, countBy: 1 },
  );
  expect(drawing.lineNumbers?.get(0)?.map(({ value, top }) => [value, top])).toEqual([
    [1, 5],
    [2, 25],
    [3, 65],
  ]);
  expect(drawing.lineNumbers?.get(1)?.map(({ value, top }) => [value, top])).toEqual([
    [1, 20],
    [2, 40],
  ]);
});

test('[DOCS-REF-005] continued footnotes reserve their lines and separator on each page', () => {
  const note = { id: 'n', paragraphs: [para('note', 8)] };
  const body = [
    { ...para('ref', 1), footnotes: new Map([[0, [note]]]) },
    { ...para('next', 1), pageBreakBefore: true },
  ];
  const layout = paginate(body, 100, 120);
  const pieces = layout.pieces.get('note');
  expect(pieces?.map((p) => [p.page, p.line])).toEqual([
    [0, 0],
    [1, 3],
    [2, 7],
  ]);
  expect(layout.pieces.get('next')?.[0]?.page).toBe(2);
  const below = paginate(body, 100, 120, 1, undefined, undefined, undefined, undefined, true);
  expect(below.pieces.get('note')?.at(-1)?.noteTop).toBe(32);
});

// The acceptance tests of spec/pages/editing.md that the engine answers: IDs, undo and merging.

import { describe, expect, test } from 'vitest';

import { engineVersion, type Envelope, type Op, Workbook } from '../../packages/core/src/index.ts';

const PAGE = 'page-1';

function book(html: string): Workbook {
  const workbook = Workbook.create();
  workbook.apply({ type: 'addTab', id: PAGE, name: 'Report', kind: 'html' });
  workbook.apply({ type: 'setPage', sheet: PAGE, html });
  return workbook;
}

let count = 0;
function change(ops: Op[]): Envelope {
  count += 1;
  return {
    id: `change-${count}`,
    device: 'device',
    count,
    time: { unixMs: 1_800_000_000_000, utcOffsetMinutes: 0 },
    author: { id: 'ann', name: 'Ann' },
    engine: engineVersion(),
    ops,
  };
}

const html = (workbook: Workbook) => workbook.page(PAGE).html;

describe('[PAGES-EDIT-001] every element has an ID', () => {
  test('given to each element shown that has none, after the highest; kept where given', () => {
    using workbook = book(
      '<!doctype html><head><style>p{}</style></head><h1>A</h1><p data-uid="u7">B</p><p data-uid="u7">C</p><svg><circle/></svg><script>1</script>',
    );
    expect(html(workbook)).toBe(
      '<!doctype html><head><style>p{}</style></head><h1 data-uid="u8">A</h1><p data-uid="u7">B</p><p data-uid="u9">C</p><svg data-uid="u10"><circle/></svg><script>1</script>',
    );
  });
});

describe('[PAGES-EDIT-005] undo puts back what the edit changed, and only that', () => {
  test('after the page was written again keeping the element', () => {
    using workbook = book('<h1>Revenue</h1><p>Figures</p>');
    const styled = workbook.applyEnvelope(
      change([
        { type: 'setElementStyle', sheet: PAGE, element: 'u1', styles: { color: '#0f7c41' } },
      ]),
    );
    expect(html(workbook)).toBe(
      '<h1 data-uid="u1" style="color: #0f7c41">Revenue</h1><p data-uid="u2">Figures</p>',
    );
    // An agent writes the page again, keeping the heading's ID (and its colour).
    workbook.applyEnvelope(
      change([
        {
          type: 'setPage',
          sheet: PAGE,
          html: '<h1 data-uid="u1" style="color: #0f7c41">Revenue</h1><p>New figures</p><p>More</p>',
        },
      ]),
    );
    workbook.applyEnvelope({ ...change(styled.reverse), undo: true });
    expect(html(workbook)).toBe(
      '<h1 data-uid="u1">Revenue</h1><p data-uid="u2">New figures</p><p data-uid="u3">More</p>',
    );
  });
});

describe('[PAGES-EDIT-006] edits merge', () => {
  const page = '<main><h1>A</h1><p>B</p></main>';
  const text: Op = { type: 'setElementText', sheet: PAGE, element: 'u2', text: 'Heading' };

  test('edits to different elements both stay, whichever is placed first', () => {
    const style: Op = {
      type: 'setElementStyle',
      sheet: PAGE,
      element: 'u3',
      styles: { color: 'red' },
    };
    // Each moved past the other as it is before the other is applied.
    using first = book(page);
    const styleMoved = first.transform(style, text);
    first.apply(text);
    for (const op of styleMoved) first.apply(op);
    using second = book(page);
    const textMoved = second.transform(text, style);
    second.apply(style);
    for (const op of textMoved) second.apply(op);
    expect(html(first)).toBe(html(second));
    expect(html(first)).toContain('>Heading</h1>');
    expect(html(first)).toContain('style="color: red"');
  });

  test('an edit to an element taken out at the same time is dropped', () => {
    using workbook = book(page);
    expect(workbook.transform(text, { type: 'removeElement', sheet: PAGE, element: 'u1' })).toEqual(
      [],
    );
  });

  test('a page written whole at the same time as an edit keeps the edit', () => {
    using workbook = book(page);
    const written: Op = {
      type: 'setPage',
      sheet: PAGE,
      html: '<main data-uid="u1"><h1 data-uid="u2">A</h1><p data-uid="u3">Rewritten</p></main>',
    };
    const moved = workbook.transform(written, text);
    workbook.apply(text);
    for (const op of moved) workbook.apply(op);
    expect(html(workbook)).toBe(
      '<main data-uid="u1"><h1 data-uid="u2">Heading</h1><p data-uid="u3">Rewritten</p></main>',
    );
  });
});

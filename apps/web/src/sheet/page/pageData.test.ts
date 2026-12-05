import { describe, expect, test } from 'vitest';

import { pageActivity, pageChanged, pageRead, pageStarted, resetPageData } from './pageData.ts';

const at = (row: number) => ({
  sheet: 's1',
  range: { startRow: row, startCol: 0, endRow: row, endCol: 0 },
});

describe('what a running page read and changed', () => {
  test('most recent first, each range read once, since it started', () => {
    resetPageData();
    pageRead('p1', at(0));
    pageRead('p1', at(1));
    pageRead('p1', at(2));
    pageRead('p1', at(1));
    pageRead('p2', at(9));
    pageChanged('p1', [at(5)]);
    pageChanged('p1', [at(6), at(7)]);
    const { reads, changes } = pageActivity('p1');
    expect(reads.map((r) => r.sources[0]?.range.startRow)).toEqual([1, 2, 0]);
    expect(changes.map((c) => c.sources.map((s) => s.range.startRow))).toEqual([[6, 7], [5]]);
    pageStarted('p1');
    expect(pageActivity('p1')).toEqual({ reads: [], changes: [] });
    expect(pageActivity('p2').reads).toHaveLength(1);
  });

  test('keeps the 50 most recent', () => {
    resetPageData();
    for (let row = 0; row < 60; row++) pageChanged('p1', [at(row)]);
    const { changes } = pageActivity('p1');
    expect(changes).toHaveLength(50);
    expect(changes[0]?.sources[0]?.range.startRow).toBe(59);
  });
});

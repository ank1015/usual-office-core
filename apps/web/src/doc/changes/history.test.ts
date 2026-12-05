import { describe, expect, it } from 'vitest';

import type { HistoryEntry } from '../../storage.ts';
import { changeCards, paragraphOf, withEdit } from './history.ts';

const edit = (at: number, action: string, paragraph?: string): HistoryEntry => ({
  at,
  action,
  paragraph,
  author: 'Ana',
});

describe('Show Changes history', () => {
  it('keeps a run of typing in one paragraph as one entry', () => {
    let history: HistoryEntry[] = [];
    for (let i = 0; i < 5; i++) history = withEdit(history, edit(i * 1000, 'insertText', 'p1'));
    expect(history).toEqual([{ ...edit(4000, 'insertText', 'p1'), count: 5 }]);
    history = withEdit(history, edit(5000, 'insertText', 'p2'));
    expect(history).toHaveLength(2);
  });

  it('makes one card per place, newest first, undo part of the card', () => {
    const cards = changeCards([
      edit(0, 'insertText', 'p1'),
      edit(1000, 'deleteText', 'p1'),
      edit(2000, 'undo', 'p1'),
      edit(3000, 'formatText', 'p2'),
      edit(30 * 60_000, 'insertText', 'p1'),
    ]);
    expect(cards.map((c) => [c.paragraph, c.summary])).toEqual([
      ['p1', 'Added text'],
      ['p2', 'Formatted text'],
      ['p1', 'Edited text'],
    ]);
    expect(changeCards([edit(0, 'undo', 'p1')])[0]?.summary).toBe('Undid a change');
    // Older files kept the action's words.
    expect(changeCards([{ at: 0, action: 'Insert text' }])[0]?.summary).toBe('Insert text');
  });

  it('finds the paragraph an edit names', () => {
    expect(paragraphOf([{ type: 'deleteText', paragraph: 'p3', from: 0, to: 1 }])).toBe('p3');
    expect(paragraphOf([{ type: 'removeParagraphs', paragraphs: ['p4'] }])).toBe('p4');
    expect(paragraphOf([{ type: 'setDocPage' } as never])).toBeUndefined();
  });
});

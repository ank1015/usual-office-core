import { describe, expect, test } from 'vitest';

import {
  type Action,
  MOST_RECENT,
  normalize,
  rankActions,
  scoreAction,
  withRecent,
} from './commandSearch.ts';

function action(label: string, where: string, more: Partial<Action> = {}): Action {
  return { key: `${where}|${label}`, label, where, depth: 0, run: () => {}, ...more };
}

const labels = (query: string, actions: Action[], most = 8) =>
  rankActions(query, actions, most).map((a) => a.label);

describe('normalize', () => {
  test('is lower case, punctuation as spaces, % kept', () => {
    expect(normalize('Merge & Center')).toBe('merge center');
    expect(normalize('  Download as CSV UTF-8 (.csv) ')).toBe('download as csv utf 8 csv');
    expect(normalize('150%')).toBe('150%');
  });
});

describe('scoreAction', () => {
  test('the whole name beats its start, which beats its words, which beat a part of it', () => {
    const sort = action('Sort', 'Data');
    expect(scoreAction('sort', sort)).toBe(0);
    expect(scoreAction('so', sort)).toBe(1);
    const custom = action('Custom Sort', 'Data');
    expect(scoreAction('cus so', custom)).toBe(2);
    expect(scoreAction('sort cus', custom)).toBe(3);
    expect(scoreAction('stom', custom)).toBe(4);
    expect(scoreAction('pivot', custom)).toBeUndefined();
    expect(scoreAction('  ', custom)).toBeUndefined();
  });

  test('another word for a command scores a little worse than its own name', () => {
    // "sort" is another word for Sort Ascending.
    expect(scoreAction('annotate', action('New Comment', 'Review'))).toBe(0.5);
    expect(scoreAction('shrink font', action('Decrease Font Size', 'Home'))).toBe(0.5);
    // Its own keywords count as other words.
    expect(
      scoreAction('zoom 150', action('150%', 'View › Zoom', { keywords: ['zoom 150%'] })),
    ).toBe(1.5);
  });
});

describe('rankActions', () => {
  test('an exact name beats another word for it, which beats a part of a name', () => {
    const actions = [
      action('Unmerge Cells', 'Home › Merge'),
      action('Merge Across', 'Home › Merge'),
      action('Merge & Center', 'Home', { keywords: ['merge'] }),
      action('Merge', 'Data'),
    ];
    // Merge exactly; Merge & Center by its other word "merge"; Merge Across by its start;
    // Unmerge Cells only by a part of a word.
    expect(labels('merge', actions)).toEqual([
      'Merge',
      'Merge & Center',
      'Merge Across',
      'Unmerge Cells',
    ]);
  });

  test('a synonym finds a command whose name has none of the words', () => {
    const actions = [action('Show Changes', 'Review'), action('New Comment', 'Review')];
    expect(labels('history', actions)).toEqual(['Show Changes']);
    expect(labels('new', actions)).toEqual(['New Comment']);
  });

  test('of matches as good, the more used first, then the shallower, then the first listed', () => {
    const actions = [
      action('Find First', 'Home', { depth: 1 }),
      action('Find Next', 'Home', { depth: 1 }),
      action('Find', 'Home', { depth: 1 }),
    ];
    expect(labels('fi', actions)).toEqual(['Find', 'Find First', 'Find Next']);
    // Neither is popular: the button before the item of a menu.
    expect(
      labels('text', [
        action('Text Box', 'Insert › Shapes', { depth: 1 }),
        action('Text Box', 'Insert'),
      ]).length,
    ).toBe(1);
    expect(
      rankActions(
        'text box',
        [action('Text Box', 'Insert › Shapes', { depth: 1 }), action('Text Box', 'Insert')],
        8,
      )[0]?.where,
    ).toBe('Insert');
  });

  test('shows a command that is in two places once, at most as many as asked', () => {
    const actions = [
      action('Sort Ascending', 'Home › Sort & Filter', { depth: 1 }),
      action('Sort Ascending', 'Data'),
      action('Sort Descending', 'Data'),
      action('Custom Sort', 'Data'),
    ];
    const ranked = rankActions('sort', actions, 8);
    expect(ranked.map((a) => a.label)).toEqual([
      'Sort Ascending',
      'Sort Descending',
      'Custom Sort',
    ]);
    expect(ranked[0]?.where).toBe('Data');
    expect(labels('sort', actions, 2)).toEqual(['Sort Ascending', 'Sort Descending']);
  });
});

describe('withRecent', () => {
  test('puts the newest first, each once, and keeps the last few', () => {
    expect(withRecent([], ' wrap text ')).toEqual(['wrap text']);
    expect(withRecent(['sort', 'wrap text'], 'wrap text')).toEqual(['wrap text', 'sort']);
    const many = ['a', 'b', 'c', 'd', 'e'];
    expect(withRecent(many, 'f')).toEqual(['f', 'a', 'b', 'c', 'd']);
    expect(withRecent(many, 'f')).toHaveLength(MOST_RECENT);
  });

  test('does not keep a blank search', () => {
    expect(withRecent(['sort'], '   ')).toEqual(['sort']);
  });
});

import { describe, expect, test } from 'vitest';

import {
  type Action,
  findCells,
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
    expect(scoreAction('sort', action('Sort Ascending', 'Data'))).toBe(0.5);
    expect(scoreAction('lock rows', action('Freeze Panes', 'View'))).toBe(0.5);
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
      action('Merge & Center', 'Home'),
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
    const actions = [action('Insert Sheet', 'Home › Insert'), action('New Comment', 'Review')];
    expect(labels('new sheet', actions)).toEqual(['Insert Sheet']);
    expect(labels('new', actions)).toEqual(['New Comment', 'Insert Sheet']);
  });

  test('of matches as good, the more used first, then the shallower, then the first listed', () => {
    const actions = [
      action('Freeze Top Row', 'View › Freeze Panes', { depth: 1 }),
      action('Freeze First Column', 'View › Freeze Panes', { depth: 1 }),
      action('Freeze Panes', 'View › Freeze Panes', { depth: 1 }),
    ];
    expect(labels('freeze', actions)).toEqual([
      'Freeze Panes',
      'Freeze Top Row',
      'Freeze First Column',
    ]);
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

  test('finds the commands on no tab: freeze, gridlines, zoom, comments, statistics, links', () => {
    // As offRibbonCommands.tsx registers them.
    const offRibbon = [
      action('Freeze Panes', 'View › Freeze Panes', { depth: 1 }),
      action('Unfreeze Panes', 'View › Freeze Panes', { depth: 1 }),
      action('Gridlines', 'View'),
      action('Zoom In', 'View › Zoom', { depth: 1 }),
      action('150%', 'View › Zoom', { depth: 1, keywords: ['zoom 150%', 'zoom to 150%'] }),
      action('New Comment', 'Review'),
      action('Workbook Statistics', 'Review'),
      action('Link', 'Insert'),
    ];
    const first = (query: string) => labels(query, offRibbon)[0];
    expect(first('lock columns')).toBe('Freeze Panes');
    expect(first('unfreeze')).toBe('Unfreeze Panes');
    expect(first('grid lines')).toBe('Gridlines');
    expect(first('zoom 150')).toBe('150%');
    expect(first('magnify')).toBe('Zoom In');
    expect(first('add comment')).toBe('New Comment');
    expect(first('stats')).toBe('Workbook Statistics');
    expect(first('hyperlink')).toBe('Link');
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

const cell = (row: number, col: number, display: string) => ({ row, col, display });

describe('findCells', () => {
  const sheets = [
    {
      id: 's1',
      name: 'Sheet1',
      cells: () => [cell(2, 0, 'Pears'), cell(0, 1, 'Green APPLES'), cell(0, 0, 'Apples')],
    },
    { id: 's2', name: 'Sheet2', cells: () => [cell(3, 2, 'apple pie')] },
  ];

  test('finds the cells that show the text, ignoring case, sheet by sheet, row by row', () => {
    const { matches, total } = findCells(sheets, 'apple', 5);
    expect(total).toBe(3);
    expect(matches.map((m) => [m.sheetName, m.row, m.col, m.start])).toEqual([
      ['Sheet1', 0, 0, 0],
      ['Sheet1', 0, 1, 6],
      ['Sheet2', 3, 2, 0],
    ]);
  });

  test('lists at most as many as asked, and counts up to the limit', () => {
    expect(findCells(sheets, 'apple', 1)).toMatchObject({ total: 3, matches: [{ col: 0 }] });
    expect(findCells(sheets, 'apple', 5, 2).total).toBe(2);
    expect(findCells(sheets, ' ', 5)).toEqual({ matches: [], total: 0 });
  });
});

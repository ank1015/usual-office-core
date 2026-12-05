// What the top bar's search finds, as Excel's "Search for tools, help, and more": commands by
// their name or a word people use for them ("lock rows" is Freeze Panes), best match first, each
// once; and the cells of the workbook that show what was typed. Pure: the search box gives it
// the commands and the workbook.

import type { CellView } from '@usual-office/core/sheets';

import type { IconRef } from './Icon.tsx';

export type Action = {
  /** Unique among the actions. */
  key: string;
  label: string;
  /** Where it is: "Home › Format › Hide & Unhide". */
  where: string;
  icon?: IconRef | undefined;
  shortcut?: string | undefined;
  keywords?: string[] | undefined;
  disabled?: boolean | undefined;
  /** How many menus deep it is: a button is 0. Of two alike, the shallower is shown. */
  depth: number;
  run: () => void;
};

/** Lower case, punctuation as spaces: "Merge & Center" is "merge center". */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}%]+/gu, ' ')
    .trim();
}

/**
 * The words people search for a command by, by its name (normalized). Excel's own names are
 * found as they are; these are the other words for them.
 */
const SYNONYMS: Record<string, string[]> = {
  'freeze panes': ['freeze', 'lock rows', 'lock columns', 'lock panes', 'pin rows', 'frozen'],
  'freeze top row': ['lock top row', 'lock header row', 'sticky header', 'pin header'],
  'freeze first column': ['lock first column', 'pin first column'],
  'unfreeze panes': ['unlock rows', 'unlock columns', 'unfreeze'],
  gridlines: ['grid lines', 'hide gridlines', 'show gridlines', 'cell lines'],
  'zoom in': ['bigger', 'magnify', 'enlarge', 'zoom'],
  'zoom out': ['smaller', 'shrink view', 'zoom'],
  'insert sheet': ['new sheet', 'add sheet', 'new worksheet', 'add worksheet', 'new tab'],
  'delete sheet': ['remove sheet', 'delete worksheet', 'delete tab'],
  'rename sheet': ['rename tab', 'rename worksheet', 'sheet name'],
  'hide sheet': ['hide tab', 'hide worksheet'],
  'unhide sheet': ['show sheet', 'show hidden sheet', 'unhide tab'],
  'hide rows': ['hide row'],
  'hide columns': ['hide column'],
  'unhide rows': ['show rows', 'show hidden rows', 'unhide row'],
  'unhide columns': ['show columns', 'show hidden columns', 'unhide column'],
  'new comment': ['add comment', 'insert comment', 'comment', 'annotate'],
  link: ['hyperlink', 'insert link', 'url', 'web address'],
  find: ['search', 'look for', 'locate'],
  replace: ['find and replace', 'substitute'],
  'go to': ['goto', 'jump to', 'navigate to', 'go to cell'],
  print: ['printer', 'print preview'],
  'download a copy': ['save as', 'save a copy', 'download', 'export'],
  'download as csv utf 8 csv': ['csv', 'comma separated', 'export csv', 'download'],
  'download as pdf pdf': ['pdf', 'save as pdf', 'export pdf'],
  'download as workbook usheet': ['download', 'export'],
  'download as word document docx': ['docx', 'word', 'save as word', 'export word'],
  'create a copy in the workspace': ['duplicate file', 'make a copy', 'copy file'],
  rename: ['rename file', 'file name', 'rename workbook', 'title'],
  'version history': [
    'versions',
    'history',
    'previous version',
    'restore version',
    'older version',
    'backup',
  ],
  'show formulas': ['view formulas', 'display formulas', 'formulas'],
  'calculate workbook': ['calculate now', 'recalculate', 'refresh formulas', 'f9'],
  'calculate sheet': ['calculate now', 'recalculate sheet'],
  'sort ascending': ['sort', 'sort a to z', 'sort smallest to largest'],
  'sort descending': ['sort', 'sort z to a', 'sort largest to smallest'],
  'custom sort': ['sort', 'sort by', 'multi sort'],
  filter: ['autofilter', 'filters', 'filter data'],
  clear: ['erase', 'delete contents'],
  'clear all': ['erase all', 'reset cells'],
  'clear formats': ['remove formatting', 'clear formatting'],
  'clear contents': ['delete contents', 'empty cells'],
  'merge center': ['merge', 'combine cells', 'join cells'],
  'merge cells': ['merge', 'combine cells'],
  'unmerge cells': ['split cells', 'unmerge'],
  'wrap text': ['wrap', 'text wrap', 'multiline', 'line break'],
  bold: ['strong', 'heavy'],
  borders: ['border', 'cell border', 'outline'],
  'fill color': ['background color', 'cell color', 'highlight', 'shading'],
  'font color': ['text color'],
  'conditional formatting': ['highlight rules', 'color scale', 'data bars', 'rules'],
  'format as table': ['table style', 'table'],
  autosum: ['sum', 'total', 'add up'],
  'insert function': ['function', 'formula', 'fx'],
  'name manager': ['named range', 'names', 'define name'],
  'data validation': ['dropdown', 'drop down list', 'validation', 'restrict input'],
  'remove duplicates': ['dedupe', 'duplicates', 'unique'],
  'split text to columns': ['text to columns', 'split'],
  'format cells': ['cell format', 'number format'],
  'blank workbook': ['new workbook', 'new file', 'new spreadsheet', 'new'],
  'open from this device': ['upload', 'import', 'open file'],
  browse: ['all files', 'workspace', 'open'],
  'open file location': ['workspace', 'folder'],
  'regional format settings': ['locale', 'region', 'language', 'date format', 'options'],
  info: ['properties', 'file info', 'file size', 'details'],
  'workbook statistics': ['statistics', 'stats', 'count cells'],
  undo: ['revert', 'back'],
  redo: ['repeat'],
  copy: ['duplicate'],
  paste: ['insert clipboard'],
};

/**
 * Commands people use most, most first (normalized names): of matches as good as each other,
 * these come first.
 */
const POPULAR = [
  'freeze panes',
  'sort ascending',
  'sort descending',
  'filter',
  'find',
  'replace',
  'insert sheet',
  'merge center',
  'wrap text',
  'conditional formatting',
  'format as table',
  'autosum',
  'bold',
  'borders',
  'fill color',
  'data validation',
  'remove duplicates',
  'insert function',
  'custom sort',
  'print',
  'download a copy',
  'version history',
  'rename',
  'hide rows',
  'hide columns',
  'unhide rows',
  'unhide columns',
  'freeze top row',
  'freeze first column',
  'gridlines',
  'new comment',
  'link',
  'go to',
  'show formulas',
  'calculate workbook',
  'clear',
];
const POPULARITY = new Map(POPULAR.map((name, i) => [name, i]));

/**
 * How well a name matches what was typed, lower better: the whole name, then its start, then
 * each word typed starting a word of the name in order, then in any order, then inside it.
 */
function matchScore(typed: string, words: string[], name: string): number | undefined {
  const text = normalize(name);
  if (text === '') return;
  if (text === typed) return 0;
  if (text.startsWith(typed)) return 1;
  const own = text.split(' ');
  let at = 0;
  const inOrder = words.every((word) => {
    const found = own.findIndex((w, i) => i >= at && w.startsWith(word));
    if (found === -1) return false;
    at = found + 1;
    return true;
  });
  if (inOrder) return 2;
  if (words.every((word) => own.some((w) => w.startsWith(word)))) return 3;
  if (words.every((word) => text.includes(word))) return 4;
}

/** How well an action matches: by its name, else (a little worse) by another word for it. */
export function scoreAction(query: string, action: Action): number | undefined {
  const typed = normalize(query);
  if (typed === '') return;
  const words = typed.split(' ');
  const own = matchScore(typed, words, action.label);
  const others = [...(SYNONYMS[normalize(action.label)] ?? []), ...(action.keywords ?? [])]
    .map((k) => matchScore(typed, words, k))
    .filter((s) => s !== undefined)
    .map((s) => s + 0.5);
  const best = Math.min(own ?? Infinity, ...others);
  return best === Infinity ? undefined : best;
}

/**
 * The actions that match, best first, each name once (the best place of a command that is in
 * two), at most `most`.
 */
export function rankActions(query: string, actions: Action[], most: number): Action[] {
  const scored = actions.flatMap((action, order) => {
    const score = scoreAction(query, action);
    if (score === undefined) return [];
    const popular = POPULARITY.get(normalize(action.label)) ?? POPULAR.length;
    return [{ action, score, popular, order }];
  });
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      Number(a.action.disabled === true) - Number(b.action.disabled === true) ||
      a.popular - b.popular ||
      a.action.depth - b.action.depth ||
      a.order - b.order,
  );
  const seen = new Set<string>();
  const ranked: Action[] = [];
  for (const { action } of scored) {
    const name = normalize(action.label);
    if (seen.has(name)) continue;
    seen.add(name);
    ranked.push(action);
    if (ranked.length === most) break;
  }
  return ranked;
}

/** How many recent searches are kept. */
export const MOST_RECENT = 5;

/** The recent searches after one more: newest first, each once, blanks not kept. */
export function withRecent(recent: readonly string[], text: string): string[] {
  const query = text.trim();
  if (query === '') return [...recent];
  return [query, ...recent.filter((r) => r !== query)].slice(0, MOST_RECENT);
}

export type CellMatch = {
  sheet: string;
  sheetName: string;
  row: number;
  col: number;
  /** What the cell shows, and where in it the match is. */
  text: string;
  start: number;
  length: number;
};

/**
 * The cells of the sheets that show what was typed (ignoring case), sheet by sheet, row by row:
 * at most `most`, and how many there are in all (counted up to `count`).
 */
export function findCells(
  sheets: { id: string; name: string; cells: () => Pick<CellView, 'row' | 'col' | 'display'>[] }[],
  query: string,
  most: number,
  count = 1000,
): { matches: CellMatch[]; total: number } {
  const typed = query.trim().toLowerCase();
  const matches: CellMatch[] = [];
  let total = 0;
  if (typed === '') return { matches, total };
  for (const sheet of sheets) {
    const cells = sheet.cells().toSorted((a, b) => a.row - b.row || a.col - b.col);
    for (const cell of cells) {
      const start = cell.display.toLowerCase().indexOf(typed);
      if (start === -1) continue;
      total++;
      if (matches.length < most)
        matches.push({
          sheet: sheet.id,
          sheetName: sheet.name,
          row: cell.row,
          col: cell.col,
          text: cell.display,
          start,
          length: typed.length,
        });
      if (total >= count) return { matches, total };
    }
  }
  return { matches, total };
}

// The function library as Excel's Formulas tab and Insert Function list it: the engine's
// catalogue (`functionCatalog()`) by Excel's category names, each A–Z, and the functions used
// most recently.

import {
  functionCatalog,
  type FunctionCategory,
  type FunctionInfo,
} from '@usual-office/core/sheets';

export type Category = { id: FunctionCategory; name: string; icon: string };

/** The categories with their own button on the ribbon, in its order (spec/reference/excel/13). */
export const RIBBON_CATEGORIES: Category[] = [
  { id: 'Financial', name: 'Financial', icon: 'formulas:financial' },
  { id: 'Logical', name: 'Logical', icon: 'formulas:logical' },
  { id: 'Text', name: 'Text', icon: 'formulas:text' },
  { id: 'Date', name: 'Date & Time', icon: 'formulas:date-time' },
  { id: 'Lookup', name: 'Lookup & Reference', icon: 'formulas:lookup' },
  { id: 'Math', name: 'Math & Trig', icon: 'formulas:math-trig' },
];

/** More Functions' submenus, in Excel's order; Cube and Web have no functions here. */
export const MORE_CATEGORIES: Category[] = [
  { id: 'Statistical', name: 'Statistical', icon: 'formulas:statistical' },
  { id: 'Engineering', name: 'Engineering', icon: 'formulas:engineering' },
  { id: 'Info', name: 'Information', icon: 'formulas:information' },
  { id: 'Compatibility', name: 'Compatibility', icon: 'formulas:compatibility' },
];

/** Insert Function's "Select category" list after Recently used and All, as Excel orders it. */
export const DIALOG_CATEGORIES: Category[] = [
  'Financial',
  'Date',
  'Math',
  'Statistical',
  'Lookup',
  'Database',
  'Text',
  'Logical',
  'Info',
  'Engineering',
  'Compatibility',
].flatMap((id) =>
  [
    ...RIBBON_CATEGORIES,
    ...MORE_CATEGORIES,
    { id: 'Database' as const, name: 'Database', icon: 'formulas:lookup' },
  ].filter((c) => c.id === id),
);

// Shared by every editor on the page: the engine's functions, the same for every one.
let catalog: FunctionInfo[] | undefined;

/** Every function, A–Z. */
export function allFunctions(): FunctionInfo[] {
  catalog ??= functionCatalog().toSorted((a, b) => a.name.localeCompare(b.name));
  return catalog;
}

export function functionsIn(category: FunctionCategory): FunctionInfo[] {
  return allFunctions().filter((f) => f.category === category);
}

export function functionNamed(name: string): FunctionInfo | undefined {
  return allFunctions().find((f) => f.name === name);
}

// Shared by every editor on the page: like Excel's, the list is the person's, not a workbook's.
/** Excel's first Recently used list, before anything is chosen. */
let recent = ['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN'];
const RECENT_LENGTH = 10;

export function recentFunctions(): FunctionInfo[] {
  return recent.flatMap((name) => functionNamed(name) ?? []);
}

/** Puts a function first in Recently used. */
export function used(name: string) {
  recent = [name, ...recent.filter((n) => n !== name)].slice(0, RECENT_LENGTH);
}

/**
 * The functions a search finds, as Insert Function lists them: by name first (the name itself,
 * then names starting with it, then containing it), then by what they do.
 */
export function searchFunctions(query: string): FunctionInfo[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const text = words.join(' ');
  const rank = (f: FunctionInfo) => {
    const name = f.name.toLowerCase();
    if (name === text) return 0;
    if (name.startsWith(text)) return 1;
    if (name.includes(text)) return 2;
    const about = f.description.toLowerCase();
    return words.every((w) => about.includes(w) || name.includes(w)) ? 3 : undefined;
  };
  return allFunctions()
    .flatMap((f) => {
      const r = rank(f);
      return r === undefined ? [] : [{ f, r }];
    })
    .toSorted((a, b) => a.r - b.r || a.f.name.localeCompare(b.f.name))
    .map(({ f }) => f);
}

/** One of a function's arguments, as its boxes in Function Arguments show it. */
export type Argument = { name: string; optional: boolean };

/**
 * A function's arguments from its syntax: `SUMIFS(sum_range, criteria_range1, criterion1,
 * [criteria_range2, criterion2, …])` gives the fixed ones, and, for a group that repeats, its
 * first members (numbered) and how to name the next ones.
 */
export function argumentsOf(syntax: string): { fixed: Argument[]; repeat: string[] | undefined } {
  const inner = syntax.slice(syntax.indexOf('(') + 1, syntax.lastIndexOf(')'));
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const c of inner) {
    if (c === '[') depth++;
    if (c === ']') depth--;
    if (c === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else current += c;
  }
  if (current.trim() !== '') parts.push(current.trim());
  const fixed: Argument[] = [];
  let repeat: string[] | undefined;
  for (const part of parts) {
    const optional = part.startsWith('[');
    const body = part.replace(/^\[|\]$/g, '');
    if (/^(…|\.\.\.)$/.test(body)) {
      const previous = fixed.at(-1);
      if (previous?.optional) repeat = [previous.name.replace(/\d+$/, '')];
    } else if (/…|\.\.\./.test(body)) {
      // `[value2, …]` repeats `value`; `[criteria_range2, criterion2, …]` repeats both.
      const names = body
        .split(',')
        .map((n) => n.trim())
        .filter((n) => n !== '' && !/^(…|\.\.\.)$/.test(n));
      const bases = names.map((n) => n.replace(/\d+$/, ''));
      for (const n of names) fixed.push({ name: n, optional: true });
      repeat = bases;
    } else {
      for (const n of body.split(',').map((x) => x.trim()))
        if (n !== '') fixed.push({ name: n, optional });
    }
  }
  return { fixed, repeat };
}

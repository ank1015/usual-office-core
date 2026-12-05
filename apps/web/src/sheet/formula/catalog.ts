// The functions a formula can use, with their syntax and what they do: for suggestions, the
// function help and the Functions (Σ) menu. They come from the engine's catalogue
// (`functionCatalog()` of `@usual-office/core`) when it has one; until then, from the list
// below, of the functions the engine has now.

import * as core from '@usual-office/core/sheets';

export type FunctionInfo = {
  name: string;
  category: string;
  /** Excel syntax: `SUM(number1, [number2], …)`. */
  syntax: string;
  description: string;
};

const FALLBACK: FunctionInfo[] = [
  {
    name: 'SUM',
    category: 'Math',
    syntax: 'SUM(number1, [number2], …)',
    description: 'Adds all the numbers in a range of cells.',
  },
  {
    name: 'AVERAGE',
    category: 'Statistical',
    syntax: 'AVERAGE(number1, [number2], …)',
    description: 'Returns the arithmetic mean of the numbers.',
  },
  {
    name: 'MIN',
    category: 'Statistical',
    syntax: 'MIN(number1, [number2], …)',
    description: 'Returns the smallest number.',
  },
  {
    name: 'MAX',
    category: 'Statistical',
    syntax: 'MAX(number1, [number2], …)',
    description: 'Returns the largest number.',
  },
  {
    name: 'COUNT',
    category: 'Statistical',
    syntax: 'COUNT(value1, [value2], …)',
    description: 'Counts cells and arguments that contain numbers.',
  },
  {
    name: 'COUNTA',
    category: 'Statistical',
    syntax: 'COUNTA(value1, [value2], …)',
    description: 'Counts cells that contain a value.',
  },
  {
    name: 'IF',
    category: 'Logical',
    syntax: 'IF(logical_test, value_if_true, [value_if_false])',
    description: 'Returns one value when a test is true and another when it is false.',
  },
  {
    name: 'AND',
    category: 'Logical',
    syntax: 'AND(logical1, [logical2], …)',
    description: 'Returns TRUE when all arguments are true.',
  },
  {
    name: 'OR',
    category: 'Logical',
    syntax: 'OR(logical1, [logical2], …)',
    description: 'Returns TRUE when at least one argument is true.',
  },
  {
    name: 'NOT',
    category: 'Logical',
    syntax: 'NOT(logical)',
    description: 'Reverses the logical value of its argument.',
  },
  {
    name: 'ROUND',
    category: 'Math',
    syntax: 'ROUND(number, num_digits)',
    description: 'Rounds a number to the specified number of digits.',
  },
  {
    name: 'ABS',
    category: 'Math',
    syntax: 'ABS(number)',
    description: 'Returns the absolute value of a number.',
  },
  {
    name: 'CONCATENATE',
    category: 'Text',
    syntax: 'CONCATENATE(text1, [text2], …)',
    description: 'Joins several text strings into one.',
  },
  {
    name: 'LEN',
    category: 'Text',
    syntax: 'LEN(text)',
    description: 'Returns the length of a string.',
  },
  {
    name: 'UPPER',
    category: 'Text',
    syntax: 'UPPER(text)',
    description: 'Converts a specified string to uppercase.',
  },
  {
    name: 'LOWER',
    category: 'Text',
    syntax: 'LOWER(text)',
    description: 'Converts a specified string to lowercase.',
  },
  {
    name: 'NA',
    category: 'Info',
    syntax: 'NA()',
    description: 'Returns the "value not available" error, #N/A.',
  },
];

function fromEngine(): FunctionInfo[] | undefined {
  // Read by name, so that this builds before the engine has it.
  const read = (core as Record<string, unknown>)['functionCatalog'];
  if (typeof read !== 'function') return undefined;
  const list: unknown = read();
  return Array.isArray(list) ? (list as FunctionInfo[]) : undefined;
}

let catalog: FunctionInfo[] | undefined;

/** Every function, by name. */
export function functions(): FunctionInfo[] {
  catalog ??= (fromEngine() ?? FALLBACK).toSorted((a, b) => a.name.localeCompare(b.name));
  return catalog;
}

export function functionNamed(name: string): FunctionInfo | undefined {
  const upper = name.toUpperCase();
  return functions().find((f) => f.name === upper);
}

/**
 * The functions people use most, the most used first. Suggestions put them before the others,
 * as Sheets does: `=SU` suggests SUM before SUBSTITUTE.
 */
const POPULAR = [
  'SUM',
  'AVERAGE',
  'COUNT',
  'COUNTA',
  'IF',
  'MAX',
  'MIN',
  'IFERROR',
  'VLOOKUP',
  'XLOOKUP',
  'INDEX',
  'MATCH',
  'SUMIF',
  'SUMIFS',
  'COUNTIF',
  'COUNTIFS',
  'SUMPRODUCT',
  'AVERAGEIF',
  'AVERAGEIFS',
  'IFS',
  'CONCATENATE',
  'CONCAT',
  'TEXTJOIN',
  'TEXT',
  'LEFT',
  'RIGHT',
  'MID',
  'LEN',
  'TRIM',
  'UPPER',
  'LOWER',
  'PROPER',
  'SUBSTITUTE',
  'ROUND',
  'ROUNDUP',
  'ROUNDDOWN',
  'ABS',
  'TODAY',
  'NOW',
  'DATE',
  'YEAR',
  'MONTH',
  'DAY',
  'AND',
  'OR',
  'NOT',
  'HLOOKUP',
  'UNIQUE',
  'FILTER',
  'SORT',
  'ISBLANK',
];

const RANK = new Map(POPULAR.map((name, i) => [name, i]));

/**
 * The functions whose names start with what is typed, as Sheets suggests them: the one of that
 * very name first, then the most used, then the others from A to Z.
 */
export function suggestionsFor(typed: string): FunctionInfo[] {
  const upper = typed.toUpperCase();
  const rank = (f: FunctionInfo) => (f.name === upper ? -1 : (RANK.get(f.name) ?? POPULAR.length));
  return functions()
    .filter((f) => f.name.startsWith(upper))
    .toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** A suggestion under a formula being typed: a function, a table, or a column of a table. */
export type Suggestion = {
  name: string;
  description: string;
  /** The heading it is listed under. */
  group: string;
  /** What takes the place of what is typed. */
  insert: string;
};

/** The Functions menu's categories, in its order (frame 2 of the mock), then any others. */
const ORDER = ['Math', 'Statistical', 'Text', 'Logical', 'Lookup', 'Date'];

export function categories(): string[] {
  const present = new Set(functions().map((f) => f.category));
  const known = ORDER.filter((c) => present.has(c));
  const others = [...present].filter((c) => !ORDER.includes(c)).toSorted();
  return [...known, ...others];
}

/** A syntax's arguments, as written between its parentheses: `value1`, `[value2, …]`. */
export function syntaxParts(syntax: string): { name: string; args: string[] } {
  const open = syntax.indexOf('(');
  const name = open === -1 ? syntax : syntax.slice(0, open);
  const inner = open === -1 ? '' : syntax.slice(open + 1, syntax.lastIndexOf(')'));
  const args: string[] = [];
  let depth = 0;
  let current = '';
  for (const c of inner) {
    if (c === '[') depth++;
    if (c === ']') depth--;
    if (c === ',' && depth === 0) {
      args.push(current.trim());
      current = '';
    } else current += c;
  }
  if (current.trim() !== '') args.push(current.trim());
  return { name, args };
}

/** Which written argument the n-th one typed is: past the end, the repeating ones again. */
export function argumentIndex(args: string[], typed: number): number | undefined {
  const last = args.at(-1);
  if ((last === '…' || last === '...') && typed >= args.length - 1) return args.length - 2;
  if (typed < args.length) return typed;
  const repeating = args.flatMap((a, i) => (/…|\.\.\./.test(a) ? [i] : []));
  const first = repeating[0];
  if (first === undefined) return undefined;
  return first + ((typed - first) % repeating.length);
}

import type { DocBorderStyle, Marks, Op, Paragraph } from '@usual-office/core';
import type { Edit } from './edits.ts';
import { caretAt, marksAt, type Place, runsIn, textOf } from './model.ts';
import { typedLinkOp } from './insert/linkEdits.ts';

export const autoCorrectLabels = {
  borders: 'Border lines',
  quotes: 'Replace straight quotes with smart quotes',
  dashes: 'Replace hyphens with dashes',
  symbols: 'Replace symbols and fractions',
  ordinals: 'Format ordinals with superscript',
  capitals: 'Capitalize the first letter of sentences and table cells',
  words: 'Replace text as you type',
} as const;
type Rule = keyof typeof autoCorrectLabels;
export type AutoCorrectOptions = Record<Rule, boolean>;
const defaults: AutoCorrectOptions = {
  borders: true,
  quotes: true,
  dashes: true,
  symbols: true,
  ordinals: true,
  capitals: true,
  words: true,
};
const preferenceKey = 'usual-office-auto-correct';
// Shared by every editor on the page: the person's AutoCorrect options, kept in this browser.
let preferences: AutoCorrectOptions | undefined;

export function autoCorrectOptions(): AutoCorrectOptions {
  if (preferences) return preferences;
  preferences = { ...defaults };
  try {
    const saved: unknown = JSON.parse(
      globalThis.window?.localStorage.getItem(preferenceKey) ?? 'null',
    );
    if (saved && typeof saved === 'object') {
      for (const rule of Object.keys(defaults) as Rule[]) {
        const value = Object.getOwnPropertyDescriptor(saved, rule)?.value;
        if (typeof value === 'boolean') preferences[rule] = value;
      }
    }
  } catch {
    // The defaults also work when browser storage is unavailable.
  }
  return preferences;
}

export function saveAutoCorrectOptions(options: AutoCorrectOptions) {
  preferences = options;
  try {
    globalThis.window?.localStorage.setItem(preferenceKey, JSON.stringify(options));
  } catch {
    // The options still apply in this session.
  }
}

const borderLines = new Map<string, [DocBorderStyle, number]>([
  ['---', ['single', 0.75]],
  ['===', ['double', 2.25]],
  ['___', ['single', 2.25]],
  ['***', ['dotted', 1.5]],
  ['~~~', ['wave', 1.5]],
  ['###', ['thinThickThinSmallGap', 4.5]],
]);
const symbols = new Map([
  ['(c)', '©'],
  ['(r)', '®'],
  ['(tm)', '™'],
]);
const fractions = new Map([
  ['1/2', '½'],
  ['1/4', '¼'],
  ['3/4', '¾'],
]);
const words = new Map([
  ['teh', 'the'],
  ['adn', 'and'],
  ['recieve', 'receive'],
  ['recieved', 'received'],
  ['freind', 'friend'],
  ['wierd', 'weird'],
  ['becuase', 'because'],
  ['aquire', 'acquire'],
  ['accomodate', 'accommodate'],
  ['definately', 'definitely'],
  ['seperate', 'separate'],
  ['untill', 'until'],
  ['tommorow', 'tomorrow'],
  ['thier', 'their'],
  ['occured', 'occurred'],
]);

function upperFirst(word: string) {
  return word.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
}

function sentenceStart(prefix: string) {
  const before = prefix.replace(/[\s\uFFFC"'“‘([{]+$/gu, '');
  if (before === '') return true;
  const end = before.replace(/["'”’\])}]+$/gu, '');
  return (
    /[.!?]$/u.test(end) && !/(?:\b(?:mr|mrs|ms|dr|prof|st|vs|etc)\.|\b\p{L}\.|\d\.)$/iu.test(end)
  );
}

function ordinalSuffix(token: string) {
  const ordinal = /^(\d+)(st|nd|rd|th)$/i.exec(token);
  if (!ordinal) return;
  const digits = ordinal[1] ?? '';
  const digit = Number(digits.at(-1));
  const expected = /^1\d$/.test(digits.slice(-2))
    ? 'th'
    : (['th', 'st', 'nd', 'rd'][digit] ?? 'th');
  if (ordinal[2]?.toLowerCase() === expected) return digits.length;
}

/** Input and its automatic correction are separate undo steps. Undefined input means Enter. */
export function autoCorrect(
  paragraph: Paragraph,
  place: Place,
  input: string | undefined,
  after: Edit['selection'],
  chosen: Marks | undefined,
  correctText: boolean,
): Edit | undefined {
  const boundary = input === undefined || input.endsWith(' ');
  const special = input === '"' || input === "'" || input === ')';
  if (!boundary && (!special || !correctText)) return;
  const typed = input ?? '';
  const before = textOf(paragraph).slice(0, place.at) + typed;
  const prefix = boundary && input !== undefined ? before.slice(0, -1) : before;
  const link = boundary ? typedLinkOp(paragraph, place.at, prefix) : undefined;
  if (link) return { ops: [link], selection: after };
  if (!correctText || typed.length > 1) return;
  const options = autoCorrectOptions();
  const line =
    input === undefined &&
    options.borders &&
    place.at === textOf(paragraph).length &&
    borderLines.get(before);
  if (line)
    return {
      ops: [
        { type: 'deleteText', paragraph: paragraph.id, from: 0, to: place.at },
        {
          type: 'setParagraph',
          paragraph: paragraph.id,
          settings: {
            borders: {
              ...paragraph.borders,
              bottom: { style: line[0], width: line[1], color: '#000000', offset: 1 },
            },
          },
        },
      ],
      selection: after,
    };
  const corrections: Correction[] = [];
  if (options.quotes && (input === '"' || input === "'")) {
    const previous = before.at(-2);
    const [left, right] = input === '"' ? ['“', '”'] : ['‘', '’'];
    const opening =
      previous === undefined || (previous !== left && /[\s\uFFFC([{—–“‘]/u.test(previous));
    corrections.push({ from: before.length - 1, to: before.length, text: opening ? left : right });
  }
  if (options.symbols && input === ')') {
    const match = /(?:^|[^\p{L}\p{N}])(?<symbol>\((?:c|r|tm)\))$/iu.exec(prefix);
    const symbol = match?.groups?.['symbol'];
    const replacement = symbol && symbols.get(symbol.toLowerCase());
    if (symbol && replacement) {
      corrections.push({
        from: prefix.length - symbol.length,
        to: prefix.length,
        text: replacement,
      });
    }
  }
  const formats: Op[] = [];
  if (boundary) {
    const match = /[^\s\uFFFC]+$/u.exec(prefix);
    const token = match?.[0] ?? '';
    const bare = /^[“‘"'([{]*([\p{L}\p{N}]+(?:[’'/][\p{L}\p{N}]+)*)(?:[.!?,;:…“”’"'\])}]+)?$/u.exec(
      token,
    );
    const word = bare?.[1];
    if (match && word) {
      const from = match.index + token.indexOf(word);
      const to = from + word.length;
      const lower = word.toLowerCase();
      let replacement = (options.symbols && fractions.get(word)) || word;
      if (options.words) {
        const found = words.get(lower);
        if (found) {
          replacement =
            word === word.toUpperCase()
              ? found.toUpperCase()
              : word === upperFirst(lower)
                ? upperFirst(found)
                : found;
        }
        if (/^i(?:[’'](?:m|d|ll|ve))?$/i.test(word)) replacement = upperFirst(lower);
      }
      if (options.capitals && sentenceStart(prefix.slice(0, from))) {
        replacement = upperFirst(replacement);
      }
      if (word !== replacement) corrections.push({ from, to, text: replacement });

      const suffix = options.ordinals ? ordinalSuffix(word) : undefined;
      if (
        suffix !== undefined &&
        !runsIn(paragraph, from + suffix, to).some((run) => run.marks.link || run.marks.deleted)
      ) {
        formats.push({
          type: 'formatText',
          paragraph: paragraph.id,
          from: from + suffix,
          to,
          marks: { script: 'super' },
        });
      }
    }
    if (options.dashes) {
      const dash = /[\p{L}\p{N}](?<left> *)--(?<right> *)[\p{L}\p{N}][^\s\uFFFC]*$/u.exec(prefix);
      if (dash) {
        const from = dash.index + dash[0].indexOf('--');
        corrections.push({
          from,
          to: from + 2,
          text: dash.groups?.['left'] || dash.groups?.['right'] ? '–' : '—',
        });
      }
    }
  }
  return correctionEdit(paragraph, place, after, before, chosen, corrections, formats);
}

type Correction = { from: number; to: number; text: string };

/** Change only the differing characters, keeping the marks on the unmodified text. */
function correctionEdit(
  paragraph: Paragraph,
  place: Place,
  after: Edit['selection'],
  before: string,
  chosen: Marks | undefined,
  corrections: Correction[],
  ops: Op[],
): Edit | undefined {
  const caret = { ...after.focus };
  for (const correction of corrections.toSorted((a, b) => b.from - a.from)) {
    let { from, to, text } = correction;
    for (const char of text) {
      if (from >= to || !before.startsWith(char, from)) break;
      from += char.length;
      text = text.slice(char.length);
    }
    for (const char of Array.from(text).toReversed()) {
      if (from >= to || !before.endsWith(char, to)) break;
      to -= char.length;
      text = text.slice(0, -char.length);
    }
    const marks =
      from >= place.at ? (chosen ?? marksAt(paragraph, place.at)) : marksAt(paragraph, from + 1);
    if (
      marks.link ||
      runsIn(paragraph, from, Math.min(to, place.at)).some(
        (run) => run.marks.deleted || run.marks.link,
      )
    )
      continue;
    if (from < to) ops.push({ type: 'deleteText', paragraph: paragraph.id, from, to });
    if (text) ops.push({ type: 'insertText', paragraph: paragraph.id, at: from, text, marks });
    if (caret.paragraph === paragraph.id) caret.at += text.length - (to - from);
  }
  return ops.length ? { ops, selection: caretAt(caret) } : undefined;
}

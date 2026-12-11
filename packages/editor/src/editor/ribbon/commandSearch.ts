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
const WORD_SYNONYMS: Record<string, string[]> = {
  'download as word document docx': ['docx', 'word', 'save as', 'export'],
  'download as pdf pdf': ['pdf', 'export pdf'],
  'new comment': ['comment', 'annotate'],
  'show changes': ['history', 'changes'],
  'clear all formatting': ['remove formatting'],
  'word count': ['count words'],
  'increase font size': ['grow font'],
  'decrease font size': ['shrink font'],
  undo: ['reverse'],
  redo: ['repeat'],
  copy: ['duplicate'],
  paste: ['insert clipboard'],
};
const WORD_POPULAR = ['find', 'replace', 'bold', 'print', 'new comment', 'link'];

/** Other words for commands, and the commands shown first of those that match equally well. */
export type Vocabulary = { synonyms: Record<string, string[]>; popular: Map<string, number> };

export function vocabulary(synonyms: Record<string, string[]>, popular: string[]): Vocabulary {
  return { synonyms, popular: new Map(popular.map((name, i) => [name, i])) };
}

/** Word's. */
export const WORD = vocabulary(WORD_SYNONYMS, WORD_POPULAR);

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
export function scoreAction(
  query: string,
  action: Action,
  vocab: Vocabulary = WORD,
): number | undefined {
  const typed = normalize(query);
  if (typed === '') return;
  const words = typed.split(' ');
  const own = matchScore(typed, words, action.label);
  const others = [...(vocab.synonyms[normalize(action.label)] ?? []), ...(action.keywords ?? [])]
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
export function rankActions(
  query: string,
  actions: Action[],
  most: number,
  vocab: Vocabulary = WORD,
): Action[] {
  const scored = actions.flatMap((action, order) => {
    const score = scoreAction(query, action, vocab);
    if (score === undefined) return [];
    const popular = vocab.popular.get(normalize(action.label)) ?? vocab.popular.size;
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

// English word forms from SCOWL (see public/dictionaries/SCOWL-license.txt).
import words from './english.txt?raw';
import type { Place } from '../model.ts';

const lexicon = new Set(words.trim().split('\n'));
const storageKey = 'usual-office-spelling-dictionary';
const normalize = (word: string) => word.toLowerCase().replaceAll('’', "'");
const added = new Set<string>();
try {
  const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(storageKey) ?? '[]');
  if (Array.isArray(saved)) for (const word of saved) if (typeof word === 'string') added.add(word);
} catch {
  /* The dictionary still works without local storage. */
}

export type SpellingWord = Place & { word: string };
export function acceptWord(word: string) {
  added.add(normalize(word));
  try {
    localStorage.setItem(storageKey, JSON.stringify([...added]));
  } catch {
    /* Session only. */
  }
}

export function markedWords(text: string, ignored: ReadonlySet<string>) {
  const result: { at: number; word: string }[] = [];
  for (const token of text.matchAll(/[\p{L}\p{M}\d_]+(?:['’][\p{L}\p{M}]+)*/gu)) {
    const word = token[0],
      lower = normalize(word);
    if (
      !/^[a-z]+(?:'[a-z]+)*$/.test(lower) ||
      lower.length < 2 ||
      word === word.toUpperCase() ||
      ignored.has(lower) ||
      added.has(lower) ||
      lexicon.has(lower) ||
      (lower.endsWith("'s") && lexicon.has(lower.slice(0, -2)))
    )
      continue;
    result.push({ at: token.index, word });
  }
  return result;
}

// Look up adjacent transpositions, missing, extra and mistyped letters in the bundled set.
// Preserve the case of the original word when accepting a correction.
export function suggestions(word: string) {
  const lower = normalize(word);
  if (lower.length > 48) return [];
  const hits = new Set<string>();
  const add = (s: string) => {
    if (s !== lower && lexicon.has(s)) hits.add(s);
  };
  for (let i = 0; i < lower.length - 1; i++)
    add(lower.slice(0, i) + lower[i + 1] + lower[i] + lower.slice(i + 2));
  for (let i = 0; i <= lower.length; i++) {
    const left = lower.slice(0, i),
      right = lower.slice(i);
    add(left + right.slice(1));
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      add(left + letter + right);
      if (right) add(left + letter + right.slice(1));
    }
  }
  return [...hits]
    .slice(0, 6)
    .map((s) => (/^[A-Z]/.test(word) ? s.charAt(0).toUpperCase() + s.slice(1) : s));
}

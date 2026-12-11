// English word forms from SCOWL (see packages/editor/assets/dictionaries/SCOWL-license.txt).
// Each line contains a frequency band (ranks 1, 2–3, 4–7, …) derived from
// Chromium's bundled zxcvbn English Wikipedia frequency list.
import common from './common-words.txt?raw';
import words from './english.txt?raw';

const lexicon = new Set(words.trim().split('\n'));
const frequencyBand = new Map(
  common
    .trim()
    .split('\n')
    .flatMap((line, band) => line.split(' ').map((word) => [word, band] as const)),
);
const storageKey = 'usual-office-spelling-dictionary';
export const normalizeWord = (word: string) => word.toLowerCase().replaceAll('’', "'");
// Shared by every editor on the page: the person's own dictionary, kept in this browser.
const added = new Set<string>();
try {
  const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(storageKey) ?? '[]');
  if (Array.isArray(saved)) for (const word of saved) if (typeof word === 'string') added.add(word);
} catch {
  /* The dictionary still works without local storage. */
}

export function acceptWord(word: string) {
  added.add(normalizeWord(word));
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
      lower = normalizeWord(word);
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
  const lower = normalizeWord(word);
  if (lower.length > 48) return [];
  const hits = new Map<string, number>();
  const add = (s: string, cost: number) => {
    if (s === lower || !lexicon.has(s)) return;
    const score = cost + (frequencyBand.get(s) ?? 15) * 0.025;
    hits.set(s, Math.min(score, hits.get(s) ?? Infinity));
  };
  for (let i = 0; i < lower.length - 1; i++)
    add(lower.slice(0, i) + lower[i + 1] + lower[i] + lower.slice(i + 2), 0.8);
  for (let i = 0; i <= lower.length; i++) {
    const left = lower.slice(0, i),
      right = lower.slice(i);
    add(left + right.slice(1), 1);
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      add(left + letter + right, 1);
      if (right) add(left + letter + right.slice(1), i === 0 ? 1.4 : 1.15);
    }
  }
  return [...hits]
    .toSorted((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([s]) => (/^[A-Z]/.test(word) ? s.charAt(0).toUpperCase() + s.slice(1) : s));
}

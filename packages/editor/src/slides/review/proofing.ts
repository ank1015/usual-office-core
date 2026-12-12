// Proofing for slide text (SLIDES-TEXT-002): the editor's speller (src/proofing) over each
// text item's lines, Editor Settings' spelling options, Hide Proofing Errors and the words
// ignored. The dictionary loads on first use.
import { useSyncExternalStore } from 'react';

import { preferencesOf, usePreference } from '../../host.tsx';
import { definePreference, type Preferences } from '../../preferences.ts';

type Dictionary = typeof import('../../proofing/spelling.ts');

export type Settings = {
  uppercase: boolean;
  numbers: boolean;
  addresses: boolean;
  repeated: boolean;
};

export const DEFAULTS: Settings = {
  uppercase: true,
  numbers: true,
  addresses: true,
  repeated: true,
};

type State = {
  hidden: boolean;
  settings: Settings;
  dictionary?: Dictionary | undefined;
  /** Counts changes, the words ignored among them. */
  version: number;
};

// Whether errors are hidden, and the settings: the person's, among the host's preferences.
type Kept = Pick<State, 'hidden' | 'settings'>;
const KEPT = definePreference<Kept>('slides-proofing', (kept) => {
  const saved = (kept && typeof kept === 'object' ? kept : {}) as Partial<Kept>;
  return { hidden: Boolean(saved.hidden), settings: { ...DEFAULTS, ...saved.settings } };
});
// The dictionary, loaded once for the page, and a count of changes. The words ignored once are
// kept by text box, which is one deck's.
let shared: Pick<State, 'dictionary' | 'version'> = { version: 0 };
const listeners = new Set<() => void>();
/** Words ignored once, by text target. */
const ignored = new Map<string, Set<string>>();

function set(next: Partial<Pick<State, 'dictionary'>>) {
  shared = { ...shared, ...next, version: shared.version + 1 };
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useProofing(): State {
  const kept = usePreference(KEPT);
  return { ...kept, ...useSyncExternalStore(subscribe, () => shared) };
}

export const proofing = (preferences: Preferences = preferencesOf()): State => ({
  ...KEPT.get(preferences),
  ...shared,
});
export const hideErrors = (hidden: boolean, preferences: Preferences = preferencesOf()) =>
  KEPT.set(preferences, { ...KEPT.get(preferences), hidden });
export const setSettings = (settings: Settings, preferences: Preferences = preferencesOf()) =>
  KEPT.set(preferences, { ...KEPT.get(preferences), settings });

let loading: Promise<void> | undefined;
/** Loads the dictionary once; the store changes when it is in. */
export function loadDictionary(): void {
  loading ??= import('../../proofing/spelling.ts').then(
    (dictionary) => set({ dictionary }),
    () => undefined,
  );
}

export function ignoreOnce(target: string, word: string): void {
  const words = ignored.get(target) ?? new Set();
  words.add(word.toLowerCase());
  ignored.set(target, words);
  set({});
}

const ADDRESS =
  /\b(?:https?:\/\/|www\.)\S+|\b[\w.+-]+@[\w-]+\.[\w.-]+|(?:[A-Za-z]:)?[\\/][\w\\/.-]+/g;
const WORD = /[\p{L}\p{M}\d_]+(?:['’][\p{L}\p{M}]+)*/gu;

/** The words marked in a text, by Editor Settings, at their UTF-16 offsets. */
export function marks(text: string, target: string): { at: number; word: string }[] {
  const { dictionary, settings } = proofing();
  if (!dictionary) return [];
  const skip = ignored.get(target) ?? new Set<string>();
  const clean = settings.addresses ? text.replace(ADDRESS, (m) => ' '.repeat(m.length)) : text;
  const out: { at: number; word: string }[] = [];
  let last = '';
  for (const token of clean.matchAll(WORD)) {
    const word = token[0];
    const at = token.index;
    const lower = word.toLowerCase();
    const repeated = settings.repeated && lower === last && /\p{L}/u.test(word);
    last = lower;
    if (skip.has(lower)) continue;
    if (repeated) {
      out.push({ at, word });
      continue;
    }
    if (/\d/.test(word)) {
      if (!settings.numbers && /\p{L}/u.test(word)) out.push({ at, word });
      continue;
    }
    const upper = word.length > 1 && word === word.toUpperCase();
    if (upper && settings.uppercase) continue;
    const checked = upper ? lower : word;
    if (dictionary.markedWords(checked, new Set()).length) out.push({ at, word });
  }
  return out;
}

/** A marked word's suggestions. */
export function suggestionsFor(word: string): string[] {
  return shared.dictionary?.suggestions(word) ?? [];
}

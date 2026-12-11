// Proofing for slide text (SLIDES-TEXT-002): the editor's speller (src/proofing) over each
// text item's lines, Editor Settings' spelling options, Hide Proofing Errors and the words
// ignored. The dictionary loads on first use.
import { useSyncExternalStore } from 'react';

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

// Shared by every editor on the page, as the stored settings are: they are the person's. The
// words ignored once are kept by text box, which is one deck's.
const KEY = 'usual-office-slides-proofing';
let state: State = { hidden: false, settings: DEFAULTS, version: 0 };
try {
  const saved = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as Partial<State>;
  if (saved)
    state = {
      hidden: Boolean(saved.hidden),
      settings: { ...DEFAULTS, ...saved.settings },
      version: 0,
    };
} catch {
  // The defaults.
}
const listeners = new Set<() => void>();
/** Words ignored once, by text target. */
const ignored = new Map<string, Set<string>>();

function set(next: Partial<State>) {
  state = { ...state, ...next, version: state.version + 1 };
  try {
    localStorage.setItem(KEY, JSON.stringify({ hidden: state.hidden, settings: state.settings }));
  } catch {
    // This session only.
  }
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useProofing(): State {
  return useSyncExternalStore(subscribe, () => state);
}

export const proofing = () => state;
export const hideErrors = (hidden: boolean) => set({ hidden });
export const setSettings = (settings: Settings) => set({ settings });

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
  const { dictionary, settings } = state;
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
  return state.dictionary?.suggestions(word) ?? [];
}

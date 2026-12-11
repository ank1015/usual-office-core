// What an editor keeps for the person between visits: settings, recent items, zoom, and what Copy
// holds for another editor. The host gives the store (`services.preferences`): the editor reaches
// for no storage of its own. Without one, an editor keeps them in memory while it is shown.

/** A host's store of the editor's preferences, by key. Synchronous: the editor reads them as it
 * draws. A store may be shared by every editor of a page, or of a person. */
export type Preferences = {
  get(key: string): string | undefined;
  /** Keeps `value` under `key`; `undefined` forgets it. A store that cannot keep it may drop it. */
  set(key: string, value: string | undefined): void;
};

/** Preferences held in memory: kept while the object lives. */
export function memoryPreferences(): Preferences {
  const values = new Map<string, string>();
  return {
    get: (key) => values.get(key),
    set: (key, value) => {
      if (value === undefined) values.delete(key);
      else values.set(key, value);
    },
  };
}

/** A preference kept as JSON, or `fallback` when it is absent or unreadable. */
export function readPreference<T>(preferences: Preferences, key: string, fallback: T): T {
  const raw = preferences.get(key);
  if (raw === undefined) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Keeps a preference as JSON. */
export function writePreference(preferences: Preferences, key: string, value: unknown): void {
  preferences.set(key, value === undefined ? undefined : JSON.stringify(value));
}

/** One preference: read once from a store and kept beside it, written back on `set`. Code
 * outside React passes `preferencesOf(editor)`; a component, `usePreferences()`. */
export type Preference<T> = {
  get(preferences: Preferences): T;
  set(preferences: Preferences, value: T): void;
  /** Calls `listener` when it is set in `preferences`; answers how to stop. */
  subscribe(preferences: Preferences, listener: () => void): () => void;
};

/**
 * A preference kept as JSON under `key`. `parse` makes its value from what was kept (`undefined`
 * when nothing was, or what was kept is not JSON), so a value kept by an older editor is checked.
 * Its value is read once per store and kept beside it: every editor given the same store sees
 * the same value, and editors given different stores never mix them.
 */
export function definePreference<T>(
  key: string,
  parse: (kept: unknown) => T,
  /** What is kept for a value, as JSON. Default: the value. */
  keep: (value: T) => unknown = (value) => value,
): Preference<T> {
  const values = new WeakMap<Preferences, T>();
  const listeners = new WeakMap<Preferences, Set<() => void>>();
  return {
    get(preferences) {
      if (values.has(preferences)) return values.get(preferences) as T;
      const value = parse(readPreference<unknown>(preferences, key, undefined));
      values.set(preferences, value);
      return value;
    },
    set(preferences, value) {
      values.set(preferences, value);
      writePreference(preferences, key, keep(value));
      for (const listener of listeners.get(preferences) ?? []) listener();
    },
    subscribe(preferences, listener) {
      const set = listeners.get(preferences) ?? new Set();
      listeners.set(preferences, set);
      set.add(listener);
      return () => set.delete(listener);
    },
  };
}

/** A list of the last strings used, newest first, at most `kept` long. */
export function recentList(key: string, kept: number) {
  const list = definePreference<readonly string[]>(key, (saved) =>
    Array.isArray(saved)
      ? saved.filter((v): v is string => typeof v === 'string').slice(0, kept)
      : [],
  );
  return Object.assign(list, {
    /** Puts `value` first in the list of `preferences`. */
    remember(preferences: Preferences, value: string) {
      list.set(
        preferences,
        [value, ...list.get(preferences).filter((v) => v !== value)].slice(0, kept),
      );
    },
  });
}

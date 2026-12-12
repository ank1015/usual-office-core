// The editor's preferences kept in the page's `localStorage`: a ready-made store a host may give
// (`services.preferences`), as the reference app does. The only part of the editor that touches
// `localStorage` (boundaries.json).

import type { Preferences } from '../preferences.ts';

export type LocalPreferencesOptions = {
  /** Put before every key, so the editor's keys keep apart from the host's. Default:
   * `usual-office.` */
  prefix?: string;
  /** Default: the page's `localStorage`. */
  storage?: Storage;
};

/** Preferences kept in `localStorage`, shared by every editor of the origin. Where storage is
 * unavailable or full, a value is kept in memory instead, for as long as the page is open. */
export function localPreferences(options: LocalPreferencesOptions = {}): Preferences {
  const prefix = options.prefix ?? 'usual-office.';
  const storage = (): Storage | undefined => {
    try {
      return options.storage ?? globalThis.localStorage;
    } catch {
      return undefined;
    }
  };
  const unkept = new Map<string, string | undefined>();
  return {
    get(key) {
      if (unkept.has(key)) return unkept.get(key);
      try {
        return storage()?.getItem(prefix + key) ?? undefined;
      } catch {
        return undefined;
      }
    },
    set(key, value) {
      try {
        const store = storage();
        if (!store) throw new Error('No storage');
        if (value === undefined) store.removeItem(prefix + key);
        else store.setItem(prefix + key, value);
        unkept.delete(key);
      } catch {
        unkept.set(key, value);
      }
    },
  };
}

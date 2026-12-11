import { useSyncExternalStore } from 'react';

import { preferencesOf, usePreferences } from '../host.tsx';
import { readPreference, writePreference, type Preferences } from '../preferences.ts';
import { useEditor } from './editor.tsx';

type ViewOptions = {
  gridlines: boolean;
  headings: boolean;
  formulaBar: boolean;
  pageBreaks: boolean;
};

const DEFAULTS: ViewOptions = {
  gridlines: true,
  headings: true,
  formulaBar: true,
  pageBreaks: false,
};

const HIDDEN_GRIDLINES = { ...DEFAULTS, gridlines: false };

// The person's, kept by workbook and sheet among the host's preferences; read once per store.
const views = new WeakMap<Preferences, Map<string, ViewOptions>>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function key(book: string | undefined, sheet: string) {
  return `sheet-view:${book ?? ''}:${sheet}`;
}

function read(preferences: Preferences, id: string, gridlines = true): ViewOptions {
  const kept = views.get(preferences) ?? new Map<string, ViewOptions>();
  views.set(preferences, kept);
  const current = kept.get(id);
  if (current) return current;
  const stored = readPreference<Partial<ViewOptions> | null>(preferences, id, null);
  if (stored && typeof stored === 'object') {
    const options = {
      gridlines: stored.gridlines !== false,
      headings: stored.headings !== false,
      formulaBar: stored.formulaBar !== false,
      pageBreaks: stored.pageBreaks === true,
    };
    kept.set(id, options);
    return options;
  }
  return gridlines ? DEFAULTS : HIDDEN_GRIDLINES;
}

export function setViewOptions(
  book: string | undefined,
  sheet: string,
  next: Partial<ViewOptions>,
  gridlines = true,
  preferences: Preferences = preferencesOf(),
) {
  const id = key(book, sheet);
  const options = { ...read(preferences, id, gridlines), ...next };
  views.get(preferences)?.set(id, options);
  writePreference(preferences, id, options);
  for (const listener of listeners) listener();
}

export function readViewOptions(
  book: string | undefined,
  sheet: string,
  gridlines = true,
  preferences: Preferences = preferencesOf(),
) {
  return read(preferences, key(book, sheet), gridlines);
}

export function useViewOptions(): ViewOptions {
  const { workbookId, sheet, view } = useEditor();
  const preferences = usePreferences();
  return useSyncExternalStore(subscribe, () =>
    readViewOptions(workbookId, sheet, view.layout.view?.gridlines, preferences),
  );
}

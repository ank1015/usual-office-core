import { useSyncExternalStore } from 'react';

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

const views = new Map<string, ViewOptions>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function key(book: string | undefined, sheet: string) {
  return `usual-office:sheet-view:${book ?? ''}:${sheet}`;
}

function read(id: string): ViewOptions {
  const current = views.get(id);
  if (current) return current;
  try {
    const stored: Partial<ViewOptions> | null = JSON.parse(localStorage.getItem(id) ?? 'null');
    if (stored) {
      const options = {
        gridlines: stored.gridlines !== false,
        headings: stored.headings !== false,
        formulaBar: stored.formulaBar !== false,
        pageBreaks: stored.pageBreaks === true,
      };
      views.set(id, options);
      return options;
    }
  } catch {
    // Preferences still work during this session.
  }
  return DEFAULTS;
}

export function setViewOptions(
  book: string | undefined,
  sheet: string,
  next: Partial<ViewOptions>,
) {
  const id = key(book, sheet);
  const options = { ...read(id), ...next };
  views.set(id, options);
  try {
    localStorage.setItem(id, JSON.stringify(options));
  } catch {
    // Preferences still work during this session.
  }
  for (const listener of listeners) listener();
}

export function useViewOptions(): ViewOptions {
  const { workbookId, sheet } = useEditor();
  return useSyncExternalStore(subscribe, () => read(key(workbookId, sheet)));
}

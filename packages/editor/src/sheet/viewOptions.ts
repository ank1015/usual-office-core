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

const HIDDEN_GRIDLINES = { ...DEFAULTS, gridlines: false };

// Shared by every editor on the page: kept by workbook and sheet, as they are saved.
const views = new Map<string, ViewOptions>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function key(book: string | undefined, sheet: string) {
  return `usual-office:sheet-view:${book ?? ''}:${sheet}`;
}

function read(id: string, gridlines = true): ViewOptions {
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
  return gridlines ? DEFAULTS : HIDDEN_GRIDLINES;
}

export function setViewOptions(
  book: string | undefined,
  sheet: string,
  next: Partial<ViewOptions>,
  gridlines = true,
) {
  const id = key(book, sheet);
  const options = { ...read(id, gridlines), ...next };
  views.set(id, options);
  try {
    localStorage.setItem(id, JSON.stringify(options));
  } catch {
    // Preferences still work during this session.
  }
  for (const listener of listeners) listener();
}

export function readViewOptions(book: string | undefined, sheet: string, gridlines = true) {
  return read(key(book, sheet), gridlines);
}

export function useViewOptions(): ViewOptions {
  const { workbookId, sheet, view } = useEditor();
  return useSyncExternalStore(subscribe, () =>
    readViewOptions(workbookId, sheet, view.layout.view?.gridlines),
  );
}

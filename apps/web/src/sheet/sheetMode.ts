// Editing or Viewing, as Excel for the web's mode menu at the tab row's end. While Viewing, the
// editor applies no change (`editor.tsx`), the grid opens no cell for typing, and the ribbon's
// commands are off. A new editor starts Editing.

import { useSyncExternalStore } from 'react';

export const SHEET_MODES = ['Editing', 'Viewing'] as const;
export type SheetMode = (typeof SHEET_MODES)[number];

let mode: SheetMode = 'Editing';
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function sheetMode(): SheetMode {
  return mode;
}

export function setSheetMode(next: SheetMode) {
  if (next === mode) return;
  mode = next;
  for (const listener of listeners) listener();
}

export function useSheetMode(): SheetMode {
  return useSyncExternalStore(subscribe, () => mode);
}

export function resetSheetMode() {
  setSheetMode('Editing');
}

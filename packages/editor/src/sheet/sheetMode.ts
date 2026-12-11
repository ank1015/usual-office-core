// Editing or Viewing, as Excel for the web's mode menu at the tab row's end. While Viewing, the
// editor applies no change (`editor.tsx`), the grid opens no cell for typing, and the ribbon's
// commands are off. A new editor starts Editing. Each editor has its own (`scope.ts`).

import { type InScope, perEditorStore, useSheetScope, useStore } from './scope.ts';

export const SHEET_MODES = ['Editing', 'Viewing'] as const;
export type SheetMode = (typeof SHEET_MODES)[number];

const modeOf = perEditorStore<SheetMode>(() => 'Editing');

export function sheetMode(at: InScope): SheetMode {
  return modeOf(at).get();
}

export function setSheetMode(at: InScope, next: SheetMode) {
  modeOf(at).set(next);
}

export function useSheetMode(): SheetMode {
  return useStore(modeOf(useSheetScope()));
}

export function resetSheetMode(at: InScope) {
  setSheetMode(at, 'Editing');
}

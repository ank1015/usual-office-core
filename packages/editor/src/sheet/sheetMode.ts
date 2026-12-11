// Editing or Viewing, as Excel for the web's mode menu at the tab row's end. While Viewing, the
// editor applies no change (`editor.tsx`), the grid opens no cell for typing, and the ribbon's
// commands are off. A new editor starts Editing. Each editor has its own (`scope.ts`).

import { useOptionalEditorHost } from '../host.tsx';
import { hostIn, type InScope, perEditorStore, useSheetScope, useStore } from './scope.ts';

export const SHEET_MODES = ['Editing', 'Viewing'] as const;
export type SheetMode = (typeof SHEET_MODES)[number];

const modeOf = perEditorStore<SheetMode>(() => 'Editing');

/** The modes the host allows (`WorkbookEditor`'s `mode`): Editing only where it lets people edit. */
export function sheetModesFor(at: InScope): readonly SheetMode[] {
  return (hostIn(at)?.mode ?? 'edit') === 'edit' ? SHEET_MODES : ['Viewing'];
}

export function sheetMode(at: InScope): SheetMode {
  const mode = modeOf(at).get();
  return sheetModesFor(at).includes(mode) ? mode : 'Viewing';
}

export function setSheetMode(at: InScope, next: SheetMode) {
  if (sheetModesFor(at).includes(next)) modeOf(at).set(next);
}

export function useSheetMode(): SheetMode {
  const mode = useStore(modeOf(useSheetScope()));
  return (useOptionalEditorHost()?.mode ?? 'edit') === 'edit' ? mode : 'Viewing';
}

export function resetSheetMode(at: InScope) {
  setSheetMode(at, 'Editing');
}

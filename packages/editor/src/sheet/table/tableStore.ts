// The option picker and editor for dropdown columns in existing workbooks.

import { type InScope, perEditorStore, useSheetScope, useStore } from '../scope.ts';

/** Where a popup opens: under a box, in window pixels. */
export type Anchor = { left: number; top: number; bottom: number };

export type TablePopup =
  | { kind: 'picker'; table: string; row: number; col: number; at: Anchor }
  | { kind: 'editDropdown'; table: string; column: number };

type State = { popup: TablePopup | undefined };

// Each editor's own (`scope.ts`).
const storeOf = perEditorStore<State>(() => ({ popup: undefined }));

export function openTablePopup(at: InScope, popup: TablePopup) {
  storeOf(at).set({ ...storeOf(at).get(), popup });
}

export function tablePopup(at: InScope) {
  return storeOf(at).get().popup;
}

export function closeTablePopup(at: InScope) {
  if (tablePopup(at) !== undefined) storeOf(at).set({ ...storeOf(at).get(), popup: undefined });
}

export function anchorOf(el: Element): Anchor {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, bottom: r.bottom };
}

export function useTableStore(): State {
  return useStore(storeOf(useSheetScope()));
}

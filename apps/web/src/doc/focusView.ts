// Focus (DOCS-TAB-008), as Word's: the document alone, without the header, ribbon, panes or status
// bar; still editable as the mode allows. The status bar's last button turns it on, its ✕ off.
// A sheet's Full Screen (SHEETS-CHROME-010) is the same state: it belongs to the workbook.

import { useSyncExternalStore } from 'react';

let focused = false;
const listeners = new Set<() => void>();

export function setFocusView(on: boolean) {
  if (focused === on) return;
  focused = on;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFocusView() {
  return useSyncExternalStore(subscribe, () => focused);
}

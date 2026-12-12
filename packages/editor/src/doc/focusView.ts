// Focus (DOCS-TAB-008), as Word's: the document alone, without the header, ribbon, panes or status
// bar; still editable as the mode allows. The status bar's last button turns it on, its ✕ off.
// A sheet's Full Screen (SHEETS-CHROME-010) is the same state: it belongs to the workbook, and so
// to its editor: each editor on a page has its own.

import { useSyncExternalStore } from 'react';

import { currentEditor, type EditorInstance, instanceOf, useEditorInstance } from '../host.tsx';

class FocusView {
  on = false;
  readonly listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly get = () => this.on;
}

function focusViewOf(editor: Pick<EditorInstance, 'instances'>): FocusView {
  return instanceOf(editor, FocusView, () => new FocusView());
}

/** Turns Focus on or off in `editor`: by default the one the person works in. */
export function setFocusView(on: boolean, editor: EditorInstance = currentEditor()) {
  const view = focusViewOf(editor);
  if (view.on === on) return;
  view.on = on;
  for (const listener of view.listeners) listener();
}

/** Whether this editor is in Focus. */
export function useFocusView() {
  const view = focusViewOf(useEditorInstance());
  return useSyncExternalStore(view.subscribe, view.get);
}

/** Turns Focus on or off in this editor. */
export function useSetFocusView(): (on: boolean) => void {
  const editor = useEditorInstance();
  return (on) => setFocusView(on, editor);
}

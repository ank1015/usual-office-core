// Full Screen (SHEETS-CHROME-010), as a document's Focus (DOCS-TAB-008) and with its state
// (doc/focusView.ts): the headers and cells alone, still working as ever. The ✕ at the top right,
// or Escape when it has nothing else to cancel, brings the rest of the editor back.

import { useEffect } from 'react';

import { setFocusView, useFocusView } from '../doc/focusView.ts';
import { FocusExit } from '../editor/FocusExit.tsx';
import { dismissible } from './clipboard.ts';
import { useEditor } from './editor.tsx';
import { inEditor, instanceIn, surfaceOf } from './scope.ts';
import { eventTarget } from '../shadow.ts';

/** Nothing, and draws nothing, outside Full Screen. */
export function FullScreenExit() {
  return useFocusView() ? <Exit /> : null;
}

function Exit() {
  const editor = useEditor();
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      // Another editor's Escape is its own.
      if (!inEditor(editor, e)) return;
      // Escape first cancels an edit, closes a menu or dialog, or hides the copied cells' border.
      if (editor.edit.get() !== undefined || dismissible(editor)) return;
      if (
        surfaceOf(editor).querySelector(
          'dialog[open], :popover-open, [role="dialog"]:not([popover])',
        )
      )
        return;
      const target = eventTarget(e);
      if (
        target instanceof HTMLElement &&
        target !== editor.cellInput.current &&
        (target.isContentEditable || target.matches('input, textarea, select'))
      )
        return;
      setFocusView(false, instanceIn(editor));
      editor.focusGrid();
    }
    // Before the cells' own keys, which take every Escape.
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [editor]);
  return <FocusExit label="Exit Full Screen" focus={editor.focusGrid} />;
}

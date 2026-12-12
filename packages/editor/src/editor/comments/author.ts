// The person working in an editor, as comments, notes and tracked changes name them: the author
// of the editor's open workbook (`Session.author`), which the host gives and may keep.
import { useCallback, useSyncExternalStore } from 'react';

import { currentEditor, type EditorInstance, useEditorInstance } from '../../host.tsx';

const NOBODY = 'You';

/** The name of the person working in `editor`: by default, the one the person works in. */
export function currentAuthor(editor: EditorInstance = currentEditor()): string {
  return editor.session?.author.name?.trim() || NOBODY;
}

/** The name of the person working in this editor, drawn again when it changes. */
export function useAuthorName(): string {
  const editor = useEditorInstance();
  const subscribe = useCallback(
    (listener: () => void) => editor.session?.on('author', listener) ?? (() => undefined),
    [editor],
  );
  return useSyncExternalStore(subscribe, () => currentAuthor(editor));
}

/** Names the person working in `editor` anew (File › Options): for their later work there, and
 * for others. Their host may keep it. */
export function setAuthor(name: string, editor: EditorInstance = currentEditor()) {
  editor.session?.setAuthorName(name.trim().slice(0, 100) || NOBODY);
}

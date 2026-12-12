// `useEditor()`: the editor a component is shown in, as its host holds it (`WorkbookEditorHandle`),
// for an extension's panel or anything else the editor draws: its commands, selection, events
// and export.

import { createContext, useContext } from 'react';

import type { WorkbookEditorHandle } from './WorkbookEditor.tsx';

export const HandleContext = createContext<WorkbookEditorHandle | null>(null);

/** The editor this component is shown in. Throws outside any `WorkbookEditor`. */
export function useEditor(): WorkbookEditorHandle {
  const handle = useContext(HandleContext);
  if (!handle) throw new Error('useEditor() is for components shown inside a WorkbookEditor.');
  return handle;
}

import { createContext, useContext } from 'react';

import type { Editor } from './editor.tsx';

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (editor === null) throw new Error('useEditor is for the spreadsheet editor only.');
  return editor;
}

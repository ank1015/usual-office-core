import { createContext, useContext } from 'react';

// Controls which only return the keyboard to the document do not consume edit history.
export const EditorFocus = createContext<() => void>(() => undefined);
export const useEditorFocus = () => useContext(EditorFocus);

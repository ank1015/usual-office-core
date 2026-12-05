// The open file, as the editor's page knows it: what the File menu and the print view show of
// it (its name, when it was made and changed, whether it is saved). The editor itself knows
// only the workbook.

import { createContext, useContext } from 'react';

export type FileInfo = {
  id: string;
  name: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  updatedAt: number;
  /** "All changes saved", "Saving…" or "Not saved". */
  status: string;
  /** Renames the file, as typing a name in the top bar does. */
  rename: (name: string) => void;
  /** The workbook's file as it is now (not as of the render that gave this). */
  current: () => string;
};

export const FileInfoContext = createContext<FileInfo | undefined>(undefined);

export function useFileInfo(): FileInfo | undefined {
  return useContext(FileInfoContext);
}

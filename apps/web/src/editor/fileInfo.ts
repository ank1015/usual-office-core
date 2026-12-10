// The open file, as the editor's page knows it: what the File menu and the print view show of
// it (its name, when it was made and changed, whether it is saved). The editor itself knows
// only the model.

import { createContext, useContext } from 'react';

export type FileInfo = {
  id: string;
  book: string;
  bookName: string;
  docs: import('../storage.ts').FileRecord[];
  flush: () => Promise<void>;
  history: import('../storage.ts').HistoryEntry[];
  name: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  updatedAt: number;
  /** "Saved to this device", "Saving…" or "Not saved". */
  status: string;
  /** Renames the file, as typing a name in the top bar does. */
  rename: (name: string) => void;
  versionHistory?: () => void;
  sheetExport?: { excel: () => void; csv: () => void; print: () => void };
  /** A canvas tab's File › Export › This Canvas and Print (CANVAS-IO-003, -009). */
  canvasExport?: {
    open: (format: 'png' | 'jpg' | 'svg' | 'pdf' | 'html') => void;
    print: () => void;
  };
  /** A slides tab's File › Export › This Presentation and Print (SLIDES-TAB-005). */
  slidesExport?: {
    pptx: () => void;
    pdf: () => void;
    images: () => void;
    print: (layout?: 'slides' | 'notes' | 'handouts') => void;
  };
  saveNow: () => void;
  editName: () => void;
  remove: () => Promise<void>;
  /** The model's file as it is now (not as of the render that gave this). */
  current: () => string;
};

export const FileInfoContext = createContext<FileInfo | undefined>(undefined);

export function useFileInfo(): FileInfo | undefined {
  return useContext(FileInfoContext);
}

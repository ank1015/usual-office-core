// The open file, as the editor's page knows it: what the File menu and the print view show of
// it (its name, when it was made and changed, whether it is saved). The editor itself knows
// only the model.

import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { HistoryEntry } from '@usual-office/session/indexeddb';

export type SaveState = 'saved' | 'saving' | 'failed';

/** Volatile file metadata subscribed only by the header badge, File Info card, and Show Changes. */
export type FileStatusSnapshot = {
  status: string;
  state: SaveState;
  nameFailed: boolean;
  updatedAt: number;
  history: HistoryEntry[];
};

// Shared by every editor on the page: keyed by tab, whose saves the page's one copy of its
// workbook makes (`acquire`), whichever editors show it.
const statuses = new Map<string, FileStatusSnapshot>();
const statusListeners = new Map<string, Set<() => void>>();

export function publishFileStatus(id: string, next: FileStatusSnapshot): void {
  const prev = statuses.get(id);
  if (
    prev !== undefined &&
    prev.status === next.status &&
    prev.state === next.state &&
    prev.nameFailed === next.nameFailed &&
    prev.updatedAt === next.updatedAt &&
    prev.history === next.history
  )
    return;
  statuses.set(id, next);
  const listeners = statusListeners.get(id);
  if (listeners) for (const fn of listeners) fn();
}

export function getFileStatus(id: string | undefined): FileStatusSnapshot | undefined {
  return id === undefined ? undefined : statuses.get(id);
}

const noopUnsubscribe = () => undefined;

export function useFileStatus(id: string | undefined): FileStatusSnapshot | undefined {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (id === undefined) return noopUnsubscribe;
      let set = statusListeners.get(id);
      if (!set) statusListeners.set(id, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) statusListeners.delete(id);
      };
    },
    [id],
  );
  const getSnapshot = useCallback(() => getFileStatus(id), [id]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

export type FileInfo = {
  id: string;
  book: string;
  bookName: string;
  docs: import('@usual-office/session/indexeddb').FileRecord[];
  flush: () => Promise<void>;
  history: import('@usual-office/session/indexeddb').HistoryEntry[];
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

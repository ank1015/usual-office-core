// Where the open file is, for Show Changes and Version History: only in this browser, or on a
// server (its ID there, and the session that syncs it, which says when the room placed changes
// and whether it may only be viewed). Set by `ChangesHost`, in the editor; kept outside React, as
// the panes' other stores are, because the panes are rendered by the task pane host.

import { useSyncExternalStore } from 'react';

import type { Sync } from '../../sync/session.ts';

export type OpenFile = {
  /** The file's ID in this browser. */
  fileId: string;
  /** Its ID on the server; undefined for a file only in this browser. */
  serverId: string | undefined;
  sync: Sync | undefined;
};

let open: OpenFile | undefined;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The file is open (`ChangesHost`); returns what closes it. */
export function setOpenFile(file: OpenFile): () => void {
  open = file;
  emit();
  return () => {
    if (open !== file) return;
    open = undefined;
    emit();
  };
}

export const openFile = (): OpenFile | undefined => open;

export function useOpenFile(): OpenFile | undefined {
  return useSyncExternalStore(subscribe, () => open);
}

const ALONE = () => () => undefined;

/** Whether the open file may only be looked at: shared with this person to view. */
export function useViewOnly(): boolean {
  const sync = useOpenFile()?.sync;
  return useSyncExternalStore(sync?.subscribe ?? ALONE, () => sync?.state.readOnly === true);
}

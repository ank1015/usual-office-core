// Version History, kept on this device: earlier states of the workbook, in IndexedDB
// (`storage.ts`, which also limits how many are kept). A version is a saved copy of the
// workbook as it was before a change: as it opened, when it is first changed; then, while it
// is edited, at most one every few minutes; before a version is restored; and whenever asked
// (Save a version). The workbook as it is now is the file's own saved copy and the changes
// after it. Which version is being looked at is kept outside React, as `panels.ts` is.

import { useEffect, useRef, useSyncExternalStore } from 'react';

import { addVersion } from '../../storage.ts';

/** How long editing goes on before another version is kept. */
export const VERSION_INTERVAL_MS = 5 * 60_000;

export type ViewedVersion = { id: string; at: number; content: string };

type State = {
  /** The earlier version shown in the grid, read-only; `undefined` for the workbook itself. */
  viewing: ViewedVersion | undefined;
  /** Counts the versions kept: Version History lists them again when it changes. */
  kept: number;
};

let state: State = { viewing: undefined, kept: 0 };
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useVersions(): State {
  return useSyncExternalStore(subscribe, () => state);
}

export function viewVersion(version: ViewedVersion) {
  set({ viewing: version });
}

/** Back to the workbook itself. */
export function stopViewing() {
  if (state.viewing !== undefined) set({ viewing: undefined });
}

function keptOne() {
  set({ kept: state.kept + 1 });
}

/** Keeps a version of the workbook now; resolves to whether there was anything new to keep. */
export async function keepVersion(fileId: string, content: string): Promise<boolean> {
  const added = await addVersion(fileId, content);
  if (added !== undefined) keptOne();
  return added !== undefined;
}

export type VersionRecorder = {
  /** Before a change: whether it is time to keep the version before it. */
  due: () => boolean;
  /**
   * A change was made, and `before` is the workbook's file before it. Gives what keeps it as a
   * version, to call once the change is saved.
   */
  keep: (before: string) => () => void;
  /** A change was saved: the workbook as it is now was, as of now. */
  saved: () => void;
  /** The next change keeps the version before it, whenever the last was kept. */
  keepNext: () => void;
};

/**
 * Keeps the versions of an open file as it is edited. `openedAt` is when the file as it opened
 * was last changed.
 */
export function useVersionRecorder(
  fileId: string,
  openedAt: number,
  report: (cause: unknown) => void,
): VersionRecorder {
  // When the workbook as it is was saved: the time of the version a change replaces.
  const previous = useRef(openedAt);
  // When a version was last kept: never, so the first change keeps the opened workbook.
  const lastKept = useRef(-Infinity);
  const latestReport = useRef(report);
  useEffect(() => {
    latestReport.current = report;
  });
  // Leaving the editor stops looking at a version.
  useEffect(() => stopViewing, []);

  return {
    due: () => Date.now() - lastKept.current >= VERSION_INTERVAL_MS,
    keep: (before) => {
      lastKept.current = Date.now();
      const at = previous.current;
      return () =>
        void addVersion(fileId, before, at).then(
          (added) => {
            if (added !== undefined) keptOne();
          },
          (cause: unknown) => latestReport.current(cause),
        );
    },
    saved: () => {
      previous.current = Date.now();
    },
    keepNext: () => {
      lastKept.current = -Infinity;
    },
  };
}

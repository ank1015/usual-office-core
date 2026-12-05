// Runtime error state reported by sandboxed sheet components, kept outside React so the
// component frame and the Component Editor task pane stay in sync.

import { useSyncExternalStore } from 'react';

const errors = new Map<string, string>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, string> = new Map();

function emit() {
  snapshot = new Map(errors);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setComponentError(id: string, message: string | undefined) {
  if (message === undefined) {
    if (!errors.delete(id)) return;
  } else {
    if (errors.get(id) === message) return;
    errors.set(id, message);
  }
  emit();
}

export function useComponentError(id: string): string | undefined {
  return useSyncExternalStore(subscribe, () => snapshot).get(id);
}

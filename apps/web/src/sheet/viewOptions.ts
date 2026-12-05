// How this person views the workbook, not what the file holds (like the zoom): whether the
// gridlines show. Excel keeps it on its View tab, which the editor leaves out; the search box
// finds it. Kept outside React so that the search's commands and the editor's page share it.

import { useSyncExternalStore } from 'react';

type ViewOptions = { gridlines: boolean };

const DEFAULTS: ViewOptions = { gridlines: true };
let options = DEFAULTS;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function viewOptions(): ViewOptions {
  return options;
}

export function setViewOptions(next: Partial<ViewOptions>) {
  options = { ...options, ...next };
  for (const listener of listeners) listener();
}

/** As a workbook opens: gridlines shown. */
export function resetViewOptions() {
  options = DEFAULTS;
}

export function useViewOptions(): ViewOptions {
  return useSyncExternalStore(subscribe, () => options);
}

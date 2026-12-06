// The ribbon's commands, as its search finds them, and which tab is shown. Every control made
// with the building blocks (`controls.tsx`) registers itself here while mounted: every tab's
// controls are mounted (the tabs not shown are hidden), so the search finds them all. Kept
// outside React, as `panels.ts` is, so that the search box, outside the ribbon, reads them.

import { useSyncExternalStore } from 'react';

import type { IconRef } from './Icon.tsx';
import type { MenuEntry } from './menu.tsx';

export type Command = {
  /** The tab it is on, and its group there. */
  tab: string;
  group: string;
  label: string;
  icon?: IconRef | undefined;
  shortcut?: string | undefined;
  keywords?: string[] | undefined;
  disabled?: boolean | undefined;
  /** What it does: a button's click, a split button's main part. */
  run?: (() => void) | undefined;
  /** Its menu's items, which the search lists too. */
  entries?: (() => MenuEntry[]) | undefined;
  /** Opens its dropdown (a gallery, a colour grid), for a control with nothing to run. */
  open?: (() => void) | undefined;
  /**
   * Not on a ribbon tab (the File menu's, Excel's View tab's): run where it is, without
   * showing a tab. `tab` then says only where Excel has it.
   */
  offRibbon?: boolean | undefined;
  /** For a menu that is not on a tab (File): its items are found as the menu's, not under it. */
  menuOnly?: boolean | undefined;
};

const commands = new Map<symbol, () => Command | Command[]>();

/**
 * Registers a command while its control is mounted: `read` gives it as of the last render. It
 * may give several (the commands that are on no tab register together).
 */
export function registerCommand(read: () => Command | Command[]): () => void {
  const key = Symbol();
  commands.set(key, read);
  return () => commands.delete(key);
}

/** Every command registered, in the order their controls were mounted. */
export function allCommands(): Command[] {
  return Array.from(commands.values(), (read) => read()).flat();
}

// The tab shown, and whether the ribbon is collapsed.
export type RibbonDisplay = 'always' | 'tabs' | 'auto';
type TabState = { tab: string; collapsed: boolean; display: RibbonDisplay };
let tabState: TabState = { tab: 'Home', collapsed: false, display: 'always' };
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setRibbonTab(next: Partial<TabState>) {
  tabState = { ...tabState, ...next };
  for (const listener of listeners) listener();
}

export function useRibbonTab(): TabState {
  return useSyncExternalStore(subscribe, () => tabState);
}

/** Back to Home and shown: a new editor starts as Excel opens a workbook. */
export function resetRibbonTab() {
  tabState = { tab: 'Home', collapsed: false, display: 'always' };
}

// Whether the search box is open. The tabs not shown are not drawn again as the editor changes
// (see `WorkbookRibbon.tsx`): while the search is open they are, so that it finds each command
// as it is now (enabled or not, checked or not).
let searching = false;
const searchListeners = new Set<() => void>();

function subscribeSearching(listener: () => void) {
  searchListeners.add(listener);
  return () => searchListeners.delete(listener);
}

export function setSearching(open: boolean) {
  if (searching === open) return;
  searching = open;
  for (const listener of searchListeners) listener();
}

export function useSearching(): boolean {
  return useSyncExternalStore(subscribeSearching, () => searching);
}

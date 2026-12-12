// The ribbon's commands, as its search finds them, and which tab is shown. Every control made
// with the building blocks (`controls.tsx`) registers itself here while mounted: every tab's
// controls are mounted (the tabs not shown are hidden), so the search finds them all. Kept
// outside React, as `panels.ts` is, so that the search box, outside the ribbon, reads them; each
// editor on a page has its own.

import { useSyncExternalStore } from 'react';

import { currentEditor, type EditorInstance, instanceOf, useEditorInstance } from '../../host.tsx';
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

// The tab shown, and whether the ribbon is collapsed.
type TabState = { tab: string; collapsed: boolean };

/** One editor's ribbon (`ribbonOf`): its commands, its tab and its search. Each editor on a page
 * has its own, so one's search finds only its own commands. */
class Ribbon {
  readonly commands = new Map<symbol, () => Command | Command[]>();
  tab: TabState = { tab: 'Home', collapsed: false };
  readonly tabListeners = new Set<() => void>();
  searching = false;
  readonly searchListeners = new Set<() => void>();
  readonly subscribeTab = (listener: () => void) => {
    this.tabListeners.add(listener);
    return () => {
      this.tabListeners.delete(listener);
    };
  };
  readonly subscribeSearching = (listener: () => void) => {
    this.searchListeners.add(listener);
    return () => {
      this.searchListeners.delete(listener);
    };
  };
  readonly getTab = () => this.tab;
  readonly getSearching = () => this.searching;
}

function ribbonOf(editor: Pick<EditorInstance, 'instances'>): Ribbon {
  return instanceOf(editor, Ribbon, () => new Ribbon());
}

// Each function below acts in `editor`: by default the one the person works in (a command), and
// as given by a part that has its editor (`useEditorInstance`).

/**
 * Registers a command while its control is mounted: `read` gives it as of the last render. It
 * may give several (the commands that are on no tab register together).
 */
export function registerCommand(
  read: () => Command | Command[],
  editor: EditorInstance = currentEditor(),
): () => void {
  const { commands } = ribbonOf(editor);
  const key = Symbol();
  commands.set(key, read);
  return () => commands.delete(key);
}

/** Every command registered in `editor`, in the order their controls were mounted. */
export function allCommands(editor: EditorInstance = currentEditor()): Command[] {
  return Array.from(ribbonOf(editor).commands.values(), (read) => read()).flat();
}

export function setRibbonTab(next: Partial<TabState>, editor: EditorInstance = currentEditor()) {
  const ribbon = ribbonOf(editor);
  ribbon.tab = { ...ribbon.tab, ...next };
  for (const listener of ribbon.tabListeners) listener();
}

/** This editor's ribbon tab. */
export function useRibbonTab(): TabState {
  const ribbon = ribbonOf(useEditorInstance());
  return useSyncExternalStore(ribbon.subscribeTab, ribbon.getTab);
}

/** Back to Home and shown: a new editor starts as Excel opens a model. */
export function resetRibbonTab(editor: EditorInstance = currentEditor()) {
  ribbonOf(editor).tab = { tab: 'Home', collapsed: false };
}

export function setSearching(open: boolean, editor: EditorInstance = currentEditor()) {
  const ribbon = ribbonOf(editor);
  if (ribbon.searching === open) return;
  ribbon.searching = open;
  for (const listener of ribbon.searchListeners) listener();
}

/** Whether this editor's ribbon search is open. */
export function useSearching(): boolean {
  const ribbon = ribbonOf(useEditorInstance());
  return useSyncExternalStore(ribbon.subscribeSearching, ribbon.getSearching);
}

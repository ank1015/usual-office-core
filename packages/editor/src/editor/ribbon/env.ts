import { createContext, useContext } from 'react';

/** What differs between the Docs ribbon and a sheet's, for the controls they share. */
export type RibbonEnv = {
  shortcutForLabel?: ((label: string) => string | undefined) | undefined;
  displayChord?: ((chord: string) => string) | undefined;
  /** Word's menus: a letter moves to the next item it starts, and an item with a shortcut has a tooltip. */
  wordMenus?: boolean | undefined;
  undo?: (() => void) | undefined;
  redo?: (() => void) | undefined;
  /** The keymap's version: the controls are drawn again when it changes. */
  keys?: number | undefined;
};

export const RibbonEnvContext = createContext<RibbonEnv>({
  wordMenus: true,
});

export const useRibbonEnv = () => useContext(RibbonEnvContext);

import { createContext, useContext } from 'react';

export type RibbonEnv = {
  iconPrefix: string;
  shortcutForLabel?: ((label: string) => string | undefined) | undefined;
  displayChord?: ((chord: string) => string) | undefined;
  dialogAction: string;
  dialogClass: string;
  dialogButtonsClass: string;
  dialogError?: { message: string } | undefined;
  onDialogUnmount?: (() => void) | undefined;
  undo?: (() => void) | undefined;
  redo?: (() => void) | undefined;
};

export const RibbonEnvContext = createContext<RibbonEnv>({
  iconPrefix: '/ribbon',
  dialogAction: 'OK',
  dialogClass: 'editor-dialog',
  dialogButtonsClass: 'editor-dialog-buttons',
});

export const useRibbonEnv = () => useContext(RibbonEnvContext);

import { createContext } from 'react';
import type { SheetVersion } from '@usual-office/session/indexeddb';

export const VersionContext = createContext<{
  viewing: SheetVersion | undefined;
  view: (v: SheetVersion | undefined) => void;
}>({ viewing: undefined, view: () => {} });

import { createContext } from 'react';
import type { Version as SheetVersion } from '../../workbook/versions.ts';

export const VersionContext = createContext<{
  viewing: SheetVersion | undefined;
  view: (v: SheetVersion | undefined) => void;
}>({ viewing: undefined, view: () => {} });

import { createContext } from 'react';

/**
 * Whether the current ribbon tab panel is active (shown or being searched for commands).
 * Defaults to `true` outside a ribbon tab panel. Hidden ribbon tabs receive `false` so
 * store hooks (`useDocView`, `useDeckVersion`, `useView`) skip updates while hidden.
 */
export const TabActiveContext = createContext(true);

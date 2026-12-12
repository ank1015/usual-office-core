// An item of the grid's right-click menu. Each feature makes its own, in its own file.

import type { IconRef } from '../../editor/ribbon/Icon.tsx';

export type MenuEntry =
  | {
      label: string;
      icon?: IconRef;
      /** Without it, the item is shown disabled: a later change makes it work. */
      run?: () => void;
      disabled?: boolean;
      shortcut?: string;
      /** A submenu marker (▸): the item opens more items. */
      submenu?: MenuEntry[];
    }
  | 'divider';

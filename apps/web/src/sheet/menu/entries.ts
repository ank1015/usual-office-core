// An item of the grid's right-click menu. Each feature makes its own, in its own file.

export type MenuEntry =
  | {
      label: string;
      icon?: string;
      /** Without it, the item is shown disabled: a later change makes it work. */
      run?: () => void;
      shortcut?: string;
      /** A submenu marker (▸): the item opens more items. */
      submenu?: MenuEntry[];
    }
  | 'divider';

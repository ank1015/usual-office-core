// A context menu at the pointer (DOCS-MENU-002): the app's menu, anchored at a point.
import { useState, type ReactNode } from 'react';

import { Dropdown, MenuEntries, useDropdown, type MenuEntry } from '../../editor/ribbon/menu.tsx';

export function useContextMenu(): {
  open: (at: { clientX: number; clientY: number }, entries: MenuEntry[]) => void;
  element: ReactNode;
} {
  const dropdown = useDropdown();
  const [entries, setEntries] = useState<MenuEntry[]>([]);
  return {
    open: (at, next) => {
      setEntries(next);
      const point = { x: at.clientX, y: at.clientY };
      dropdown.show({ getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) });
    },
    element: (
      <Dropdown state={dropdown} label="Context menu" className="cv-menu">
        {() => <MenuEntries entries={entries} />}
      </Dropdown>
    ),
  };
}

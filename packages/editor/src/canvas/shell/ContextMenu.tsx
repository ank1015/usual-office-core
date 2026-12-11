// A context menu at the pointer (DOCS-MENU-002): the app's menu, anchored at a point. It opens
// below and right of the pointer, flipped above or left of it when it does not fit there, and
// moved up when it fits neither way; only a menu taller than the window scrolls.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { Dropdown, MenuEntries, useDropdown, type MenuEntry } from '../../editor/ribbon/menu.tsx';

/** How far a menu keeps from the window's edges. */
const EDGE = 4;

/** Places a menu at a point so that all of it shows. */
export function placeAt(menu: HTMLElement, point: { x: number; y: number }): void {
  menu.style.maxHeight = '';
  const { width, height: full } = menu.getBoundingClientRect();
  const height = Math.min(full, innerHeight - 2 * EDGE);
  if (height < full) menu.style.maxHeight = `${height}px`;
  const left = point.x + width + EDGE <= innerWidth ? point.x : Math.max(EDGE, point.x - width);
  const top =
    point.y + height + EDGE <= innerHeight
      ? point.y
      : point.y - height >= EDGE
        ? point.y - height
        : Math.max(EDGE, innerHeight - height - EDGE);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.dataset['side'] = top < point.y ? 'top' : 'bottom';
}

export function useContextMenu(): {
  open: (at: { clientX: number; clientY: number }, entries: MenuEntry[]) => void;
  element: ReactNode;
} {
  const dropdown = useDropdown();
  const [entries, setEntries] = useState<MenuEntry[]>([]);
  const point = useRef({ x: 0, y: 0 });
  // After the dropdown placed itself under the point.
  useLayoutEffect(() => {
    const menu = dropdown.ref.current;
    // Again when the entries change while it is open: its size changed.
    if (dropdown.open && menu && entries.length > 0) placeAt(menu, point.current);
  }, [dropdown.open, dropdown.ref, entries]);
  return {
    open: (at, next) => {
      setEntries(next);
      point.current = { x: at.clientX, y: at.clientY };
      const { x, y } = point.current;
      dropdown.show({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
    },
    element: (
      <Dropdown state={dropdown} label="Context menu" className="cv-menu">
        {() => <MenuEntries entries={entries} />}
      </Dropdown>
    ),
  };
}

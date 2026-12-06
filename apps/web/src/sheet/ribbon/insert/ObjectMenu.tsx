// A right-click menu for an object on the sheet (a shape, a picture, a slicer, a PivotTable),
// in Excel's menu style, opened at the pointer.

import { type ReactNode, type SyntheticEvent, useRef } from 'react';
import { createPortal } from 'react-dom';

import { Dropdown, type MenuEntry, MenuEntries, useDropdown } from '../menu.tsx';

export function useObjectMenu() {
  const state = useDropdown();
  // What the menu is placed under: a point, moved to the pointer when it opens. Outside the
  // object, which may be turned: in the page, it is where the pointer is.
  const anchor = useRef<HTMLSpanElement>(null);
  return {
    state,
    anchor,
    open: (x: number, y: number) => {
      const el = anchor.current;
      if (el === null) return;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      state.show(el);
    },
  };
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

/**
 * Keeps a menu's pointer and keys from the object it is drawn in: React passes them up its tree,
 * and the object would take them as a drag or a press on itself.
 */
export function Apart({ children }: { children: ReactNode }) {
  return (
    <span
      className="insert-apart"
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onKeyDown={stop}
    >
      {children}
    </span>
  );
}

export function ObjectMenu({
  menu,
  label,
  entries,
  toolbar,
}: {
  menu: ReturnType<typeof useObjectMenu>;
  label: string;
  entries: () => MenuEntry[];
  toolbar?: ReactNode;
}) {
  return (
    <Apart>
      {createPortal(<span ref={menu.anchor} className="insert-menu-anchor" />, document.body)}
      <Dropdown
        state={menu.state}
        label={label}
        className={toolbar ? 'x-menu-with-toolbar' : undefined}
      >
        {() =>
          toolbar ? (
            <>
              {toolbar}
              <div className="x-object-menu-items">
                <MenuEntries entries={entries()} />
              </div>
            </>
          ) : (
            <MenuEntries entries={entries()} />
          )
        }
      </Dropdown>
    </Apart>
  );
}

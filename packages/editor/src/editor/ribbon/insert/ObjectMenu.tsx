import { type ReactNode, type SyntheticEvent, useEffect } from 'react';
import { createPortal } from 'react-dom';

import { useEditorInstance } from '../../../host.tsx';
import { Dropdown, type MenuEntry, MenuEntries, useDropdown } from '../menu.tsx';
import { eventElement, listenInShadow } from '../../../shadow.ts';

export function useObjectMenu() {
  const state = useDropdown();
  const { open, ref } = state;
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (eventElement(event)?.closest('[popover]:popover-open')) return;
      ref.current?.hidePopover();
    };
    document.addEventListener('scroll', dismiss, true);
    const unlisten = listenInShadow(ref.current, 'scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      unlisten();
      document.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open, ref]);
  return {
    state,
    open: (x: number, y: number) => {
      state.show({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
      if (open) state.place();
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
  toolbar?: ReactNode;
  entries: () => MenuEntry[];
}) {
  const editor = useEditorInstance();
  if (!menu.state.open) return null;
  return createPortal(
    <Apart>
      <Dropdown state={menu.state} label={label}>
        {() => (
          <>
            <MenuEntries entries={entries()} />
            {toolbar}
          </>
        )}
      </Dropdown>
    </Apart>,
    // In this editor's frame, not another's on the page.
    editor.root.current?.querySelector('.editor') ?? document.body,
  );
}

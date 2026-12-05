import type { SheetKind } from '@usual-office/core';
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { TabDots } from '../presence/TabDots.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { SheetIcon } from '../SheetIcon.tsx';
import { TabMenu, type TabMenuTarget } from './TabMenu.tsx';

/** Each kind's icon, on its tab and in the Add menu. */
export const TAB_ICONS: Record<SheetKind, string> = {
  sheet: 'page:sheet',
  html: 'page:page',
  doc: 'page:doc',
};

type Props = {
  onDelete: (id: string) => void;
};

/** How far the pointer moves, in pixels, before pressing a tab becomes dragging it. */
const DRAG_START = 5;
/** The caret's width, from the tab's right edge: a click there opens the tab's menu. */
const CARET_ZONE = 24;

function selectName(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

// Asks the tabs to rename the open sheet in its tab, as Home's Format › Rename Sheet… does.
let renameListener: (() => void) | undefined;

export function renameActiveSheet() {
  renameListener?.();
}

type Slot = { id: string; at: number; x: number };
type Drag = { id: string; pointer: number; x: number; moved: boolean; slot?: Slot };

export function SheetTabs({ onDelete }: Props) {
  const editor = useEditor();
  const { sheets, sheet: active, focusGrid } = editor;
  const shown = sheets.filter((s) => !s.hidden);
  const [renaming, setRenaming] = useState<string>();
  const [menu, setMenu] = useState<TabMenuTarget>();
  const drag = useRef<Drag>(null);
  /** Where a dragged tab would go: before the shown tab of this index, or after the last. */
  const [slot, setSlot] = useState<Slot>();
  /** A drag just ended: its click opens the sheet, never the menu. */
  const dropped = useRef(false);
  const strip = useRef<HTMLDivElement>(null);
  const previousCount = useRef(sheets.length);

  useEffect(() => {
    renameListener = () => setRenaming(active);
    return () => {
      renameListener = undefined;
    };
  }, [active]);

  useLayoutEffect(() => {
    // The new tab is last. Reveal it without scrolling on workbook load.
    if (sheets.length > previousCount.current && strip.current !== null) {
      strip.current.scrollLeft = strip.current.scrollWidth;
    }
    previousCount.current = sheets.length;
  }, [sheets.length]);

  function activate(action: () => void) {
    if (renaming !== undefined) focusGrid();
    action();
  }

  function openMenu(id: string, anchor: HTMLElement) {
    activate(() => {
      if (id !== active) editor.openSheet(id);
      setMenu({ id, anchor });
    });
  }

  function closedMenu() {
    setMenu(undefined);
    // Clicking elsewhere or Escape gives the keyboard back to the cells, unless an item gave
    // it to something else (the rename box, the delete dialog).
    const focused = document.activeElement;
    if (!(focused instanceof HTMLInputElement) && focused?.closest('dialog') == null) focusGrid();
  }

  function tabsNow() {
    return Array.from(strip.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
  }

  /** The slot nearest the pointer: past a tab's middle is after it. */
  function slotAt(x: number) {
    const tabs = tabsNow();
    let at = tabs.findIndex((tab) => {
      const box = tab.getBoundingClientRect();
      return x < box.left + box.width / 2;
    });
    if (at === -1) at = tabs.length;
    const edge =
      at < tabs.length
        ? (tabs[at]?.offsetLeft ?? 0) - 1
        : (tabs.at(-1)?.offsetLeft ?? 0) + (tabs.at(-1)?.offsetWidth ?? 0) + 1;
    return { at, x: edge };
  }

  function onPointerMove(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (d === null || d.pointer !== e.pointerId) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < DRAG_START) return;
    d.moved = true;
    const { at, x } = slotAt(e.clientX);
    const from = shown.findIndex((s) => s.id === d.id);
    // Before itself or just after itself is where it is.
    d.slot = { id: d.id, at: at === from || at === from + 1 ? -1 : at, x };
    setSlot(d.slot);
  }

  function endDrag(drop: boolean) {
    const d = drag.current;
    drag.current = null;
    setSlot(undefined);
    dropped.current = d?.moved === true;
    const target = d?.slot;
    if (!drop || d === null || target === undefined || target.at < 0) return;
    // The slot among the shown tabs, as a position in the whole order without the dragged
    // sheet, which is where moveSheet puts it.
    const rest = sheets.filter((s) => s.id !== d.id);
    const before = shown[target.at];
    const after = shown.filter((s) => s.id !== d.id).at(-1);
    const to =
      before === undefined
        ? rest.findIndex((s) => s.id === after?.id) + 1
        : rest.findIndex((s) => s.id === before.id);
    // As Sheets, the dragged sheet is the open one.
    if (editor.apply({ type: 'moveSheet', sheet: d.id, to }) && d.id !== active) {
      editor.openSheet(d.id);
    }
  }

  return (
    <>
      <div ref={strip} className="sheet-tabs" role="tablist" aria-label="Sheets">
        {shown.map(({ id, name, kind, color }) =>
          id === renaming ? (
            <input
              key={id}
              ref={selectName}
              aria-label="Sheet name"
              defaultValue={name}
              onBlur={(e) => {
                const next = e.currentTarget.value;
                setRenaming(undefined);
                if (next !== name) {
                  editor.apply({ type: 'renameSheet', sheet: id, name: next });
                }
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || (e.key !== 'Escape' && e.key !== 'Enter')) return;
                e.preventDefault();
                // Leaving the box finishes the edit through onBlur, with nothing to save on Escape;
                // a page has no grid to take the focus, so the box is left first.
                if (e.key === 'Escape') e.currentTarget.value = name;
                e.currentTarget.blur();
                focusGrid();
              }}
            />
          ) : (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === active}
              aria-haspopup="menu"
              className={slot?.id === id ? 'dragging' : undefined}
              onMouseDown={(e) => {
                // Blurring would replace the rename input and move this tab before the click.
                if (renaming !== undefined) e.preventDefault();
              }}
              onPointerDown={(e) => {
                dropped.current = false;
                if (e.button !== 0 || renaming !== undefined) return;
                drag.current = { id, pointer: e.pointerId, x: e.clientX, moved: false };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={onPointerMove}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => endDrag(false)}
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                // A click by keyboard has no position: it opens the sheet.
                const afterDrag = dropped.current;
                dropped.current = false;
                if (!afterDrag && e.detail > 0 && e.clientX >= box.right - CARET_ZONE) {
                  openMenu(id, e.currentTarget);
                } else {
                  activate(() => editor.openSheet(id));
                }
              }}
              onDoubleClick={() => setRenaming(id)}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu(id, e.currentTarget);
              }}
            >
              {/* As wide as the name in bold, whichever tab is active: opening another sheet
                  does not move the tabs. */}
              <span className="tab-kind">
                <Icon icon={TAB_ICONS[kind]} size={16} />
              </span>
              <span className="tab-name" data-name={name}>
                {name}
              </span>
              <SheetIcon name="caret" size={10} />
              {color === null ? null : <span className="tab-color" style={{ background: color }} />}
              {id === active ? null : <TabDots sheet={id} />}
            </button>
          ),
        )}
        {slot === undefined || slot.at < 0 ? null : (
          <span className="tab-drop" aria-hidden="true" style={{ left: slot.x }} />
        )}
      </div>
      {menu === undefined ? null : (
        <TabMenu
          key={menu.id}
          target={menu}
          onClosed={closedMenu}
          onRename={setRenaming}
          onDelete={onDelete}
        />
      )}
    </>
  );
}

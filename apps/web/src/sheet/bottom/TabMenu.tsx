// A sheet tab's menu, opened above the tab from its caret or by right-clicking it: what can be
// done to that sheet. Items the workbook would refuse (hiding or deleting the last visible
// sheet, moving past the ends) are disabled.

import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { ColorPicker } from '../toolbar/ColorPicker.tsx';
import { MenuDivider, MenuItem } from '../toolbar/tools.tsx';

export type TabMenuTarget = { id: string; anchor: HTMLElement };

type Props = {
  target: TabMenuTarget;
  /** The menu closed, by an item or by clicking elsewhere. */
  onClosed: () => void;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
};

const GAP = 4;

function focusable(root: HTMLElement) {
  return Array.from(
    root.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]:not([aria-disabled="true"])'),
  );
}

/** Shows the colour picker beside its item, kept inside the window. */
function showColors(el: HTMLElement | null, item: HTMLElement | null) {
  if (el === null || item === null) return;
  if (!el.matches(':popover-open')) el.showPopover();
  const box = item.getBoundingClientRect();
  const { width, height } = el.getBoundingClientRect();
  const fits = box.right + width <= innerWidth - GAP;
  el.style.left = `${fits ? box.right : Math.max(GAP, box.left - width)}px`;
  el.style.top = `${Math.max(GAP, Math.min(box.top - 6, innerHeight - height - GAP))}px`;
}

export function TabMenu({ target, onClosed, onRename, onDelete }: Props) {
  const editor = useEditor();
  const menu = useRef<HTMLDivElement>(null);
  const colorItem = useRef<HTMLButtonElement>(null);
  const colors = useRef<HTMLDivElement>(null);
  const [colorsOpen, setColorsOpen] = useState(false);

  const visible = editor.sheets.filter((s) => !s.hidden);
  const at = visible.findIndex((s) => s.id === target.id);
  const sheet = visible[at];

  useLayoutEffect(() => {
    const el = menu.current;
    if (el === null) return;
    el.showPopover();
    // Above the tab, its left edges lined up, kept inside the window.
    const tab = target.anchor.getBoundingClientRect();
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(GAP, Math.min(tab.left, innerWidth - width - GAP))}px`;
    el.style.top = `${Math.max(GAP, tab.top - height - GAP)}px`;
    focusable(el)[0]?.focus();
  }, [target]);

  useLayoutEffect(() => {
    if (colorsOpen) showColors(colors.current, colorItem.current);
  }, [colorsOpen]);

  /** Opens the picker, even when its state says open but the popup was closed under it. */
  function openColors() {
    setColorsOpen(true);
    showColors(colors.current, colorItem.current);
  }

  // The sheet went away (an undo, say) while its menu was open.
  useEffect(() => {
    if (sheet === undefined) onClosed();
  }, [sheet, onClosed]);

  if (sheet === undefined) return null;
  const id = sheet.id;
  const left = visible[at - 1];
  const right = visible[at + 1];
  const onlyOne = visible.length <= 1;

  /** Closes the menu, then does what was chosen. */
  function choose(action: () => void, refocus = true) {
    menu.current?.hidePopover();
    action();
    if (refocus) editor.focusGrid();
  }

  /** `to` is the sheet's position in the whole order, hidden sheets included. */
  function moveNextTo(other: string) {
    const to = editor.sheets.findIndex((s) => s.id === other);
    editor.apply({ type: 'moveSheet', sheet: id, to });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget && colors.current?.contains(e.target as Node)) return;
    const items = focusable(e.currentTarget);
    const i = items.findIndex((item) => item === document.activeElement);
    if (e.key === 'Escape' && colorsOpen) {
      // The colours, opened by hovering their item, close alone.
      e.preventDefault();
      setColorsOpen(false);
      colorItem.current?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      choose(() => undefined);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setColorsOpen(false);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (e.key === 'ArrowRight' && document.activeElement === colorItem.current) {
      e.preventDefault();
      setColorsOpen(true);
      requestAnimationFrame(() =>
        colors.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(),
      );
    }
  }

  return (
    <div
      ref={menu}
      className="sheet-popup tab-menu"
      role="menu"
      aria-label={`Sheet ${sheet.name}`}
      popover="auto"
      onToggle={(e) => {
        // React passes a nested popover's toggle up to this one's handler.
        if (e.target !== e.currentTarget) return;
        if (e.newState === 'closed') onClosed();
      }}
      onKeyDown={onKeyDown}
      onPointerOver={(e) => {
        const item = (e.target as Element).closest('[role="menuitem"]');
        if (item?.parentElement === e.currentTarget && item !== colorItem.current) {
          setColorsOpen(false);
        }
      }}
    >
      <MenuItem disabled={onlyOne} onSelect={() => choose(() => onDelete(id), false)}>
        Delete
      </MenuItem>
      <MenuItem
        onSelect={() =>
          choose(() => editor.apply({ type: 'duplicateSheet', sheet: id, id: crypto.randomUUID() }))
        }
      >
        Duplicate
      </MenuItem>
      <MenuItem onSelect={() => choose(() => onRename(id), false)}>Rename</MenuItem>
      <button
        ref={colorItem}
        type="button"
        role="menuitem"
        tabIndex={-1}
        aria-haspopup="dialog"
        aria-expanded={colorsOpen}
        onPointerDown={(e) => e.preventDefault()}
        onPointerEnter={openColors}
        onClick={openColors}
      >
        <span className="menu-text">Change color</span>
        <span className="menu-key" aria-hidden="true">
          ▸
        </span>
      </button>
      {colorsOpen ? (
        <div
          ref={colors}
          className="sheet-popup tab-colors"
          role="dialog"
          aria-label="Change color"
          popover="auto"
          onToggle={(e) => {
            // React passes a nested popover's toggle up to this one's handler.
            if (e.target !== e.currentTarget) return;
            if (e.newState === 'closed') setColorsOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            e.stopPropagation();
            setColorsOpen(false);
            colorItem.current?.focus();
          }}
        >
          <ColorPicker
            value={sheet.color ?? undefined}
            onPick={(color) =>
              choose(() => editor.apply({ type: 'setSheetColor', sheet: id, color }))
            }
          />
        </div>
      ) : null}
      <MenuItem
        disabled={onlyOne}
        onSelect={() => choose(() => editor.apply({ type: 'hideSheet', sheet: id }))}
      >
        Hide sheet
      </MenuItem>
      <MenuDivider />
      <MenuItem
        disabled={right === undefined}
        onSelect={() => choose(() => right !== undefined && moveNextTo(right.id))}
      >
        Move right
      </MenuItem>
      <MenuItem
        disabled={left === undefined}
        onSelect={() => choose(() => left !== undefined && moveNextTo(left.id))}
      >
        Move left
      </MenuItem>
    </div>
  );
}

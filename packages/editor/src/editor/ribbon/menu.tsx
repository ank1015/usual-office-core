// Menus in Excel's style, for the ribbon and anything else that drops one down: a popover with
// bold headings, items with a 20px icon, the shortcut right-aligned in grey, `›` for a
// submenu (opened on a 250ms hover, the right arrow, or a click), separators, and custom content
// (a colour grid, a gallery). Menus are data: `MenuEntry[]`, made by a function when the menu
// opens, so that a closed menu costs nothing and the ribbon's search can read every item.
//
// The keyboard: ↑ ↓ Home End move among a menu's items, → opens a submenu and ← closes it,
// Enter or Space chooses, Escape closes one level, Tab closes them all. Pressing an item does
// not take the focus from the cells' input; closing a menu gives the keyboard back to the cells.

import { displayChord } from '../shortcuts.ts';
import {
  createContext,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { useEditorFocus } from '../editorFocus.ts';
import { useRibbonEnv } from './env.ts';
import { Icon, type IconRef } from './Icon.tsx';
import { deepActiveElement, focusIsNowhere } from '../../shadow.ts';

export type MenuItemEntry = {
  type?: 'item' | undefined;
  label: string;
  icon?: IconRef | undefined;
  /** The keys, as the shortcut registry writes them (`mod+shift+v`): shown as ⌘ or Ctrl. */
  shortcut?: string | undefined;
  /** Text shown at the item's right instead of a shortcut ("Body" in the font list). */
  note?: string | undefined;
  /** A checkable item when given. */
  checked?: boolean | undefined;
  checkRole?: 'menuitemcheckbox' | undefined;
  disabled?: boolean | undefined;
  /**
   * What choosing it does. With `submenu` too, the item is split: its text runs this, its `›`
   * opens the submenu (Excel's "Group | ›").
   */
  run?: (() => void) | undefined;
  submenu?: (MenuEntry[] | (() => MenuEntry[])) | undefined;
  /** The submenu's accessible name, when not the item's label. */
  submenuLabel?: string | undefined;
  /** Keeps the menu open after choosing it (a toggle in a list). */
  keepOpen?: boolean | undefined;
  /** The accessible name, when not the label (a font drawn in itself keeps its name). */
  ariaLabel?: string | undefined;
  description?: string | undefined;
  /** Gallery caption, with measurements in a two-column grid when given as a list. */
  preview?: string | readonly string[] | undefined;
  style?: CSSProperties | undefined;
  /** Words the ribbon's search also finds it by. */
  keywords?: string[] | undefined;
  onPreview?: (active: boolean) => void;
};

export type MenuEntry =
  | MenuItemEntry
  | { type: 'heading'; label: string }
  | { type: 'divider' }
  | {
      type: 'custom';
      /** A name for React and for the search; not shown. */
      label: string;
      render: (close: () => void) => ReactNode;
    };

/** The modifier key's name where the app runs: ⌘ on a Mac, Ctrl elsewhere. */
export const IS_MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

/**
 * A shortcut as Excel shows it: `mod+shift+v` is "Shift+⌘+V" on a Mac, "Ctrl+Shift+V"
 * elsewhere; `alt+=` is "Option+=" or "Alt+=".
 */
export function shortcutText(keys: string): string {
  if (/^(Meta|Ctrl|Alt|Shift|F[0-9])/.test(keys)) return displayChord(keys);
  const parts = keys.split('+').filter((p, i, all) => p !== '' || i === all.length - 1);
  // `mod++` splits into an empty last part: the key is `+`.
  const key = keys.endsWith('++') ? '+' : (parts.pop() ?? '');
  const has = (name: string) => parts.includes(name);
  const shown = key.length === 1 ? key.toUpperCase() : key[0]?.toUpperCase() + key.slice(1);
  const mods = IS_MAC
    ? [has('shift') && 'Shift', has('alt') && 'Option', has('mod') && '⌘']
    : [has('mod') && 'Ctrl', has('alt') && 'Alt', has('shift') && 'Shift'];
  return [...mods.filter(Boolean), shown].join('+');
}

/** The entries of a menu, made now. */
export function entriesOf(entries: MenuEntry[] | (() => MenuEntry[])): MenuEntry[] {
  return typeof entries === 'function' ? entries() : entries;
}

const isItem = (entry: MenuEntry): entry is MenuItemEntry =>
  entry.type === undefined || entry.type === 'item';

/** Closes the menu an item is in, and every menu it is in: given to items and custom content. */
export const MenuCloseContext = createContext<() => void>(() => {});

/** The focusable items of one menu, not of its submenus. */
function itemsOf(menu: HTMLElement) {
  return Array.from(
    menu.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([aria-disabled="true"]):not(:disabled), [role="option"], [data-focusable]',
    ),
  ).filter((item) => item.closest('[popover]') === menu && item.offsetParent !== null);
}

/** Focuses a menu's chosen item, as Excel opens a list on it; else its first one. */
export function focusFirst(menu: HTMLElement) {
  const items = itemsOf(menu);
  const item = items.find((i) => i.matches('[aria-checked=true],[aria-selected=true]')) ?? items[0];
  if (item !== undefined) return item.focus();
  // Every item disabled: the menu itself takes the keyboard, so that Escape still closes it.
  if (!menu.hasAttribute('tabindex')) menu.tabIndex = -1;
  menu.focus();
}

// By menu element: each editor's menus are its own.
const searches = new WeakMap<HTMLElement, { query: string; time: number }>();

/** Find the next prefix match in the whole list, including virtualized options. */
export function typeAhead(
  event: KeyboardEvent<HTMLElement>,
  owner: HTMLElement,
  labels: readonly string[],
  current: number,
) {
  if (event.key.length !== 1 || !event.key.trim() || event.ctrlKey || event.metaKey || event.altKey)
    return -1;
  const time = performance.now();
  const previous = searches.get(owner);
  const key = event.key.toLowerCase();
  let query = (previous && time - previous.time < 650 ? previous.query : '') + key;
  function match(prefix: string) {
    const start = prefix.length > 1 && current >= 0 ? current : current + 1;
    for (let offset = 0; offset < labels.length; offset++) {
      const i = (start + offset) % labels.length;
      if (labels[i]?.trim().toLowerCase().startsWith(prefix)) return i;
    }
    return -1;
  }
  let found = match(query);
  if (found < 0) {
    query = key;
    found = match(key);
  }
  searches.set(owner, { query, time });
  return found;
}

function onMenuKey(
  e: KeyboardEvent<HTMLElement>,
  close: (all: boolean) => void,
  wordMenus: boolean | undefined,
) {
  const menu = e.currentTarget;
  // A key in a submenu is its own.
  if ((e.target as HTMLElement).closest('[popover]') !== menu) return;
  const items = itemsOf(menu);
  const at = items.findIndex((item) => item === deepActiveElement());
  // With nothing to move to, only Escape and Tab do anything.
  if (items.length === 0 && e.key !== 'Escape' && e.key !== 'Tab') return;
  let next: number;
  switch (e.key) {
    case 'Escape': {
      e.preventDefault();
      e.stopPropagation();
      // A submenu opened by hovering, the keyboard still in this menu, closes alone.
      const sub = Array.from(menu.querySelectorAll<HTMLElement>('[data-submenu]')).find(
        (s) => s.parentElement?.closest('[popover]') === menu && s.matches(':popover-open'),
      );
      if (sub === undefined) close(false);
      else sub.hidePopover();
      return;
    }
    case 'Tab':
      e.preventDefault();
      close(true);
      return;
    case 'ArrowDown':
      next = (at + 1) % items.length;
      break;
    case 'ArrowUp':
      if (at === 0) {
        const toolbar = menu.querySelector<HTMLElement>('[role=toolbar]:popover-open');
        const button = toolbar?.querySelector<HTMLElement>('button:not(:disabled)');
        if (button) {
          e.preventDefault();
          e.stopPropagation();
          button.focus();
          return;
        }
      }
      next = (at + items.length - 1) % items.length;
      break;
    case 'ArrowLeft':
      if (menu.dataset['submenu'] !== undefined) {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      }
      return;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = items.length - 1;
      break;
    default: {
      if (
        !wordMenus ||
        (e.target instanceof Element &&
          e.target.closest('input,textarea,[contenteditable=true]') &&
          !e.target.closest('button'))
      )
        return;
      next = typeAhead(
        e,
        menu,
        items.map((item) => item.getAttribute('aria-label') ?? item.textContent ?? ''),
        at,
      );
      if (next < 0) return;
      break;
    }
  }
  e.preventDefault();
  e.stopPropagation();
  items[next]?.focus();
}

/**
 * Where a submenu goes: beside its item, on the right when it fits, else on the left; and the
 * side it slides in from.
 */
function placeBeside(menu: HTMLElement, item: HTMLElement) {
  const at = item.getBoundingClientRect();
  const { width, height } = menu.getBoundingClientRect();
  const right = at.right + width + 2 <= innerWidth;
  menu.style.left = `${right ? at.right + 2 : Math.max(4, at.left - width - 2)}px`;
  menu.style.top = `${Math.max(4, Math.min(at.top - 5, innerHeight - height - 4))}px`;
  menu.dataset['side'] = right ? 'right' : 'left';
}

/**
 * Where a dropdown goes: under its button, left-aligned to it; above it when it does not fit
 * below; moved left when it would leave the window.
 */
type MenuAnchor = Pick<Element, 'getBoundingClientRect'>;

export function placeUnder(menu: HTMLElement, button: MenuAnchor) {
  const at = button.getBoundingClientRect();
  menu.style.maxHeight = '';
  const { width, height: full } = menu.getBoundingClientRect();
  const spaceBelow = innerHeight - at.bottom - 8;
  const spaceAbove = at.top - 8;
  const below = full <= spaceBelow || spaceBelow >= spaceAbove;
  // Taller than the room it has: it scrolls.
  const height = Math.min(full, below ? spaceBelow : spaceAbove);
  if (height < full) menu.style.maxHeight = `${height}px`;
  menu.style.left = `${Math.max(4, Math.min(at.left, innerWidth - width - 4))}px`;
  menu.style.top = `${below ? at.bottom + 4 : Math.max(4, at.top - height - 4)}px`;
  menu.dataset['side'] = below ? 'bottom' : 'top';
}

/**
 * A dropdown's state: `open(button)` shows it under the button, `close()` hides it. The
 * popover's content is made only while it is open.
 */
export function useDropdown(returnTo?: RefObject<HTMLElement | null>) {
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<MenuAnchor | null>(null);
  const [open, setOpen] = useState(false);
  const focusOnOpen = useRef(true);
  const focusEditor = useEditorFocus();

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!open || menu === null) return;
    if (!menu.matches(':popover-open')) menu.showPopover();
    if (button.current !== null) placeUnder(menu, button.current);
    // At once, not on the toggle that follows: a key pressed next (Escape) is the menu's.
    if (focusOnOpen.current && !menu.contains(deepActiveElement())) focusFirst(menu);
  }, [open]);

  /** Shows it under `from`; with `focus` false, the keyboard stays where it is (a combo box). */
  const show = (from: MenuAnchor, focus = true) => {
    button.current = from;
    focusOnOpen.current = focus;
    setOpen(true);
  };
  const close = () => {
    ref.current?.hidePopover();
    setOpen(false);
    if (returnTo?.current) returnTo.current.focus({ preventScroll: true });
    focusEditor();
  };
  return {
    ref,
    open,
    show,
    close,
    toggle: (from: HTMLElement) => (open ? close() : show(from)),
    /** Places it again under its button, after its content changed size. */
    place: () => {
      if (ref.current !== null && button.current !== null) placeUnder(ref.current, button.current);
    },
    /**
     * For the popover's `onToggle`: a light dismiss closes it. React passes a submenu's toggle
     * up to here too: only the dropdown's own counts, or closing a submenu would close it.
     */
    onToggle: (e: { newState: string; target: EventTarget; currentTarget: EventTarget }) => {
      if (e.target !== e.currentTarget) return;
      if (e.newState === 'closed') {
        setOpen(false);
        if (focusIsNowhere()) focusEditor();
      }
    },
  };
}

export type DropdownState = ReturnType<typeof useDropdown>;

/** The popover of a dropdown: give it `useDropdown()`'s state. */
export function Dropdown({
  state,
  label,
  id,
  role = 'menu',
  popover = 'auto',
  className,
  onDismiss,
  children,
}: {
  state: DropdownState;
  label: string;
  id?: string;
  popover?: 'manual' | 'auto';
  role?: 'menu' | 'dialog' | 'listbox' | undefined;
  className?: string | undefined;
  onDismiss?: (() => void) | undefined;
  children: () => ReactNode;
}) {
  const { wordMenus } = useRibbonEnv();
  return (
    <div
      id={id}
      ref={state.ref}
      className={className === undefined ? 'x-menu' : `x-menu ${className}`}
      role={role}
      aria-label={label}
      popover={popover}
      onToggle={(event) => {
        state.onToggle(event);
        if (event.target === event.currentTarget && event.newState === 'closed') onDismiss?.();
      }}
      onKeyDown={(e) => onMenuKey(e, () => state.close(), wordMenus)}
    >
      {state.open ? (
        <MenuCloseContext value={() => state.close()}>{children()}</MenuCloseContext>
      ) : null}
    </div>
  );
}

/** A menu's entries, with their submenus. */
export function MenuEntries({ entries }: { entries: MenuEntry[] }) {
  // The open submenu, by its entry's index; hovering waits before changing it, as Excel does.
  const [sub, setSub] = useState<number>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hover = (index: number | undefined) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSub(index), 250);
  };
  return entries.map((entry, i) => {
    if (entry.type === 'heading')
      return (
        <div key={`h${i}`} className="x-menu-heading" role="presentation">
          {entry.label}
        </div>
      );
    if (entry.type === 'divider') return <hr key={`d${i}`} className="x-menu-divider" />;
    if (entry.type === 'custom') return <Custom key={`c${entry.label}`} entry={entry} />;
    return (
      <MenuItemView
        key={`${i}${entry.label}`}
        entry={entry}
        open={sub === i}
        onHover={() => hover(entry.submenu === undefined ? undefined : i)}
        setOpen={(shown) => {
          clearTimeout(timer.current);
          setSub(shown ? i : undefined);
        }}
      />
    );
  });
}

function Custom({ entry }: { entry: Extract<MenuEntry, { type: 'custom' }> }) {
  const close = useContext(MenuCloseContext);
  return entry.render(close);
}

/**
 * One item. Outside a list of entries (an overflowed ribbon control) it keeps its own submenu
 * state.
 */
export function MenuItemView({
  entry,
  open: shownByList,
  onHover,
  setOpen: setByList,
}: {
  entry: MenuItemEntry;
  open?: boolean | undefined;
  onHover?: (() => void) | undefined;
  setOpen?: ((open: boolean) => void) | undefined;
}) {
  const closeAll = useContext(MenuCloseContext);
  const { wordMenus } = useRibbonEnv();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = shownByList ?? ownOpen;
  const setOpen = setByList ?? setOwnOpen;
  const item = useRef<HTMLButtonElement>(null);
  const sub = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  // The submenu opened by a click or →, whose first item takes the keyboard once it is there.
  const focusOnOpen = useRef(false);
  const hasSub = entry.submenu !== undefined;
  const split = hasSub && entry.run !== undefined;

  useLayoutEffect(() => {
    const menu = sub.current;
    const at = item.current;
    if (menu === null || at === null) return;
    if (!open) {
      if (menu.matches(':popover-open')) menu.hidePopover();
      return;
    }
    if (!menu.matches(':popover-open')) menu.showPopover();
    placeBeside(menu, at);
    // Here, as it is drawn, not a frame later: by then the person may have clicked in the
    // submenu or typed in it (its range box), and the focus would be taken from there.
    if (focusOnOpen.current) {
      focusOnOpen.current = false;
      focusFirst(menu);
    }
  }, [open]);

  function choose() {
    if (entry.disabled) return;
    if (entry.run === undefined) {
      if (hasSub) openSub();
      return;
    }
    if (!entry.keepOpen) closeAll();
    entry.run();
  }

  function openSub() {
    // Already open (by hovering): its items are there to focus.
    if (open && sub.current) return focusFirst(sub.current);
    focusOnOpen.current = true;
    setOpen(true);
  }

  const leavePreview = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => leavePreview.current?.(), []);
  const radio = entry.checked !== undefined;
  const icon =
    entry.icon === undefined ? (
      <span className="x-menu-icon" />
    ) : (
      <span className="x-menu-icon">
        <Icon icon={entry.icon} />
      </span>
    );
  const right =
    entry.note !== undefined ? (
      <span className="x-menu-note">{entry.note}</span>
    ) : entry.shortcut !== undefined ? (
      <span className="x-menu-key">{shortcutText(entry.shortcut)}</span>
    ) : null;
  const arrow = (
    <span className="x-menu-arrow" aria-hidden="true">
      <Icon icon="chevron-right" size={16} />
    </span>
  );

  return (
    <div
      className="x-menu-row"
      data-split={split || undefined}
      onPointerEnter={() => {
        if (entry.onPreview) {
          entry.onPreview(true);
          leavePreview.current = () => entry.onPreview?.(false);
        }
        if (setByList) onHover?.();
        else if (hasSub) {
          clearTimeout(hoverTimer.current);
          hoverTimer.current = setTimeout(() => setOpen(true), 250);
        }
      }}
      onPointerLeave={() => {
        leavePreview.current?.();
        leavePreview.current = undefined;
        if (!setByList) clearTimeout(hoverTimer.current);
      }}
    >
      <button
        ref={item}
        type="button"
        role={radio ? (entry.checkRole ?? 'menuitemradio') : 'menuitem'}
        aria-checked={radio ? entry.checked : undefined}
        // The name is the label: the shortcut and note beside it are not part of it.
        aria-label={entry.ariaLabel ?? entry.label}
        aria-description={
          entry.description ??
          (typeof entry.preview === 'string' ? entry.preview : entry.preview?.join(', '))
        }
        aria-keyshortcuts={entry.shortcut}
        data-tip={wordMenus && entry.shortcut ? entry.label : undefined}
        data-tip-key={wordMenus && entry.shortcut ? shortcutText(entry.shortcut) : undefined}
        aria-haspopup={hasSub && !split ? 'menu' : undefined}
        aria-expanded={hasSub && !split ? open : undefined}
        aria-disabled={entry.disabled ? 'true' : undefined}
        tabIndex={-1}
        className="x-menu-item"
        data-checked={entry.checked || undefined}
        data-preview={entry.preview ? true : undefined}
        style={entry.style}
        onPointerDown={(e) => e.preventDefault()}
        onClick={choose}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' && hasSub && !entry.disabled) {
            e.preventDefault();
            e.stopPropagation();
            openSub();
          }
        }}
      >
        {icon}
        <span className="x-menu-text">
          <span>{entry.label}</span>
          {typeof entry.preview === 'string' ? (
            <small>{entry.preview}</small>
          ) : (
            entry.preview && (
              <small className="x-menu-measurements">
                {entry.preview.map((measurement) => (
                  <span key={measurement}>{measurement}</span>
                ))}
              </small>
            )
          )}
        </span>
        {right}
        {hasSub && !split ? arrow : null}
      </button>
      {split ? (
        <button
          type="button"
          role="menuitem"
          className="x-menu-split-arrow"
          aria-label={`${entry.label} options`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-disabled={entry.disabled ? 'true' : undefined}
          tabIndex={-1}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            if (!entry.disabled) openSub();
          }}
        >
          {arrow}
        </button>
      ) : null}
      {hasSub ? (
        <div
          ref={sub}
          className="x-menu x-submenu"
          role="menu"
          aria-label={entry.submenuLabel ?? entry.label}
          popover="auto"
          data-submenu=""
          onToggle={(e) => {
            // React passes a nested popover's toggle up to this one's handler.
            if (e.target !== e.currentTarget) return;
            if (e.newState === 'closed' && open) setOpen(false);
          }}
          onKeyDown={(e) =>
            onMenuKey(
              e,
              (all) => {
                if (all) {
                  closeAll();
                  return;
                }
                setOpen(false);
                item.current?.focus();
              },
              wordMenus,
            )
          }
        >
          {open && entry.submenu !== undefined ? (
            <MenuEntries entries={entriesOf(entry.submenu)} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The items a search can find in entries, with the labels of the menus they are in. */
export function searchableItems(
  entries: MenuEntry[],
  path: string[] = [],
  includeDisabled = false,
  unavailable = false,
): { entry: MenuItemEntry; path: string[]; disabled: boolean }[] {
  return entries.flatMap((entry) => {
    if (!isItem(entry)) return [];
    if (!includeDisabled && entry.disabled) return [];
    const disabled = unavailable || entry.disabled === true;
    const own = entry.run === undefined ? [] : [{ entry, path, disabled }];
    // Submenus made by a function are made when opened: one level is read unless includeDisabled.
    const inner =
      entry.submenu !== undefined && (includeDisabled || path.length < 2)
        ? searchableItems(
            entriesOf(entry.submenu),
            [...path, entry.label],
            includeDisabled,
            disabled,
          )
        : [];
    return [...own, ...inner];
  });
}

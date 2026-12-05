// The grid's right-click menu, opened where the pointer was. Its items come from the features
// that do them (clipboardItems, rowColumnItems, insertItems, reviewItems).

import { useLayoutEffect, useRef, useState } from 'react';

import { type Editor, useEditor } from '../editor.tsx';
import type { Shortcut } from '../shortcuts.ts';
import { SheetIcon } from '../SheetIcon.tsx';
import { openFormatCells } from '../ribbon/home/FormatCellsPane.tsx';
import { Icon } from '../ribbon/Icon.tsx';
import { shortcutText } from '../ribbon/menu.tsx';
import { MenuDivider } from '../toolbar/tools.tsx';
import { clearFormattingItems, clipboardItems, clipboardShortcuts } from './clipboardItems.ts';
import type { MenuEntry } from './entries.ts';
import { insertItems } from './insertItems.ts';
import { reviewItems } from './reviewItems.ts';
import { rowColumnGroups, rowColumnItems, rowColumnShortcuts } from './rowColumnItems.ts';
import { sortItems } from './sortItems.ts';

export const gridMenuShortcuts: Shortcut[] = [...clipboardShortcuts, ...rowColumnShortcuts];

export function Entries({
  entries,
  close,
  submenu,
}: {
  entries: MenuEntry[];
  close: () => void;
  /** The submenu open, when the menu's sections share one: else each list keeps its own. */
  submenu?: [string | undefined, (label: string | undefined) => void] | undefined;
}) {
  // The submenu open, by its item's label.
  const own = useState<string>();
  const [open, setOpen] = submenu ?? own;
  return entries.map((entry, i) =>
    entry === 'divider' ? (
      <MenuDivider key={`divider-${i}`} />
    ) : entry.submenu === undefined ? (
      <button
        key={entry.label}
        type="button"
        role="menuitem"
        tabIndex={-1}
        aria-disabled={entry.run === undefined ? 'true' : undefined}
        onPointerDown={(e) => e.preventDefault()}
        onPointerEnter={() => setOpen(undefined)}
        onClick={() => {
          if (entry.run === undefined) return;
          close();
          entry.run();
        }}
      >
        {entry.icon ? <Icon icon={entry.icon} size={16} /> : null}
        <span className="menu-text">{entry.label}</span>
        {entry.shortcut === undefined ? null : <span className="menu-key">{entry.shortcut}</span>}
      </button>
    ) : (
      <Submenu
        key={entry.label}
        label={entry.label}
        icon={entry.icon}
        entries={entry.submenu}
        open={open === entry.label}
        setOpen={(shown) => setOpen(shown ? entry.label : undefined)}
        close={close}
      />
    ),
  );
}

/** An item that opens more items beside it: on hover, on click, or with the right arrow. */
function Submenu({
  label,
  icon,
  entries,
  open,
  setOpen,
  close,
}: {
  label: string;
  icon: string | undefined;
  entries: MenuEntry[];
  open: boolean;
  setOpen: (open: boolean) => void;
  close: () => void;
}) {
  const item = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const off = !entries.some((e) => e !== 'divider' && e.run !== undefined);

  useLayoutEffect(() => {
    const el = popup.current;
    const at = item.current?.getBoundingClientRect();
    if (el === null || at === undefined) return;
    if (!open) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    el.showPopover();
    // Beside the item, on the right when it fits, else on the left.
    const { width, height } = el.getBoundingClientRect();
    const right = at.right + width + 4 <= innerWidth;
    el.style.left = `${right ? at.right : Math.max(4, at.left - width)}px`;
    el.style.top = `${Math.max(4, Math.min(at.top - 6, innerHeight - height - 4))}px`;
  }, [open]);

  return (
    <>
      <button
        ref={item}
        type="button"
        role="menuitem"
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-disabled={off ? 'true' : undefined}
        onPointerDown={(e) => e.preventDefault()}
        onPointerEnter={() => setOpen(!off)}
        onClick={() => setOpen(!off)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight' || off) return;
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
          requestAnimationFrame(() =>
            popup.current
              ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')
              ?.focus(),
          );
        }}
      >
        {icon ? <Icon icon={icon} size={16} /> : null}
        <span className="menu-text">{label}</span>
        <span className="menu-key">
          {icon ? <Icon icon="chevron-right" size={12} /> : <SheetIcon name="caret" size={10} />}
        </span>
      </button>
      <div
        ref={popup}
        className="sheet-popup grid-menu"
        role="menu"
        aria-label={label}
        popover="manual"
        onKeyDown={(e) => {
          // Its own items only: the menu around it moves among its own.
          e.stopPropagation();
          const items = menuItems(e.currentTarget);
          const i = items.findIndex((el) => el === document.activeElement);
          if (e.key === 'Escape' || e.key === 'ArrowLeft') {
            e.preventDefault();
            setOpen(false);
            item.current?.focus();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
            items[next]?.focus();
          }
        }}
      >
        {open ? <Entries entries={entries} close={close} /> : null}
      </div>
    </>
  );
}

function menuItems(menu: HTMLElement) {
  return [
    ...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'),
  ].filter((item) => item.closest('[role="menu"]') === menu);
}

function keyboardSections(editor: Editor): MenuEntry[][] {
  const icons: Record<string, string> = {
    Cut: 'cut',
    Copy: 'copy',
    Paste: 'paste',
    'Paste special': 'paste',
  };
  const clipboard = clipboardItems(editor).map((entry) => {
    if (entry === 'divider') return entry;
    const icon = icons[entry.label];
    return {
      ...entry,
      label: entry.label === 'Paste special' ? 'Paste Special' : entry.label,
      ...(icon ? { icon } : {}),
    };
  });
  const { insert, remove } = rowColumnGroups(editor, true);
  const [link, comment, chart] = insertItems(editor);
  const sort = sortItems(editor).map((entry) =>
    entry === 'divider' ? entry : { ...entry, label: 'Sort', icon: 'sort-filter' },
  );
  const review = reviewItems(editor).map((entry) =>
    entry === 'divider'
      ? entry
      : {
          ...entry,
          icon: entry.label === 'Show Changes' ? 'review:show-changes' : 'review:new-note',
        },
  );
  const showChanges = review.pop();
  return [
    clipboard,
    [
      { label: 'Insert', icon: 'insert-cells', submenu: insert },
      { label: 'Delete', icon: 'delete-cells', submenu: remove },
      {
        label: 'Clear Contents',
        icon: 'clear-contents',
        run: () =>
          editor.apply({
            type: 'clearSelection',
            sheet: editor.sheet,
            ranges: editor.ranges,
            mode: 'contents',
          }),
      },
    ],
    sort,
    [
      {
        label: 'Format Cells',
        icon: 'format-cells-pane',
        shortcut: shortcutText('mod+1'),
        run: () => openFormatCells(),
      },
      ...(link && link !== 'divider'
        ? [{ ...link, icon: 'insert:link', shortcut: shortcutText('mod+k') }]
        : []),
    ],
    [
      ...(comment && comment !== 'divider'
        ? [{ ...comment, icon: 'insert:new-comment', label: 'New Comment' }]
        : []),
      ...review,
    ],
    [
      ...(showChanges ? [showChanges] : []),
      {
        label: 'More Cell Actions',
        icon: 'more',
        submenu: [...(chart ? [chart] : []), ...clearFormattingItems(editor)],
      },
    ],
  ];
}

export function GridMenu() {
  const editor = useEditor();
  const menu = useRef<HTMLDivElement>(null);
  const at = editor.contextMenu;
  // One submenu open across the menu's sections: hovering any other item closes it.
  const submenu = useState<string>();

  useLayoutEffect(() => {
    const el = menu.current;
    if (el === null || at === undefined) return;
    el.showPopover();
    // Kept inside the window.
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(at.x, innerWidth - width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(at.y, innerHeight - height - 4))}px`;
    el.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [at]);

  if (at === undefined) return null;
  const close = () => {
    for (const open of menu.current?.querySelectorAll<HTMLElement>(':popover-open') ?? []) {
      open.hidePopover();
    }
    menu.current?.hidePopover();
    editor.setContextMenu(undefined);
    editor.focusGrid();
  };
  const sections: MenuEntry[][] = at.keyboard
    ? keyboardSections(editor)
    : [
        clipboardItems(editor),
        rowColumnItems(editor),
        sortItems(editor),
        insertItems(editor),
        reviewItems(editor),
        clearFormattingItems(editor),
      ];
  return (
    <div
      ref={menu}
      className="sheet-popup grid-menu"
      data-keyboard={at.keyboard || undefined}
      role="menu"
      aria-label="Cell actions"
      popover="auto"
      style={{ left: at.x, top: at.y }}
      onToggle={(e) => {
        // React passes a nested popover's toggle up to this one's handler.
        if (e.target !== e.currentTarget) return;
        if (e.newState === 'closed') {
          editor.setContextMenu(undefined);
          editor.focusGrid();
        }
      }}
      onKeyDown={(e) => {
        const items = menuItems(e.currentTarget);
        const i = items.findIndex((item) => item === document.activeElement);
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
          items[next]?.focus();
        }
      }}
    >
      {sections.map((entries, i) => (
        <div key={i} className="menu-section">
          {i > 0 ? <MenuDivider /> : null}
          <Entries entries={entries} close={close} submenu={submenu} />
        </div>
      ))}
    </div>
  );
}

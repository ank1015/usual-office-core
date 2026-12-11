import { useLayoutEffect, useRef, useState } from 'react';

import { useFileInfo } from '../../editor/fileInfo.ts';
import { type Editor, useEditor, useEditorSelector } from '../editor.tsx';
import { Icon } from '../../editor/ribbon/Icon.tsx';
import type { Shortcut } from '../shortcuts.ts';
import { MenuDivider } from '../toolbar/tools.tsx';
import { clipboardItems, clipboardShortcuts } from './clipboardItems.ts';
import { filterItem, formatItem, clearContents } from './cellItems.ts';
import { MiniToolbar } from './MiniToolbar.tsx';
import type { MenuEntry } from './entries.ts';
import { linkItems, copyLinkItem, dataLinkItems } from './insertItems.ts';
import { reviewItems, changesItems } from './reviewItems.ts';
import { rowColumnItems, rowColumnShortcuts } from './rowColumnItems.ts';
import { sortItems } from './sortItems.ts';
import { extensionEntries } from '../../extensions/registry.ts';
import { useSheetScope } from '../scope.ts';
import { deepActiveElement } from '../../shadow.ts';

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
        aria-disabled={entry.disabled || entry.run === undefined ? 'true' : undefined}
        onPointerDown={(e) => e.preventDefault()}
        onPointerEnter={() => setOpen(undefined)}
        onClick={() => {
          if (entry.disabled || entry.run === undefined) return;
          close();
          entry.run();
        }}
      >
        <span className="context-icon" aria-hidden="true">
          {entry.icon ? <Icon icon={entry.icon} size={16} /> : null}
        </span>
        <span className="menu-text">{entry.label}</span>
        {entry.shortcut === undefined ? null : (
          <span className="menu-key" aria-hidden="true">
            {entry.shortcut}
          </span>
        )}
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
  icon: import('../../editor/ribbon/Icon.tsx').IconRef;
  entries: MenuEntry[];
  open: boolean;
  setOpen: (open: boolean) => void;
  close: () => void;
}) {
  const item = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const off = !entries.some(enabled);
  const shown = open && !off;

  useLayoutEffect(() => {
    const el = popup.current;
    const at = item.current?.getBoundingClientRect();
    if (el === null || at === undefined) return;
    if (!shown) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    if (!el.matches(':popover-open')) el.showPopover();
    // Beside the item, on the right when it fits, else on the left.
    const { width, height } = el.getBoundingClientRect();
    const right = at.right + width + 4 <= innerWidth;
    el.style.left = `${right ? at.right : Math.max(4, at.left - width)}px`;
    el.style.top = `${Math.max(4, Math.min(at.top - 6, innerHeight - height - 4))}px`;
  }, [shown]);

  return (
    <>
      <button
        ref={item}
        type="button"
        role="menuitem"
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={shown}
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
        <span className="context-icon" aria-hidden="true">
          {icon ? <Icon icon={icon} size={16} /> : null}
        </span>
        <span className="menu-text">{label}</span>
        <span className="context-chevron" aria-hidden="true" />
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
          const i = items.findIndex((el) => el === deepActiveElement());
          if (e.key === 'Escape' || e.key === 'ArrowLeft') {
            e.preventDefault();
            setOpen(false);
            item.current?.focus();
          } else if (items.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            const next = (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
            items[next]?.focus();
          }
        }}
      >
        {shown ? <Entries entries={entries} close={close} /> : null}
      </div>
    </>
  );
}

function enabled(entry: MenuEntry): boolean {
  return (
    entry !== 'divider' &&
    !entry.disabled &&
    (entry.run !== undefined || entry.submenu?.some(enabled) === true)
  );
}

function menuItems(menu: HTMLElement) {
  return [
    ...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'),
  ].filter((item) => item.closest('[role="menu"]') === menu);
}

export function ContextMenu({
  at,
  label,
  sections,
  onClose,
}: {
  at: { x: number; y: number; keyboard?: boolean };
  label: string;
  sections: MenuEntry[][];
  onClose: () => void;
}) {
  const editor = useEditor();
  const menu = useRef<HTMLDivElement>(null);
  const submenu = useState<string>();
  const dismiss = () => {
    onClose();
    editor.focusGrid();
  };
  const close = () => {
    for (const open of menu.current?.querySelectorAll<HTMLElement>(':popover-open') ?? [])
      open.hidePopover();
    menu.current?.hidePopover();
    dismiss();
  };

  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    if (!el.matches(':popover-open')) el.showPopover();
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(at.x, innerWidth - width - 4))}px`;
    const toolbar = el.querySelector('[role="toolbar"]')?.getBoundingClientRect().height ?? 0;
    el.style.top = `${Math.max(4, Math.min(at.keyboard ? at.y : at.y - toolbar - 4, innerHeight - height - 4))}px`;
    el.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [at]);

  return (
    <div
      ref={menu}
      className="context-surface"
      popover="auto"
      onToggle={(e) => {
        if (e.target === e.currentTarget && e.newState === 'closed') dismiss();
      }}
    >
      {at.keyboard ? null : <MiniToolbar />}
      <div
        className="sheet-popup grid-menu context-panel"
        data-keyboard={at.keyboard || undefined}
        role="menu"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            close();
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const items = menuItems(e.currentTarget);
            if (!items.length) return;
            e.preventDefault();
            const i = items.indexOf(deepActiveElement() as HTMLElement);
            items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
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
    </div>
  );
}

export function GridMenu() {
  const at = useEditorSelector((e) => e.contextMenu);
  if (!at) return null;
  return <GridMenuOpen at={at} />;
}

function GridMenuOpen({ at }: { at: NonNullable<Editor['contextMenu']> }) {
  const editor = useEditor();
  const info = useFileInfo();
  const multi = editor.selection.prior.length > 0;
  const sections: MenuEntry[][] = [
    clipboardItems(editor),
    [...rowColumnItems(editor), clearContents(editor)],
    ...(multi ? [] : [[filterItem(editor), ...sortItems(editor)]]),
    multi
      ? [formatItem(editor)]
      : [formatItem(editor), ...linkItems(editor), ...dataLinkItems(editor)],
    reviewItems(editor),
    ...(multi ? [] : [[copyLinkItem(editor, info), ...changesItems(editor)]]),
  ];
  const added = extensionEntries({ instances: useSheetScope() }, 'sheets.cell');
  if (added.length > 0) sections.push(added);
  return (
    <ContextMenu
      at={at}
      label="Cell actions"
      sections={sections}
      onClose={() => editor.setContextMenu(undefined)}
    />
  );
}

// The menubar (CANVAS-STAGE-001, -002): File, Edit, View, Insert, Object, Text, Arrange and
// Help as plain text buttons, and Present at the right. With a menu open, the pointer moving
// onto another menu's name opens that one; ← and → move between open menus. Alt or F10 puts
// the keyboard here, and a menu's underlined letter opens it.
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';

import { useFileMenu } from '../../editor/ribbon/FileMenu.tsx';
import {
  Dropdown,
  MenuEntries,
  useDropdown,
  type MenuEntry as AppEntry,
} from '../../editor/ribbon/menu.tsx';
import {
  actions,
  MENUS,
  shortcutOf,
  type ActionContext,
  type MenuEntry,
  type MenuId,
} from '../actions.ts';
import type { CanvasSession } from '../session.ts';
import { useCanvasPrefs } from './prefs.ts';
import { IconButton } from '../ui/index.ts';
import { isEventFor, useEditorInstance } from '../../host.tsx';
import { extensionMenuEntries, extensionMenus } from '../../extensions/ExtensionMenus.ts';
import { useExtensions } from '../../extensions/registry.ts';
import { deepActiveElement, eventTarget } from '../../shadow.ts';

/** The registry's entries as the app's menus draw them. */
export function appEntries(list: readonly MenuEntry[], cx: ActionContext): AppEntry[] {
  return list.map((entry): AppEntry => {
    if (entry.kind === 'separator') return { type: 'divider' };
    if (entry.kind === 'submenu')
      return {
        label: entry.label,
        submenu: () => appEntries(entry.items, cx),
        disabled: entry.items.every((e) => e.kind === 'item' && !e.item.enabled),
      };
    const { item } = entry;
    return {
      label: item.label,
      note: item.shortcut,
      checked: item.checked,
      checkRole: item.checked === undefined ? undefined : 'menuitemcheckbox',
      icon: item.checked ? 'checkmark' : undefined,
      disabled: !item.enabled,
      keywords: item.action.keywords ? [...item.action.keywords] : undefined,
      run: () => {
        actions.run(item.action, cx);
      },
    };
  });
}

/** The entries of one menu now: the canvas's, then the extensions' groups for it. */
export function menuEntries(session: CanvasSession, menu: MenuId, label?: string): AppEntry[] {
  const cx: ActionContext = { session, source: 'menu' };
  const own = appEntries(actions.menu(menu, cx), cx);
  const added = label ? extensionMenuEntries(session.editor, 'canvas', label) : [];
  return added.length === 0 ? own : [...own, { type: 'divider' }, ...added];
}

function FileEntries() {
  const entries = useFileMenu();
  return <MenuEntries entries={entries()} />;
}

/** A menu of the bar: the canvas's, File, or one an extension adds (`extension:<label>`). */
type MenuKey = MenuId | 'file' | `extension:${string}`;

function MenuButton({
  session,
  id,
  label,
  letter,
  open,
  setOpen,
  keyboard,
}: {
  session: CanvasSession;
  id: MenuKey;
  label: string;
  letter: string;
  open: boolean;
  setOpen: (id: MenuKey | undefined | ((was: MenuKey | undefined) => MenuKey | undefined)) => void;
  keyboard: boolean;
}) {
  const dropdown = useDropdown();
  const button = useRef<HTMLButtonElement>(null);
  const openAtPress = useRef(false);
  const { open: shown, show, ref: popover } = dropdown;
  // The menubar's open menu drives the dropdown, before paint; both checks make a repeat run do
  // nothing.
  useLayoutEffect(() => {
    if (open && !shown && button.current) show(button.current);
    if (!open && shown) popover.current?.hidePopover();
  }, [open, shown, show, popover]);
  const at = label.indexOf(letter);
  // A command run from the menu closes it for the menubar too, or the bar would open it again.
  const state = {
    ...dropdown,
    close: () => {
      setOpen((was) => (was === id ? undefined : was));
      dropdown.close();
    },
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        role="menuitem"
        className="cv-menu-name"
        data-menu={id}
        aria-haspopup="menu"
        aria-expanded={dropdown.open}
        // The press that lets go dismisses an open menu (the popover's light dismiss); the click
        // after it opens the menu only if this one was not open at the press.
        onPointerDown={(e) => {
          e.preventDefault();
          openAtPress.current = open;
        }}
        onClick={() => {
          setOpen(openAtPress.current ? undefined : id);
          openAtPress.current = false;
        }}
        onPointerEnter={() => setOpen((was) => (was !== undefined && was !== id ? id : was))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(id);
          }
        }}
      >
        {keyboard && at >= 0 ? (
          <>
            {label.slice(0, at)}
            <u>{letter}</u>
            {label.slice(at + 1)}
          </>
        ) : (
          label
        )}
      </button>
      <Dropdown
        state={state}
        label={label}
        className={id === 'file' ? 'x-file-menu' : 'cv-menu'}
        onDismiss={() => setOpen((was) => (was === id ? undefined : was))}
      >
        {() =>
          id === 'file' ? (
            <FileEntries />
          ) : id.startsWith('extension:') ? (
            <MenuEntries entries={extensionMenuEntries(session.editor, 'canvas', label)} />
          ) : (
            <MenuEntries entries={menuEntries(session, id as MenuId, label)} />
          )
        }
      </Dropdown>
    </>
  );
}

export const Menubar = memo(function Menubar({
  session,
  present,
}: {
  session: CanvasSession;
  present: () => void;
}) {
  // Menus read the registry when they open; the bar redraws when commands are added.
  useSyncExternalStore(actions.subscribe, actions.version);
  const presentAction = actions.get('view.present');
  // An HTML tab has no components, so no Object menu (HTML-VIEW-003).
  const own = session.page ? MENUS.filter((m) => m.id !== 'object') : MENUS;
  // The extensions' menus, before Help (extensions/ExtensionMenus.ts).
  useExtensions();
  const instance = useEditorInstance();
  const added = extensionMenus(
    instance,
    'canvas',
    own.map((m) => m.label),
  ).map((label) => ({
    id: `extension:${label}` as MenuKey,
    label,
    letter: label.charAt(0),
  }));
  const help = own.findIndex((m) => m.id === 'help');
  const menus: readonly { id: MenuKey; label: string; letter: string }[] =
    added.length === 0 ? own : [...own.slice(0, help), ...added, ...own.slice(help)];
  const [open, setOpen] = useState<MenuKey>();
  const [keyboard, setKeyboard] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  // Alt (alone) or F10 puts the keyboard on the menubar, of the editor it is pressed in.
  useEffect(() => {
    let alone = false;
    const down = (e: globalThis.KeyboardEvent) => {
      if (!isEventFor(instance, e)) {
        alone = false;
        return;
      }
      alone = e.key === 'Alt' && !e.repeat;
      if (e.key === 'F10' && !e.shiftKey) {
        e.preventDefault();
        enter();
      }
    };
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Alt' && alone && isEventFor(instance, e)) {
        alone = false;
        const target = eventTarget(e);
        if (target instanceof HTMLElement && target.closest('input, textarea, [contenteditable]'))
          return;
        enter();
      }
    };
    const other = () => {
      alone = false;
    };
    const enter = () => {
      const first = bar.current?.querySelector<HTMLButtonElement>('.cv-menu-name');
      first?.focus();
      setKeyboard(true);
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', other, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', other, true);
    };
  }, [instance]);

  function names(): HTMLButtonElement[] {
    return [...(bar.current?.querySelectorAll<HTMLButtonElement>('.cv-menu-name') ?? [])];
  }

  function keys(e: KeyboardEvent<HTMLDivElement>) {
    const list = names();
    const at = list.findIndex((b) => b === deepActiveElement() || b.dataset['menu'] === open);
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.defaultPrevented && at >= 0) {
      // In an open menu, → on an item with a submenu is the submenu's.
      if (
        open &&
        e.key === 'ArrowRight' &&
        (e.target as HTMLElement).closest('[aria-haspopup]:not(.cv-menu-name)')
      )
        return;
      e.preventDefault();
      const next = list[(at + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
      next?.focus();
      if (open) setOpen(next?.dataset['menu'] as MenuKey | undefined);
      return;
    }
    if (keyboard && !open && /^[a-z]$/i.test(e.key) && !e.metaKey && !e.ctrlKey) {
      const menu = menus.find((m) => m.letter.toLowerCase() === e.key.toLowerCase());
      if (menu) {
        e.preventDefault();
        setOpen(menu.id);
      }
    }
    if (e.key === 'Escape' && !open) {
      setKeyboard(false);
      (instance.root.current ?? document).querySelector<HTMLElement>('.cv-stage')?.focus();
    }
  }

  return (
    <div
      ref={bar}
      className="cv-menubar"
      role="menubar"
      aria-label="Menus"
      onKeyDown={keys}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeyboard(false);
      }}
    >
      {menus.map((m) => (
        <MenuButton
          key={m.id}
          session={session}
          id={m.id}
          label={m.label}
          letter={m.letter}
          open={open === m.id}
          setOpen={setOpen}
          keyboard={keyboard}
        />
      ))}
      <span className="cv-menubar-end" />
      {session.page ? <RightToggle session={session} /> : null}
      <IconButton
        className="cv-present"
        icon="canvas:present"
        label="Present"
        shortcut={
          presentAction && shortcutOf(presentAction, undefined, { session, source: 'menu' })
        }
        size={28}
        onPointerDown={(e) => e.preventDefault()}
        onClick={present}
      />
    </div>
  );
});

/** An HTML tab's Right Sidebar button: shows and hides its one sidebar. */
function RightToggle({ session }: { session: CanvasSession }) {
  const { pageRight } = useCanvasPrefs();
  const action = actions.get('view.right');
  return (
    <IconButton
      icon="canvas:panel-right"
      label="Right Sidebar"
      shortcut={action && shortcutOf(action, undefined, { session, source: 'menu' })}
      size={28}
      pressed={pageRight}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => actions.run('view.right', { session, source: 'button' })}
    />
  );
}

/** The menu bar's names while the canvas opens, not yet usable. */
export function PendingMenubar({ page }: { page: boolean }) {
  const menus = page ? MENUS.filter((m) => m.id !== 'object') : MENUS;
  return (
    <div className="cv-menubar" role="menubar" aria-label="Menus" aria-disabled="true" inert>
      {menus.map((m) => (
        <button key={m.id} type="button" role="menuitem" className="cv-menu-name" disabled>
          {m.label}
        </button>
      ))}
      <span className="cv-menubar-end" />
    </div>
  );
}

// Where the ribbon's dialogs and task panes are shown. A control never keeps a dialog in its own
// state: it may be shown in the ⋯ overflow menu, which closes when it is chosen. It calls
// `openDialog` or `openPane` instead, which show it outside the ribbon, one at a time, until it
// is closed. They are kept outside React (like `panels.ts`) so that search, shortcuts and
// menus can open them too.

import { memo, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useEditorFocus } from '../editorFocus.ts';
import { Icon } from './Icon.tsx';
import { type MenuEntry, Dropdown, MenuEntries, useDropdown } from './menu.tsx';

type Render = (close: () => void) => ReactNode;

export type Pane = {
  /** Which pane: opening the one open again keeps it. */
  id: string;
  title: string;
  render: Render;
  /** A pane editing a document-specific target opens fresh when the document changes. */
  renderOnSwitch?: Render;
  /** The ⋯ menu at the pane's top right; without it, no ⋯. */
  menu?: (() => MenuEntry[]) | undefined;
  /** `dialog` for a pane that is a non-modal dialog (Name Manager); else complementary. */
  role?: 'dialog' | undefined;
};

type State = { dialog: { render: Render; key: number } | undefined; pane: Pane | undefined };

let state: State = { dialog: undefined, pane: undefined };
let opened = 0;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const useHosts = () => useSyncExternalStore(subscribe, () => state);

/**
 * Shows a dialog: `render(close)` gives its element, usually a `RibbonDialog`. One at a time:
 * opening another replaces it.
 */
export function openDialog(render: Render) {
  opened++;
  set({ ...state, dialog: { render, key: opened } });
}

export function closeDialog() {
  if (state.dialog !== undefined) set({ ...state, dialog: undefined });
}

/** Opens a task pane on the right of the grid, which narrows beside it. One at a time. */
export function openPane(pane: Pane) {
  set({ ...state, pane });
}

export function closePane() {
  if (state.pane !== undefined) set({ ...state, pane: undefined });
}

export function resetDocumentHosts(sameWorkbook: boolean) {
  const pane = sameWorkbook ? state.pane : undefined;
  set({
    dialog: undefined,
    pane: pane?.renderOnSwitch ? { ...pane, render: pane.renderOnSwitch } : pane,
  });
}

/** The open pane's ID, if any. */
export function usePaneId(): string | undefined {
  return useHosts().pane?.id;
}

/** Shows the open dialog. Rendered once, in the editor. */
export const DialogHost = memo(function DialogHost() {
  const dialog = useSyncExternalStore(subscribe, () => state.dialog);
  useEffect(() => closeDialog, []);
  if (dialog === undefined) return null;
  return <DialogSlot key={dialog.key} render={dialog.render} />;
});

function DialogSlot({ render }: { render: Render }) {
  return render(closeDialog);
}

/** Shows the open pane, beside the grid. */
export const TaskPaneHost = memo(function TaskPaneHost() {
  const pane = useSyncExternalStore(subscribe, () => state.pane);
  const focusEditor = useEditorFocus();
  // A pane already open when the grid is made again (another documentId opened) does not slide in.
  const [first, setFirst] = useState(() => state.pane?.id);
  if (pane === undefined && first !== undefined) setFirst(undefined);
  if (pane === undefined) return null;
  const close = () => {
    closePane();
    focusEditor();
  };
  return (
    <TaskPane
      key={pane.id}
      title={pane.title}
      menu={pane.menu}
      role={pane.role}
      still={pane.id === first}
      close={close}
    >
      {pane.render(close)}
    </TaskPane>
  );
});

/**
 * Excel's task pane: ~320px on the right, between the formula bar and the documentId bar; its title,
 * then ⋯ (when it has a menu) and ✕. Escape closes it when the keyboard is in it.
 */
export function TaskPane({
  title,
  menu,
  role,
  close,
  still,
  back = false,
  children,
}: {
  title: string;
  menu?: (() => MenuEntry[]) | undefined;
  role?: 'dialog' | undefined;
  close: () => void;
  still?: boolean | undefined;
  /** A pane at the pages' left closes with ← before its title, as Word's Navigation. */
  back?: boolean | undefined;
  children: ReactNode;
}) {
  const more = useDropdown();
  const moreButton = useRef<HTMLButtonElement>(null);
  return (
    <aside
      className="x-pane"
      role={role}
      aria-label={title}
      data-still={still || undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="x-pane-header" data-back={back || undefined}>
        {back && (
          <button
            type="button"
            className="x-pane-button"
            aria-label="Close"
            data-tip="Close"
            onPointerDown={(e) => e.preventDefault()}
            onClick={close}
          >
            <Icon icon="layout:back" />
          </button>
        )}
        <h2>{title}</h2>
        {menu === undefined ? null : (
          <>
            <button
              ref={moreButton}
              type="button"
              className="x-pane-button"
              aria-label="More options"
              aria-haspopup="menu"
              onPointerDown={(e) => e.preventDefault()}
              onClick={(e) => more.toggle(e.currentTarget)}
            >
              <Icon icon="more" />
            </button>
            <Dropdown state={more} label={`${title} options`}>
              {() => <MenuEntries entries={menu()} />}
            </Dropdown>
          </>
        )}
        {!back && (
          <button
            type="button"
            className="x-pane-button"
            aria-label="Close"
            onPointerDown={(e) => e.preventDefault()}
            onClick={close}
          >
            <Icon icon="dismiss" />
          </button>
        )}
      </header>
      <div className="x-pane-body">{children}</div>
    </aside>
  );
}

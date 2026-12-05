// Where the ribbon's dialogs and task panes are shown. A control never keeps a dialog in its own
// state: it may be shown in the ⋯ overflow menu, which closes when it is chosen. It calls
// `openDialog` or `openPane` instead, which show it outside the ribbon, one at a time, until it
// is closed. They are kept outside React (like `panels.ts`) so that search, shortcuts and
// menus can open them too.

import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useEditor } from '../editor.tsx';
import { Icon } from './Icon.tsx';
import { type MenuEntry, Dropdown, MenuEntries, useDropdown } from './menu.tsx';

type Render = (close: () => void) => ReactNode;
type Back = (close: () => void) => void;

export type Pane = {
  /** Which pane: opening the one open again keeps it. */
  id: string;
  title: string;
  heading?: string | undefined;
  back?: Back | undefined;
  render: Render;
  /** The ⋯ menu at the pane's top right; without it, no ⋯. */
  menu?: (() => MenuEntry[]) | undefined;
  /** `dialog` for a pane that is a non-modal dialog (Name Manager); else complementary. */
  role?: 'dialog' | undefined;
  /** Handles a request to close the pane, for example to confirm discarding edits. */
  onClose?: ((close: () => void) => void) | undefined;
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

/** The open pane's ID, if any. */
export function usePaneId(): string | undefined {
  return useHosts().pane?.id;
}

/** Shows the open dialog. Rendered once, in the editor. */
export function DialogHost() {
  const { dialog } = useHosts();
  useEffect(() => closeDialog, []);
  if (dialog === undefined) return null;
  return <DialogSlot key={dialog.key} render={dialog.render} />;
}

function DialogSlot({ render }: { render: Render }) {
  return render(closeDialog);
}

/** Shows the open pane, beside the grid. */
export function TaskPaneHost() {
  const { pane } = useHosts();
  const { focusGrid } = useEditor();
  // A pane already open when the grid is made again (another sheet opened) does not slide in.
  const [first, setFirst] = useState(() => state.pane?.id);
  if (pane === undefined && first !== undefined) setFirst(undefined);
  if (pane === undefined) return null;
  const close = () => {
    closePane();
    focusGrid();
  };
  return (
    <TaskPane
      key={pane.id}
      title={pane.title}
      heading={pane.heading}
      back={pane.back}
      menu={pane.menu}
      role={pane.role}
      still={pane.id === first}
      close={() => (pane.onClose ? pane.onClose(close) : close())}
    >
      {pane.render(close)}
    </TaskPane>
  );
}

/**
 * Excel's task pane: ~320px on the right, between the formula bar and the sheet bar; its title,
 * then ⋯ (when it has a menu) and ✕. Escape closes it when the keyboard is in it.
 */
export function TaskPane({
  title,
  heading,
  back,
  menu,
  role,
  close,
  still,
  children,
}: {
  title: string;
  heading?: string | undefined;
  back?: Back | undefined;
  menu?: (() => MenuEntry[]) | undefined;
  role?: 'dialog' | undefined;
  close: () => void;
  still?: boolean | undefined;
  children: ReactNode;
}) {
  const editor = useEditor();
  const more = useDropdown();
  const moreButton = useRef<HTMLButtonElement>(null);
  return (
    <aside
      className="x-pane"
      role={role}
      aria-label={title}
      data-still={still || undefined}
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
        const key = e.key.toLowerCase();
        // A text field in a pane still has its own typing history.
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.matches(
              'textarea, input:not([type=checkbox]):not([type=radio]):not([type=button])',
            ))
        )
          return;
        if (key !== 'z' && (key !== 'y' || e.shiftKey)) return;
        e.preventDefault();
        e.stopPropagation();
        if (key === 'y' || e.shiftKey) editor.redo();
        else editor.undo();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="x-pane-header">
        {back === undefined ? null : (
          <button
            type="button"
            className="x-pane-button x-pane-back-button"
            aria-label="Back"
            onClick={() => back(close)}
          >
            <Icon icon="chevron-left" size={16} />
          </button>
        )}
        <h2>{heading ?? title}</h2>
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
        <button
          type="button"
          className="x-pane-button"
          aria-label="Close"
          onPointerDown={(e) => e.preventDefault()}
          onClick={close}
        >
          <Icon icon="dismiss" />
        </button>
      </header>
      <div className="x-pane-body">{children}</div>
    </aside>
  );
}

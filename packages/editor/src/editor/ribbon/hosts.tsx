// Where the ribbon's dialogs and task panes are shown. A control never keeps a dialog in its own
// state: it may be shown in the ⋯ overflow menu, which closes when it is chosen. It calls
// `openDialog` or `openPane` instead, which show it outside the ribbon, one at a time, until it
// is closed. They are kept outside React (like `panels.ts`) so that search, shortcuts and
// menus can open them too. Each editor on a page has its own (`hostsOf`).

import { memo, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { currentEditor, type EditorInstance, instanceOf, useEditorInstance } from '../../host.tsx';
import { useEditorFocus } from '../editorFocus.ts';
import { useRibbonEnv } from './env.ts';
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
  /** A pane editing a document-specific target opens fresh when the document changes. */
  renderOnSwitch?: Render;
  /** The ⋯ menu at the pane's top right; without it, no ⋯. */
  menu?: (() => MenuEntry[]) | undefined;
  /** `dialog` for a pane that is a non-modal dialog (Name Manager); else complementary. */
  role?: 'dialog' | undefined;
  /** Handles a request to close the pane, for example to confirm discarding edits. */
  onClose?: ((close: () => void) => void) | undefined;
};

type State = { dialog: { render: Render; key: number } | undefined; pane: Pane | undefined };

/**
 * A place for one dialog and one pane. Docs (and canvases) have the one below; a sheet has its
 * own (`sheet/ribbon/hosts.tsx`), shown inside `.sheet-surface`, so neither sees the other's.
 */
export function createHosts() {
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

  /**
   * Shows a dialog: `render(close)` gives its element, usually a `RibbonDialog`. One at a time:
   * opening another replaces it.
   */
  function showDialog(render: Render) {
    opened++;
    set({ ...state, dialog: { render, key: opened } });
  }

  function hideDialog() {
    if (state.dialog !== undefined) set({ ...state, dialog: undefined });
  }

  /** Opens a task pane on the right of the grid, which narrows beside it. One at a time. */
  function showPane(pane: Pane) {
    set({ ...state, pane });
  }

  function hidePane() {
    if (state.pane !== undefined) set({ ...state, pane: undefined });
  }

  function resetDocumentHosts(sameWorkbook: boolean) {
    const pane = sameWorkbook ? state.pane : undefined;
    set({
      dialog: undefined,
      pane: pane?.renderOnSwitch ? { ...pane, render: pane.renderOnSwitch } : pane,
    });
  }

  /** The open pane's ID, if any. */
  function useOpenPaneId(): string | undefined {
    return useSyncExternalStore(subscribe, () => state).pane?.id;
  }

  /** Shows the open dialog. Rendered once, in the editor. */
  const DialogPlace = memo(function DialogPlace() {
    const dialog = useSyncExternalStore(subscribe, () => state.dialog);
    useEffect(() => hideDialog, []);
    if (dialog === undefined) return null;
    return <DialogSlot key={dialog.key} render={dialog.render} />;
  });

  function DialogSlot({ render }: { render: Render }) {
    return render(hideDialog);
  }

  /** Shows the open pane, beside the grid. */
  const TaskPanePlace = memo(function TaskPanePlace() {
    const pane = useSyncExternalStore(subscribe, () => state.pane);
    const focusEditor = useEditorFocus();
    // A pane already open when the grid is made again (another documentId opened) does not slide in.
    const [first, setFirst] = useState(() => state.pane?.id);
    if (pane === undefined && first !== undefined) setFirst(undefined);
    if (pane === undefined) return null;
    const close = () => {
      hidePane();
      focusEditor();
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
  });

  return {
    openDialog: showDialog,
    closeDialog: hideDialog,
    openPane: showPane,
    closePane: hidePane,
    resetDocumentHosts,
    usePaneId: useOpenPaneId,
    DialogHost: DialogPlace,
    TaskPaneHost: TaskPanePlace,
    subscribe,
    /** The dialog and pane open now. */
    current: () => state,
  };
}

export type Hosts = ReturnType<typeof createHosts>;

/** `editor`'s dialog and pane. */
export function hostsOf(editor: Pick<EditorInstance, 'instances'>): Hosts {
  return instanceOf(editor, createHosts, createHosts);
}

/** This editor's dialog and pane: `openDialog` and the others, for it. */
export function useHosts(): Hosts {
  return hostsOf(useEditorInstance());
}

// For a caller with no editor of its own: they act in the editor the person works in.

/** Shows a dialog in `editor` (`createHosts`): by default the one the person works in. */
export function openDialog(render: Render, editor: EditorInstance = currentEditor()) {
  hostsOf(editor).openDialog(render);
}

export function closeDialog(editor: EditorInstance = currentEditor()) {
  hostsOf(editor).closeDialog();
}

/** Opens a task pane in `editor`: by default the one the person works in. */
export function openPane(pane: Pane, editor: EditorInstance = currentEditor()) {
  hostsOf(editor).openPane(pane);
}

export function closePane(editor: EditorInstance = currentEditor()) {
  hostsOf(editor).closePane();
}

/** The open pane's ID in this editor, if any. */
export function usePaneId(): string | undefined {
  const { subscribe, current } = useHosts();
  return useSyncExternalStore(subscribe, current).pane?.id;
}

/** Shows this editor's open dialog. Rendered once, in the editor. */
export function DialogHost() {
  const { DialogHost: Shown } = useHosts();
  return <Shown />;
}

/** Shows this editor's open pane, beside the grid. */
export function TaskPaneHost() {
  const { TaskPaneHost: Shown } = useHosts();
  return <Shown />;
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
  /** `true` closes with ← before the title (Navigation); a callback adds a Back button before ✕. */
  back?: boolean | Back | undefined;
  menu?: (() => MenuEntry[]) | undefined;
  role?: 'dialog' | undefined;
  close: () => void;
  still?: boolean | undefined;
  children: ReactNode;
}) {
  const { undo, redo } = useRibbonEnv();
  const more = useDropdown();
  const moreButton = useRef<HTMLButtonElement>(null);
  const backCloses = back === true;
  return (
    <aside
      className="x-pane"
      role={role}
      aria-label={title}
      data-still={still || undefined}
      onKeyDownCapture={(e) => {
        if (!undo || !redo || e.nativeEvent.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey)
          return;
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
        if (key === 'y' || e.shiftKey) redo();
        else undo();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="x-pane-header" data-back={backCloses || undefined}>
        {backCloses ? (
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
        ) : typeof back === 'function' ? (
          <button
            type="button"
            className="x-pane-button x-pane-back-button"
            aria-label="Back"
            onClick={() => back(close)}
          >
            <Icon icon="chevron-left" size={16} />
          </button>
        ) : null}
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
        {!backCloses && (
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

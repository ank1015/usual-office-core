import { colorEntries } from '../editor/ribbon/home/colors.tsx';
import { load } from '@usual-office/core';
import { Document } from '@usual-office/core/docs';
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { EditorStoreContext as SheetStoreContext } from '../sheet/editorContext.ts';
import { copiedSheet, copySheet } from '../sheet/sheetClipboard.ts';
import { useFileInfo } from '../editor/fileInfo.ts';
import {
  Button,
  MenuButton,
  RibbonDialog,
  RibbonField,
  openDialog,
} from '../editor/ribbon/controls.tsx';
import { Icon } from '../editor/ribbon/Icon.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { ObjectMenu, useObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { openFromDevice } from '../file/openFromDevice.ts';
import { showToast } from '../editor/toast.tsx';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { showChanges } from '../sheet/history/request.ts';
import { isBuiltIn } from '../extensions/registry.ts';
import {
  isEventFor,
  linkTo,
  useEditorHost,
  useEditorInstance,
  useInstance,
  useNavigate,
  useRoute,
  useSession,
} from '../host.tsx';
import type { Session } from '@usual-office/session';
import { type DocGroup, newGroupName, type TabFile as FileRecord } from '../workbook/files.ts';
import {
  addDocument,
  addSheet,
  setSheetAppearance,
  setDocumentColor,
  createGroup,
  duplicateDocument,
  moveDocument,
  reorderSheet,
  showSheets,
  moveGroup,
  moveToGroup,
  removeDocument,
  renameDocument,
  renameGroup,
  ungroup,
} from '../workbook/tabOps.ts';
import { spriteHref } from '../ui/assets.ts';

/** A tab's icon in the tab list and its menus. */
const tabIcon = (d: FileRecord) =>
  d.sheet
    ? 'page:sheet'
    : d.kind === 'canvas'
      ? 'canvas:canvas'
      : d.kind === 'html'
        ? 'canvas:html'
        : d.kind === 'slides'
          ? 'slides:slides'
          : 'layout:docx';
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Shows what went wrong in this editor's toast. */
function useReport() {
  const editor = useEditorInstance();
  return useCallback((e: unknown) => showToast(message(e), editor), [editor]);
}

/** Whether the document tabs are folded away, for every workbook the editor shows. */
class TabsHidden {
  hidden = false;
  readonly listeners = new Set<() => void>();
  readonly subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  readonly get = () => this.hidden;
  readonly set = (value: boolean) => {
    this.hidden = value;
    for (const f of this.listeners) f();
  };
}
/** This editor's: whether its tabs are folded away, and folding them. */
function useTabsHidden(): [boolean, (hidden: boolean) => void] {
  const state = useInstance(TabsHidden, () => new TabsHidden());
  return [useSyncExternalStore(state.subscribe, state.get), state.set];
}

/** What the tab bar shows: a document not in a group, or a group with its documents. */
type Item =
  { kind: 'doc'; doc: FileRecord } | { kind: 'group'; group: DocGroup; docs: FileRecord[] };

function itemsOf(docs: FileRecord[]): Item[] {
  const items: Item[] = [];
  for (const doc of docs) {
    const group = doc.group;
    if (!group) items.push({ kind: 'doc', doc });
    else if (!items.some((i) => i.kind === 'group' && i.group.id === group.id))
      items.push({ kind: 'group', group, docs: docs.filter((d) => d.group?.id === group.id) });
  }
  return items;
}

/** What is being dragged: a document's tab or a group's. */
type Drag = { doc: string } | { group: string };

export const DocumentTabs = memo(function DocumentTabs({
  structureProtected,
  protectedSheets,
  manageProtection,
}: {
  structureProtected: boolean;
  protectedSheets: string[];
  manageProtection: (id: string) => void;
}) {
  const navigate = useNavigate();
  const info = useFileInfo();
  const route = useRoute();
  const host = useEditorHost();
  const editor = useEditorInstance();
  const session = useSession();
  const report = useReport();
  const sheetStore = useContext(SheetStoreContext);
  const docMenu = useObjectMenu();
  const groupMenu = useObjectMenu();
  const [target, setTarget] = useState('');
  const [groupTarget, setGroupTarget] = useState('');
  const [editing, setEditing] = useState('');
  /** The group's menu: its documents under its tab, or its right-click menu. */
  const [groupMenuKind, setGroupMenuKind] = useState<'list' | 'context'>('list');
  const strip = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState({ left: false, right: false });
  const [renameError, setRenameError] = useState('');
  const savingName = useRef(false);
  const beginRename = useCallback((id: string) => {
    setRenameError('');
    setEditing(id);
  }, []);
  const measureTabs = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
    setScroll((previous) =>
      previous.left === left && previous.right === right ? previous : { left, right },
    );
  }, []);
  const drag = useRef<Drag | null>(null);
  const [tabsHidden, setHidden] = useTabsHidden();
  // The tab asked for is selected at once; its document follows when it is ready.
  const showing =
    route.page === 'doc' && route.book === info?.book && route.id ? route.id : info?.id;
  useLayoutEffect(() => {
    if (!info?.docs.some((d) => d.id === showing)) return;
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [showing, info?.docs]);
  // Observed again when the tab list changes (a tab shown, hidden, grouped), not on every render.
  const tabList = info?.docs;
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el || tabsHidden || !tabList) return;
    const observer = new ResizeObserver(measureTabs);
    observer.observe(el);
    for (const tab of el.children) observer.observe(tab);
    measureTabs();
    return () => observer.disconnect();
  }, [tabsHidden, tabList, measureTabs]);
  useLayoutEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  useEffect(() => {
    if (!info) return;
    // Asked for by a sheet's menu (Rename Sheet), sent to this editor's root.
    const rename = () => {
      if (showing && !structureProtected) beginRename(showing);
    };
    const root = editor.root.current ?? window;
    // The keys pressed in this editor, not in another on the page.
    const keys = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        !isEventFor(editor, e) ||
        editor.root.current?.querySelector('dialog[open]')
      )
        return;
      const current = route.id ?? showing;
      const sheet = info.docs.find((d) => d.id === current)?.sheet;
      if (sheet && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        info.saveNow();
        return;
      }
      const page = e.ctrlKey && ['PageUp', 'PageDown'].includes(e.key);
      const arrow = e.ctrlKey && e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key);
      const alt =
        sheet && e.altKey && ['ArrowDown', 'ArrowUp'].includes(e.key) && !e.defaultPrevented;
      if (!page && !arrow && !alt) return;
      const visible = info.docs.filter((d) => !d.hidden);
      const direction = ['ArrowRight', 'PageDown', 'ArrowDown'].includes(e.key) ? 1 : -1;
      const next = visible[visible.findIndex((d) => d.id === current) + direction];
      e.preventDefault();
      if (next) navigate({ page: 'doc', book: info.book, id: next.id });
    };
    window.addEventListener('keydown', keys);
    root.addEventListener('rename-sheet', rename);
    return () => {
      window.removeEventListener('keydown', keys);
      root.removeEventListener('rename-sheet', rename);
    };
  }, [info, showing, beginRename, structureProtected, navigate, editor, route.id]);
  if (!info) return null;
  const file = info;
  const { book, docs } = file;
  const items = itemsOf(docs.filter((d) => !d.hidden));
  const open = (doc: string) => {
    if (doc !== showing) navigate({ page: 'doc', book, id: doc });
  };
  async function add() {
    await load({ engines: ['docs'] });
    using blank = Document.create();
    open((await addDocument(session, blank.toJson())).id);
  }
  const newGroup = (ticked: string[] = []) =>
    openDialog((close) => (
      <NewGroupDialog docs={docs} ticked={ticked} close={close} session={session} open={open} />
    ));
  const adding = (): MenuEntry[] => [
    { label: 'New Document', icon: 'layout:new', run: () => void add().catch(report) },
    {
      label: 'New Sheet',
      disabled: structureProtected,
      icon: 'page:sheet',
      run: () =>
        void addSheet(session)
          .then((d) => open(d.id))
          .catch(report),
    },
    {
      label: 'New Canvas',
      icon: 'canvas:canvas',
      run: () =>
        void import('../canvas/shell/newCanvas.ts')
          .then(({ addBlankCanvas }) => addBlankCanvas(session))
          .then((d) => open(d.id))
          .catch(report),
    },
    {
      label: 'New HTML Page',
      icon: 'canvas:html',
      run: () =>
        void import('../canvas/shell/newCanvas.ts')
          .then(({ addBlankHtml }) => addBlankHtml(session))
          .then((d) => open(d.id))
          .catch(report),
    },
    {
      label: 'New Presentation',
      icon: 'slides:slides',
      run: () =>
        void import('../slides/newSlides.ts')
          .then(({ addBlankSlides }) => addBlankSlides(session))
          .then((d) => open(d.id))
          .catch(report),
    },
    {
      label: 'Upload From Device…',
      icon: 'layout:upload',
      run: () => openFromDevice(navigate, { backend: session.backend, into: session }),
    },
    { label: 'New Group…', icon: 'tabs:group', run: () => newGroup() },
  ];
  const docItem = (d: FileRecord): MenuEntry => ({
    label: d.name,
    checked: d.id === showing,
    icon: tabIcon(d),
    run: () => open(d.id),
  });
  const move = (docId: string, to: number) => void moveDocument(session, docId, to).catch(report);
  const doc = docs.find((d) => d.id === target);
  const group = items.find(
    (i): i is Extract<Item, { kind: 'group' }> => i.kind === 'group' && i.group.id === groupTarget,
  );

  /** A document's own commands (DOCS-BOOK-005, DOCS-BOOK-008). */
  function docEntries(d: FileRecord): MenuEntry[] {
    const sheet = d.sheet;
    const fixed = !!sheet && structureProtected;
    const members = docs.filter((x) => !x.hidden && (!d.group || x.group?.id === d.group.id));
    const at = members.indexOf(d);
    const left = members[at - 1];
    const right = members[at + 1];
    const others = items.filter(
      (i): i is Extract<Item, { kind: 'group' }> =>
        i.kind === 'group' && i.group.id !== d.group?.id,
    );
    const rename: MenuEntry = {
      label: sheet ? 'Rename…' : 'Rename',
      disabled: fixed,
      icon: sheet ? undefined : 'layout:rename',
      run: () =>
        d.group
          ? openDialog((close) => (
              <NameDialog
                title={sheet ? 'Rename Sheet' : 'Rename Document'}
                label="Name"
                value={d.name}
                close={close}
                save={(name) => renameDocument(session, d.id, name)}
              />
            ))
          : beginRename(d.id),
    };
    const duplicate: MenuEntry = {
      label: 'Duplicate',
      disabled: fixed,
      icon: sheet ? undefined : 'copy',
      run: () =>
        void duplicateDocument(session, d.id)
          .then((copy) => open(copy.id))
          .catch(report),
    };
    const remove: MenuEntry = {
      label: 'Delete',
      icon: 'layout:delete-file',
      disabled: fixed || docs.length < 2,
      run: () =>
        openDialog((close) => (
          <DeleteDialog
            file={d}
            onClose={close}
            onDelete={async () => {
              await file.flush();
              await removeDocument(session, d.id);
            }}
          />
        )),
    };
    const groups: MenuEntry[] = [
      {
        label: 'Move to Group',
        disabled: fixed,
        icon: 'tabs:group',
        submenu: () => [
          ...others.map((g): MenuEntry => ({
            label: g.group.name,
            icon: 'tabs:group',
            run: () => void moveToGroup(session, d.id, g.group.id).catch(report),
          })),
          ...(others.length ? [{ type: 'divider' } as const] : []),
          { label: 'New Group…', icon: 'add', run: () => newGroup([d.id]) },
        ],
      },
      ...(d.group
        ? [
            {
              label: 'Remove from Group',
              disabled: fixed,
              icon: 'tabs:ungroup',
              run: () => void moveToGroup(session, d.id, null).catch(report),
            },
          ]
        : []),
    ];
    if (!sheet) {
      // Move past a whole group when this document is outside it.
      const leftTo = !left
        ? -1
        : d.group || !left.group
          ? left.tab
          : docs.findIndex((x) => x.group?.id === left.group?.id);
      const rightTo = !right
        ? -1
        : d.group || !right.group
          ? right.tab
          : docs.findLastIndex((x) => x.group?.id === right.group?.id);
      return [
        rename,
        duplicate,
        { label: 'Move Left', icon: 'tabs:left', disabled: !left, run: () => move(d.id, leftTo) },
        {
          label: 'Move Right',
          icon: 'tabs:right',
          disabled: !right,
          run: () => move(d.id, rightTo),
        },
        {
          label: 'Tab Color',
          disabled: fixed,
          submenu: () =>
            colorEntries({
              value: d.color ?? undefined,
              none: 'No Color',
              onPick: (color) => void setDocumentColor(session, d.id, color).catch(report),
            }),
        },
        ...groups,
        ...(docs.length > 1 ? [remove] : []),
      ];
    }
    return [
      {
        label: 'Insert',
        disabled: fixed,
        icon: 'add',
        run: () =>
          void addSheet(session, undefined, d.id)
            .then((tab) => open(tab.id))
            .catch(report),
      },
      remove,
      {
        label: 'Hide',
        disabled: fixed || docs.filter((t) => t.sheet && !t.hidden).length < 2,
        run: () => void setSheetAppearance(session, { type: 'hideSheet', sheet }).catch(report),
      },
      {
        label: 'Unhide…',
        disabled: fixed || !docs.some((t) => t.hidden),
        run: () =>
          openDialog((close) => (
            <UnhideDialog session={session} docs={docs} close={close} open={open} />
          )),
      },
      duplicate,
      { type: 'divider' },
      {
        label: 'Copy Sheet',
        icon: 'copy',
        disabled: !sheetStore,
        run: () => {
          const sheetEditor = sheetStore?.get();
          if (sheetEditor) copySheet(sheetEditor.workbook.copySheet(sheet));
        },
      },
      {
        label: 'Paste Sheet',
        icon: 'paste',
        disabled: fixed || copiedSheet() === undefined,
        run: () => {
          const snapshot = copiedSheet();
          if (snapshot !== undefined)
            void addSheet(session, snapshot)
              .then((tab) => open(tab.id))
              .catch(report);
        },
      },
      { type: 'divider' },
      rename,
      {
        label: 'Reorder…',
        disabled: fixed,
        run: () =>
          openDialog((close) => (
            <ReorderSheetDialog session={session} docs={docs} sheet={d} close={close} />
          )),
      },
      {
        label: 'Tab Color',
        disabled: fixed,
        submenu: () =>
          colorEntries({
            value: d.color ?? undefined,
            none: 'No Color',
            onPick: (color) =>
              void setSheetAppearance(session, { type: 'setSheetColor', sheet, color }).catch(
                report,
              ),
          }),
      },
      { type: 'divider' },
      ...groups,
      { type: 'divider' },
      {
        label: 'Manage Protection',
        icon: 'page:sheet',
        run: () => {
          manageProtection(sheet);
          open(d.id);
        },
      },
      {
        label: 'Copy Link To This Sheet',
        icon: 'insert:link',
        run: () => {
          const link = linkTo(host, { book, id: d.id });
          void navigator.clipboard.writeText(link).catch(report);
        },
      },
      // The built-in changes' (extensions/builtIns.ts).
      ...(isBuiltIn(editor, 'usual-office.changes')
        ? [
            {
              label: 'Show Changes',
              icon: 'review:show-changes',
              run: () => {
                open(d.id);
                showChanges(editor, { scope: 'sheet', sheet });
              },
            },
          ]
        : []),
    ];
  }
  const groupCommands = (g: DocGroup): MenuEntry[] => [
    {
      label: 'Rename Group…',
      icon: 'layout:rename',
      run: () =>
        openDialog((close) => (
          <NameDialog
            title="Rename Group"
            label="Name"
            value={g.name}
            close={close}
            save={(name) => renameGroup(session, g.id, name)}
          />
        )),
    },
    {
      label: 'Ungroup',
      icon: 'tabs:ungroup',
      run: () => void ungroup(session, g.id).catch(report),
    },
  ];
  function focusTab(from: HTMLElement, step: number) {
    const tabs = [...(strip.current?.querySelectorAll<HTMLElement>('[role=tab]') ?? [])];
    tabs[(tabs.indexOf(from) + step + tabs.length) % tabs.length]?.focus();
  }
  const dragging = (what: Drag) => (e: React.DragEvent) => {
    drag.current = what;
    e.dataTransfer.setData('text/plain', 'doc' in what ? what.doc : what.group);
    e.dataTransfer.effectAllowed = 'move';
  };
  const dragOver = (e: React.DragEvent) => {
    if (drag.current) e.preventDefault();
  };
  const dragEnd = () => {
    drag.current = null;
  };
  /** Dropped on a document's tab, or with `group`, on a group's tab. */
  function drop(e: React.DragEvent, onto: FileRecord, into?: DocGroup) {
    e.preventDefault();
    const what = drag.current;
    drag.current = null;
    if (!what) return;
    if ('doc' in what) {
      if (into) void moveToGroup(session, what.doc, into.id).catch(report);
      else if (what.doc !== onto.id) move(what.doc, onto.tab);
    } else if (what.group !== into?.id) {
      void moveGroup(session, what.group, onto.id).catch(report);
    }
  }

  return (
    <>
      {tabsHidden ? (
        <MenuButton
          label="All Documents"
          icon="tabs:list"
          chevron={false}
          menu={() => [
            ...items.map((i): MenuEntry =>
              i.kind === 'doc'
                ? docItem(i.doc)
                : {
                    label: i.group.name,
                    icon: 'tabs:group',
                    checked: i.docs.some((d) => d.id === showing),
                    submenu: () => i.docs.map(docItem),
                  },
            ),
            { type: 'divider' },
            { label: 'New', icon: 'add', submenu: adding },
            { label: 'Expand Tabs', icon: 'tabs:expand', run: () => setHidden(false) },
          ]}
        />
      ) : (
        <Button label="Hide Document Tabs" icon="tabs:list" onClick={() => setHidden(true)} />
      )}
      <div
        ref={strip}
        className="doc-tabs"
        role="tablist"
        aria-label="Documents"
        hidden={tabsHidden}
        data-scroll-left={sheetStore && scroll.left ? '' : undefined}
        data-scroll-right={sheetStore && scroll.right ? '' : undefined}
        onScroll={measureTabs}
        onWheel={(e) => {
          // A mouse wheel scrolls the tabs that do not fit sideways; a touchpad already does.
          if (e.deltaX === 0 && e.deltaY !== 0) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {items.map((item, n) => {
          if (item.kind === 'group') {
            const { group: g, docs: members } = item;
            const current = members.find((d) => d.id === showing);
            const first = members[0];
            if (!first) return null;
            const openList = (el: HTMLElement) => {
              setGroupTarget(g.id);
              setGroupMenuKind('list');
              groupMenu.state.show(el);
            };
            return (
              <button
                key={g.id}
                role="tab"
                type="button"
                className="doc-group-tab"
                aria-haspopup="menu"
                aria-selected={!!current}
                aria-label={current ? `${g.name}: ${current.name}` : g.name}
                tabIndex={current || (!showing && n === 0) ? 0 : -1}
                draggable
                onClick={(e) => openList(e.currentTarget)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    focusTab(e.currentTarget, e.key === 'ArrowLeft' ? -1 : 1);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    openList(e.currentTarget);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setGroupTarget(g.id);
                  setGroupMenuKind('context');
                  groupMenu.open(e.clientX, e.clientY);
                }}
                onDragStart={dragging({ group: g.id })}
                onDragOver={dragOver}
                onDrop={(e) => drop(e, first, g)}
                onDragEnd={dragEnd}
              >
                <Icon icon="tabs:group" size={16} />
                <span className="doc-group-name">{current ? current.name : g.name}</span>
                <span className="doc-group-chevron">
                  <Icon icon="chevron-down" size={12} />
                </span>
              </button>
            );
          }
          const d = item.doc;
          return editing === d.id ? (
            <input
              key={d.id}
              ref={input}
              aria-label={d.sheet ? 'Sheet name' : 'Document name'}
              defaultValue={d.name}
              maxLength={d.sheet ? 31 : undefined}
              aria-invalid={renameError !== '' || undefined}
              onChange={() => setRenameError('')}
              onBlur={(e) => {
                if (savingName.current) return;
                const value = e.currentTarget.value.trim();
                setEditing('');
                setRenameError('');
                if (value && value !== d.name)
                  void renameDocument(session, d.id, value).catch(report);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.currentTarget.value = d.name;
                  e.currentTarget.blur();
                }
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (savingName.current) return;
                const value = e.currentTarget.value.trim();
                if (!d.sheet || value === d.name) {
                  e.currentTarget.blur();
                  return;
                }
                savingName.current = true;
                void renameDocument(session, d.id, value)
                  .then(() => setEditing(''))
                  .catch((error: unknown) => setRenameError(message(error)))
                  .finally(() => {
                    savingName.current = false;
                  });
              }}
            />
          ) : (
            <button
              key={d.id}
              role="tab"
              type="button"
              tabIndex={d.id === showing ? 0 : -1}
              aria-selected={d.id === showing}
              draggable={!d.sheet || !structureProtected}
              data-sheet-id={d.sheet}
              data-tab-colour={d.color ? '' : undefined}
              style={
                d.color ? ({ '--sheet-tab-colour': d.color } as React.CSSProperties) : undefined
              }
              onMouseDown={(e) => {
                if (editing && e.button === 0) {
                  input.current?.blur();
                  open(d.id);
                }
              }}
              onDoubleClick={() => {
                if (d.sheet && !structureProtected) beginRename(d.id);
              }}
              onClick={() => open(d.id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                focusTab(e.currentTarget, e.key === 'ArrowLeft' ? -1 : 1);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (sheetStore && d.sheet) open(d.id);
                setTarget(d.id);
                docMenu.open(e.clientX, e.clientY);
              }}
              onDragStart={dragging({ doc: d.id })}
              onDragOver={dragOver}
              onDrop={(e) => drop(e, d)}
              onDragEnd={dragEnd}
            >
              <Icon icon={tabIcon(d)} size={14} />
              {d.sheet && protectedSheets.includes(d.sheet) && (
                <svg width="13" height="13" role="img" aria-label="Protected sheet">
                  <use href={spriteHref('protection:lock')} />
                </svg>
              )}
              <span className="workbook-tab-name" data-name={d.name}>
                {d.name}
              </span>
            </button>
          );
        })}
      </div>
      {editing && renameError && (
        <p className="sheet-rename-error" role="alert">
          {renameError}
        </p>
      )}
      {!tabsHidden && <MenuButton label="Add Document" icon="add" chevron={false} menu={adding} />}
      {doc && (
        <ObjectMenu
          menu={docMenu}
          label={doc.sheet ? 'Sheet ' + doc.name : 'Document options'}
          entries={() => docEntries(doc)}
        />
      )}
      {group && (
        <ObjectMenu
          menu={groupMenu}
          label={groupMenuKind === 'list' ? group.group.name : 'Group options'}
          entries={() => {
            if (groupMenuKind === 'list')
              return [
                ...group.docs.map(docItem),
                { type: 'divider' },
                ...groupCommands(group.group),
              ];
            const current = group.docs.find((d) => d.id === showing);
            return [
              ...(current ? [...docEntries(current), { type: 'divider' } as const] : []),
              ...groupCommands(group.group),
            ];
          }}
        />
      )}
    </>
  );
});

/** Asks for a name: Rename Group, and Rename for a document in a group. */
function NameDialog({
  title,
  label,
  value,
  close,
  save,
}: {
  title: string;
  label: string;
  value: string;
  close: () => void;
  save: (name: string) => Promise<unknown>;
}) {
  const [name, setName] = useState(value);
  const [error, setError] = useState<string>();
  return (
    <RibbonDialog
      title={title}
      className="doc-group-dialog"
      close={close}
      disabled={!name.trim()}
      submit={() =>
        void save(name.trim())
          .then(close)
          .catch((e: unknown) => setError(message(e)))
      }
    >
      <RibbonField label={label}>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </RibbonField>
      {error !== undefined && <p role="alert">{error}</p>}
    </RibbonDialog>
  );
}

/** New Group…: a name and the documents to put in it (DOCS-BOOK-008). */
function NewGroupDialog({
  session,
  docs,
  ticked,
  close,
  open,
}: {
  session: Session;
  docs: FileRecord[];
  ticked: string[];
  close: () => void;
  open: (doc: string) => void;
}) {
  const [name, setName] = useState(() => newGroupName(docs));
  const [chosen, setChosen] = useState(() => new Set(ticked));
  const [error, setError] = useState<string>();
  return (
    <RibbonDialog
      title="New Group"
      className="doc-group-dialog"
      close={close}
      disabled={!name.trim() || chosen.size === 0}
      submit={() => {
        const ids = docs.filter((d) => chosen.has(d.id)).map((d) => d.id);
        void createGroup(session, name.trim(), ids)
          .then(() => {
            close();
            if (ids[0]) open(ids[0]);
          })
          .catch((e: unknown) => setError(message(e)));
      }}
    >
      <RibbonField label="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </RibbonField>
      <div className="ribbon-field">
        <span id="doc-group-documents">Documents</span>
        <div className="doc-group-choices" role="group" aria-labelledby="doc-group-documents">
          {docs.map((d) => (
            <label key={d.id}>
              <input
                type="checkbox"
                checked={chosen.has(d.id)}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(d.id);
                  else next.delete(d.id);
                  setChosen(next);
                }}
              />
              <Icon icon={tabIcon(d)} size={16} />
              <span className="doc-group-doc">{d.name}</span>
              {d.group && (
                <span className="doc-group-of">
                  <Icon icon="tabs:group" size={14} />
                  {d.group.name}
                </span>
              )}
            </label>
          ))}
        </div>
      </div>
      {error !== undefined && <p role="alert">{error}</p>}
    </RibbonDialog>
  );
}

function ReorderSheetDialog({
  session,
  docs,
  sheet,
  close,
}: {
  session: Session;
  docs: FileRecord[];
  sheet: FileRecord;
  close: () => void;
}) {
  const report = useReport();
  const choices = docs.filter((d) => d.sheet && (!sheet.group || sheet.group.id === d.group?.id));
  const [before, setBefore] = useState(sheet.id);
  return (
    <RibbonDialog
      title="Reorder selected sheet"
      action="OK"
      className="sheet-tab-dialog"
      close={close}
      submit={() =>
        void reorderSheet(session, sheet.id, before || undefined)
          .then(close)
          .catch(report)
      }
    >
      <RibbonField label="Before sheet">
        <select size={6} value={before} onChange={(e) => setBefore(e.currentTarget.value)}>
          {choices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
          <option value="">(move to end)</option>
        </select>
      </RibbonField>
    </RibbonDialog>
  );
}

function UnhideDialog({
  session,
  docs,
  close,
  open,
}: {
  session: Session;
  docs: FileRecord[];
  close: () => void;
  open: (id: string) => void;
}) {
  const report = useReport();
  const choices = docs.filter((d) => d.hidden && d.sheet);
  const [ids, setIds] = useState(() => (choices[0] ? [choices[0].id] : []));
  return (
    <RibbonDialog
      title="Unhide"
      action="OK"
      className="sheet-tab-dialog"
      close={close}
      disabled={ids.length === 0}
      submit={() => {
        const first = choices.find((d) => ids.includes(d.id));
        if (first)
          void showSheets(session, ids)
            .then(() => {
              close();
              open(first.id);
            })
            .catch(report);
      }}
    >
      <RibbonField label="Unhide one or more sheets">
        <select
          multiple
          size={6}
          value={ids}
          onChange={(e) =>
            setIds(Array.from(e.currentTarget.selectedOptions, (option) => option.value))
          }
        >
          {choices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </RibbonField>
    </RibbonDialog>
  );
}

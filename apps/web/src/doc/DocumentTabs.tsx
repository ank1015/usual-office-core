import { colorEntries } from '../editor/ribbon/home/colors.tsx';
import { Document } from '@usual-office/core';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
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
import { openFromDevice } from '../editor/ribbon/FileMenu.tsx';
import { showToast } from '../editor/toast.tsx';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { navigate, parseRoute, useRoute } from '../route.ts';
import {
  type DocGroup,
  type FileRecord,
  addDocument,
  addSheet,
  setSheetAppearance,
  createGroup,
  duplicateDocument,
  moveDocument,
  moveGroup,
  moveToGroup,
  newGroupName,
  removeDocument,
  renameDocument,
  renameGroup,
  ungroup,
} from '../storage.ts';

const report = (e: unknown) => showToast(e instanceof Error ? e.message : String(e));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Whether the document tabs are folded away, for every workbook in this browser tab. */
let hidden = false;
const hiddenListeners = new Set<() => void>();
function setHidden(value: boolean) {
  hidden = value;
  for (const f of hiddenListeners) f();
}
function useTabsHidden() {
  return useSyncExternalStore(
    (f) => {
      hiddenListeners.add(f);
      return () => hiddenListeners.delete(f);
    },
    () => hidden,
  );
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

export function DocumentTabs({
  structureProtected,
  protectedSheets,
  manageProtection,
}: {
  structureProtected: boolean;
  protectedSheets: string[];
  manageProtection: (id: string) => void;
}) {
  const info = useFileInfo();
  const route = useRoute();
  const docMenu = useObjectMenu();
  const groupMenu = useObjectMenu();
  const [target, setTarget] = useState('');
  const [groupTarget, setGroupTarget] = useState('');
  const [editing, setEditing] = useState('');
  /** The group's menu: its documents under its tab, or its right-click menu. */
  const [groupMenuKind, setGroupMenuKind] = useState<'list' | 'context'>('list');
  const strip = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const drag = useRef<Drag | null>(null);
  const tabsHidden = useTabsHidden();
  // The tab asked for is selected at once; its document follows when it is ready.
  const showing =
    route.page === 'doc' && route.book === info?.book && route.id ? route.id : info?.id;
  useLayoutEffect(() => {
    if (!info?.docs.some((d) => d.id === showing)) return;
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [showing, info?.docs]);
  useLayoutEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  useEffect(() => {
    if (!info) return;
    const rename = () => {
      if (showing && !structureProtected) setEditing(showing);
    };
    const keys = (e: KeyboardEvent) => {
      if (e.isComposing || document.querySelector('dialog[open]')) return;
      const address = parseRoute(window.location.hash);
      const current = address.page === 'doc' ? address.id : showing;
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
    window.addEventListener('rename-sheet', rename);
    return () => {
      window.removeEventListener('keydown', keys);
      window.removeEventListener('rename-sheet', rename);
    };
  }, [info, showing, structureProtected]);
  if (!info) return null;
  const file = info;
  const { book, docs } = file;
  const items = itemsOf(docs.filter((d) => !d.hidden));
  const open = (doc: string) => {
    if (doc !== showing) navigate({ page: 'doc', book, id: doc });
  };
  async function add() {
    using blank = Document.create();
    open((await addDocument(book, blank.toJson())).id);
  }
  const newGroup = (ticked: string[] = []) =>
    openDialog((close) => (
      <NewGroupDialog docs={docs} ticked={ticked} close={close} book={book} open={open} />
    ));
  const adding = (): MenuEntry[] => [
    { label: 'New Document', icon: 'layout:new', run: () => void add().catch(report) },
    {
      label: 'New Sheet',
      disabled: structureProtected,
      icon: 'page:sheet',
      run: () =>
        void addSheet(book)
          .then((d) => open(d.id))
          .catch(report),
    },
    { label: 'Upload From Device…', icon: 'layout:upload', run: () => openFromDevice(book) },
    { label: 'New Group…', icon: 'tabs:group', run: () => newGroup() },
  ];
  const docItem = (d: FileRecord): MenuEntry => ({
    label: d.name,
    checked: d.id === showing,
    icon: d.sheet ? 'page:sheet' : 'layout:docx',
    run: () => open(d.id),
  });
  const move = (docId: string, to: number) => void moveDocument(book, docId, to).catch(report);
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
    // Not in a group, a document moves past a whole group.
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
    const others = items.filter(
      (i): i is Extract<Item, { kind: 'group' }> =>
        i.kind === 'group' && i.group.id !== d.group?.id,
    );
    return [
      {
        label: 'Rename',
        disabled: fixed,
        icon: 'layout:rename',
        run: () =>
          d.group
            ? openDialog((close) => (
                <NameDialog
                  title={d.sheet ? 'Rename Sheet' : 'Rename Document'}
                  label="Name"
                  value={d.name}
                  close={close}
                  save={(name) => renameDocument(book, d.id, name)}
                />
              ))
            : setEditing(d.id),
      },
      {
        label: 'Duplicate',
        disabled: fixed,
        icon: 'copy',
        run: () =>
          void file
            .flush()
            .then(() => duplicateDocument(book, d.id))
            .then((copy) => open(copy.id))
            .catch(report),
      },
      {
        label: 'Move Left',
        icon: 'tabs:left',
        disabled: fixed || !left,
        run: () => move(d.id, leftTo),
      },
      {
        label: 'Move Right',
        icon: 'tabs:right',
        disabled: fixed || !right,
        run: () => move(d.id, rightTo),
      },
      {
        label: 'Move to Group',
        disabled: fixed,
        icon: 'tabs:group',
        submenu: () => [
          ...others.map((g): MenuEntry => ({
            label: g.group.name,
            icon: 'tabs:group',
            run: () => void moveToGroup(book, d.id, g.group.id).catch(report),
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
              run: () => void moveToGroup(book, d.id, null).catch(report),
            },
          ]
        : []),
      ...(sheet
        ? [
            {
              label: 'Manage Protection',
              icon: 'page:sheet',
              run: () => {
                manageProtection(sheet);
                open(d.id);
              },
            },
            {
              label: 'Tab Color',
              disabled: fixed,
              icon: 'page:sheet',
              submenu: () =>
                colorEntries({
                  value: d.color ?? undefined,
                  none: 'No Color',
                  onPick: (color) =>
                    void setSheetAppearance(book, { type: 'setSheetColor', sheet, color }).catch(
                      report,
                    ),
                }),
            },
            {
              label: 'Hide',
              disabled: fixed || docs.filter((t) => t.sheet && !t.hidden).length < 2,
              run: () => void setSheetAppearance(book, { type: 'hideSheet', sheet }).catch(report),
            },
            {
              label: 'Unhide…',
              disabled: fixed || !docs.some((t) => t.hidden),
              run: () =>
                openDialog((close) => <UnhideDialog docs={docs} close={close} open={open} />),
            },
          ]
        : []),
      ...(docs.length > 1
        ? [
            {
              label: 'Delete',
              disabled: fixed,
              icon: 'layout:delete-file',
              run: () =>
                openDialog((close) => (
                  <DeleteDialog
                    file={d}
                    onClose={close}
                    onDelete={async () => {
                      await file.flush();
                      await removeDocument(book, d.id);
                    }}
                  />
                )),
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
            save={(name) => renameGroup(book, g.id, name)}
          />
        )),
    },
    { label: 'Ungroup', icon: 'tabs:ungroup', run: () => void ungroup(book, g.id).catch(report) },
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
      if (into) void moveToGroup(book, what.doc, into.id).catch(report);
      else if (what.doc !== onto.id) move(what.doc, onto.tab);
    } else if (what.group !== into?.id) {
      void moveGroup(book, what.group, onto.id).catch(report);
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
              onBlur={(e) => {
                const value = e.currentTarget.value.trim();
                setEditing('');
                if (!value && d.sheet) report('A sheet needs a name.');
                if (value && value !== d.name) void renameDocument(book, d.id, value).catch(report);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') e.currentTarget.value = d.name;
                if (e.key === 'Escape' || e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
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
              style={d.color ? { borderBottom: '3px solid ' + d.color } : undefined}
              onMouseDown={(e) => {
                if (editing && e.button === 0) {
                  input.current?.blur();
                  open(d.id);
                }
              }}
              onDoubleClick={() => {
                if (d.sheet && !structureProtected) setEditing(d.id);
              }}
              onClick={() => open(d.id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                focusTab(e.currentTarget, e.key === 'ArrowLeft' ? -1 : 1);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setTarget(d.id);
                docMenu.open(e.clientX, e.clientY);
              }}
              onDragStart={dragging({ doc: d.id })}
              onDragOver={dragOver}
              onDrop={(e) => drop(e, d)}
              onDragEnd={dragEnd}
            >
              <Icon icon={d.sheet ? 'page:sheet' : 'layout:docx'} size={14} />{' '}
              {d.sheet && protectedSheets.includes(d.sheet) && (
                <svg width="13" height="13" role="img" aria-label="Protected sheet">
                  <use href="/sheet/ribbon-protection.svg#lock" />
                </svg>
              )}
              <span className="workbook-tab-name" data-name={d.name}>
                {d.name}
              </span>
            </button>
          );
        })}
      </div>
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
}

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
  book,
  docs,
  ticked,
  close,
  open,
}: {
  book: string;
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
        void createGroup(book, name.trim(), ids)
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
              <Icon icon={d.sheet ? 'page:sheet' : 'layout:docx'} size={16} />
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

function UnhideDialog({
  docs,
  close,
  open,
}: {
  docs: FileRecord[];
  close: () => void;
  open: (id: string) => void;
}) {
  const choices = docs.filter((d) => d.hidden && d.sheet);
  const [id, setId] = useState(choices[0]?.id);
  const selected = choices.find((d) => d.id === id);
  return (
    <RibbonDialog
      title="Unhide"
      close={close}
      disabled={!selected}
      submit={() => {
        if (selected?.sheet)
          void setSheetAppearance(selected.book, { type: 'showSheet', sheet: selected.sheet })
            .then(() => {
              close();
              open(selected.id);
            })
            .catch(report);
      }}
    >
      <RibbonField label="Unhide sheet">
        <select
          size={Math.max(2, choices.length)}
          value={id}
          onChange={(e) => setId(e.target.value)}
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

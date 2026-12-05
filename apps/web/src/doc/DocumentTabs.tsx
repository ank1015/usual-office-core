import { Document } from '@usual-office/core';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useFileInfo } from '../editor/fileInfo.ts';
import { Button, MenuButton, openDialog } from '../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../editor/ribbon/menu.tsx';
import { ObjectMenu, useObjectMenu } from '../editor/ribbon/insert/ObjectMenu.tsx';
import { openFromDevice } from '../editor/ribbon/FileMenu.tsx';
import { showToast } from '../editor/toast.tsx';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { navigate } from '../route.ts';
import {
  addDocument,
  duplicateDocument,
  moveDocument,
  removeDocument,
  renameDocument,
} from '../storage.ts';

const report = (e: unknown) => showToast(e instanceof Error ? e.message : String(e));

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

export function DocumentTabs() {
  const info = useFileInfo();
  const menu = useObjectMenu();
  const [target, setTarget] = useState('');
  const [editing, setEditing] = useState('');
  const strip = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const click = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drag = useRef('');
  const tabsHidden = useTabsHidden();
  useEffect(() => () => clearTimeout(click.current), []);
  useLayoutEffect(() => {
    if (!info?.id) return;
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [info?.id]);
  useLayoutEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  if (!info) return null;
  const { book, docs, id } = info;
  const open = (doc: string) => navigate({ page: 'doc', book, id: doc });
  async function add() {
    using blank = Document.create();
    open((await addDocument(book, blank.toJson())).id);
  }
  const adding = (): MenuEntry[] => [
    { label: 'New Document', icon: 'layout:new', run: () => void add().catch(report) },
    { label: 'Upload From Device…', icon: 'layout:upload', run: () => openFromDevice(book) },
  ];
  const doc = docs.find((d) => d.id === target);
  const move = (docId: string, to: number) => void moveDocument(book, docId, to).catch(report);
  return (
    <>
      {tabsHidden ? (
        <MenuButton
          label="All Documents"
          icon="tabs:list"
          chevron={false}
          menu={() => [
            ...docs.map((d) => ({
              label: d.name,
              checked: d.id === id,
              icon: d.id === id ? 'checkmark' : 'layout:docx',
              run: () => open(d.id),
            })),
            { type: 'divider' },
            { label: 'New', icon: 'add', submenu: adding },
            { label: 'Show Document Tabs', icon: 'tabs:expand', run: () => setHidden(false) },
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
        {docs.map((d, i) =>
          editing === d.id ? (
            <input
              key={d.id}
              ref={input}
              aria-label="Document name"
              defaultValue={d.name}
              onBlur={(e) => {
                const value = e.currentTarget.value.trim();
                setEditing('');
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
              tabIndex={d.id === id ? 0 : -1}
              aria-selected={id === d.id}
              draggable
              onClick={(e) => {
                clearTimeout(click.current);
                if (d.id !== id) {
                  if (e.detail === 0) open(d.id);
                  else click.current = setTimeout(() => open(d.id), 260);
                }
              }}
              onDoubleClick={() => {
                clearTimeout(click.current);
                setEditing(d.id);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const buttons = strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]');
                buttons?.[
                  (i + (e.key === 'ArrowLeft' ? -1 : 1) + docs.length) % docs.length
                ]?.focus();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setTarget(d.id);
                menu.open(e.clientX, e.clientY);
              }}
              onDragStart={(e) => {
                drag.current = d.id;
                e.dataTransfer.setData('text/plain', d.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (drag.current) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag.current && drag.current !== d.id) move(drag.current, i);
                drag.current = '';
              }}
              onDragEnd={() => {
                drag.current = '';
              }}
            >
              {d.name}
            </button>
          ),
        )}
      </div>
      {!tabsHidden && <MenuButton label="Add Document" icon="add" chevron={false} menu={adding} />}
      {doc && (
        <ObjectMenu
          menu={menu}
          label="Document options"
          entries={() => [
            { label: 'Rename', icon: 'layout:rename', run: () => setEditing(doc.id) },
            {
              label: 'Duplicate',
              icon: 'copy',
              run: () =>
                void info
                  .flush()
                  .then(() => duplicateDocument(book, doc.id))
                  .then((d) => open(d.id))
                  .catch(report),
            },
            {
              label: 'Move Left',
              icon: 'tabs:left',
              disabled: doc.tab === 0,
              run: () => move(doc.id, doc.tab - 1),
            },
            {
              label: 'Move Right',
              icon: 'tabs:right',
              disabled: doc.tab === docs.length - 1,
              run: () => move(doc.id, doc.tab + 1),
            },
            ...(docs.length > 1
              ? [
                  {
                    label: 'Delete',
                    icon: 'layout:delete-file',
                    run: () =>
                      openDialog((close) => (
                        <DeleteDialog
                          file={doc}
                          onClose={close}
                          onDelete={async () => {
                            await info.flush();
                            await removeDocument(book, doc.id);
                          }}
                        />
                      )),
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  );
}

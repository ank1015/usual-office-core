import { type Envelope, type Workbook } from '@usual-office/core';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import { AccountButton } from '../account/AccountButton.tsx';
import { resetDocView, useDocView } from '../doc/docState.ts';
import { resetFind } from '../doc/findState.ts';
import { applyPendingImport } from '../file/importTabs.ts';
import { hrefOf } from '../route.ts';
import { saveChanges, type SheetFile, updateFile } from '../storage.ts';
import type { Pending } from '../sync/device.ts';
import type { Sync, SyncState } from '../sync/session.ts';
import { BottomBar } from './bottom/BottomBar.tsx';
import { type Change, type Editor, EditorContext, useEditorState } from './editor.tsx';
import { FileInfoContext } from './fileInfo.ts';
import { openTab, TabBodies } from './kinds.tsx';
import { resetPageData } from './page/pageData.ts';
import { resetPageView, usePageView } from './page/pageView.ts';
import { ChangesHost } from './history/ChangesHost.tsx';
import { PresenceContext, useReportPresence } from './presence/presence.tsx';
import { reportTo } from './ribbon/FileMenu.tsx';
import { DialogHost, usePaneId } from './ribbon/hosts.tsx';
import { Icon } from './ribbon/Icon.tsx';
import { SearchBox } from './ribbon/SearchBox.tsx';
import { Tooltips } from './ribbon/Tooltips.tsx';
import { showToast, Toasts } from './toast.tsx';
import {
  VERSION_PANE,
  dayLabel,
  timeLabel,
  WorkbookOrVersion,
} from './versions/VersionHistory.tsx';
import { stopViewing, useVersionRecorder, useVersions } from './versions/versions.ts';
import { resetViewOptions, useViewOptions } from './viewOptions.ts';
import './sheet.css';
import './ribbon/ribbon.css';
import './excel.css';

type Status = 'saved' | 'saving' | 'failed';
type SaveField = 'name' | 'content';

/** What the visible "Not saved" note's tooltip says, as Excel explains a problem. */
const NOT_SAVED_TIP =
  "Your latest changes couldn't be saved on this device. Keep this tab open: the next change, or entering the name again, tries again.";

/** The changes made and not saved yet, and a copy of the workbook asked for. */
type Unsaved = {
  /** Each with what to do once it is saved. */
  changes: { envelope: Envelope; saved?: () => void }[];
  /** How many changes have been made since opening. */
  made: number;
  /** The newest copy asked for: the workbook after the first `made` changes. */
  copy: { content: string; made: number } | undefined;
  /** Changes made, and their size, since the copy was last asked for. */
  since: { changes: number; bytes: number };
};

/**
 * How many changes, or how much of them (as stored, two bytes a character), after its saved
 * copy before a file's copy is renewed: opening it applies them all to the copy.
 */
export const RENEW_CHANGES = 500;
export const RENEW_BYTES = 2 * 1024 * 1024;

const NOTHING_CHANGED = { sheets: false, workbook: false, on: [] };
const ALONE = () => () => undefined;

/**
 * A spreadsheet: loaded from storage, changed by operations, and each change saved once
 * applied. `replayed` is how many changes after its saved copy it opened with. With `sync`, it
 * is shared live (other tabs, or a server): holding the order, it saves every change, its own
 * and the others'; as a device, its changes go to the order, which keeps them.
 */
export function SheetEditor({
  file,
  workbook,
  replayed,
  sync,
}: {
  file: SheetFile;
  workbook: Workbook;
  replayed: number;
  sync?: Sync | undefined;
}) {
  const requestedName = useRef(file.name);
  // What the File menu shows of the file: its name and when it last changed.
  const [shownName, setShownName] = useState(file.name);
  const [updatedAt, setUpdatedAt] = useState(file.updatedAt);
  const [fields, setFields] = useState<Record<SaveField, Status>>({
    name: 'saved',
    content: 'saved',
  });
  const title = useRef<HTMLInputElement>(null);
  const latestEditor = useRef<Pick<Editor, 'setError'>>(null);
  const report = (cause: unknown) => {
    if (latestEditor.current !== null) reportTo(latestEditor.current, cause);
  };
  const versions = useVersionRecorder(file.id, file.updatedAt, report);
  // The changes not saved yet (a failed save's are tried again with the next), the newest copy
  // of the workbook to save in place of the changes it holds, and how many there are since.
  const unsaved = useRef<Unsaved>({
    changes: [],
    made: 0,
    copy: undefined,
    since: { changes: replayed, bytes: 0 },
  });
  const { viewing } = useVersions();
  const paneId = usePaneId();
  const { gridlines } = useViewOptions();
  const saves = useRef(Promise.resolve());
  const latest = useRef<Partial<Record<SaveField, Promise<void>>>>({});
  const shared: SyncState | undefined = useSyncExternalStore(
    sync?.subscribe ?? ALONE,
    () => sync?.state,
  );
  // Holding the order: the `seq` stored when it began, and how many changes were made by then.
  const leading = useRef<{ seq: number; made: number }>(undefined);
  const statuses: Status[] = [
    ...Object.values(fields),
    ...(shared?.failed === true ? ['failed' as const] : []),
    ...(shared?.role === 'device' && shared.saving ? ['saving' as const] : []),
  ];
  const message = statuses.includes('failed')
    ? 'Not saved'
    : statuses.includes('saving')
      ? 'Saving…'
      : 'All changes saved';

  /** Saves, one save after another, so that changes are kept in the order they were made. */
  function save(field: SaveField, write: () => Promise<void>, onSaved?: () => void) {
    const setField = (status: Status) => setFields((old) => ({ ...old, [field]: status }));
    setField('saving');
    const finish = (result: Status) => {
      if (result === 'saved') {
        setUpdatedAt(Date.now());
        onSaved?.();
      }
      // A newer save can supersede this one, but only for the same field.
      if (latest.current[field] === saving) setField(result);
    };
    const saving = saves.current.then(write).then(
      () => finish('saved'),
      () => finish('failed'),
    );
    saves.current = saving;
    latest.current[field] = saving;
  }

  /** Asks for a copy of the workbook, holding the changes made up to `made`, to be saved. */
  function copy(content: string, made: number) {
    const state = unsaved.current;
    state.copy = { content, made };
    state.since = { changes: state.made - made, bytes: 0 };
  }

  /** Saves what is not saved yet, after what is being saved. */
  function store() {
    save(
      'content',
      async () => {
        const state = unsaved.current;
        const changes = state.changes.slice();
        const pending = state.copy;
        if (changes.length === 0 && pending === undefined) return;
        const first = state.made - changes.length;
        // The copy holds the changes saved before and the first of these.
        const holds =
          pending === undefined
            ? undefined
            : {
                content: pending.content,
                holds: Math.min(Math.max(pending.made - first, 0), changes.length),
              };
        await saveChanges(
          file.id,
          changes.map(({ envelope }) => envelope),
          holds,
        );
        state.changes.splice(0, changes.length);
        if (state.copy === pending) state.copy = undefined;
        for (const change of changes) change.saved?.();
        // What is saved may go to the other tabs.
        const order = leading.current;
        if (order !== undefined) {
          sync?.saved(order.seq + state.made - state.changes.length - order.made);
        }
      },
      () => versions.saved(),
    );
  }

  /**
   * Saves a change, with the version before it when one is due (a saved copy too), and, every
   * so many changes, a new saved copy of the workbook.
   */
  function saveChange({ envelope, applied, before }: Change) {
    const state = unsaved.current;
    const keepVersion =
      before !== undefined && applied.reverse.length > 0 ? versions.keep(before) : undefined;
    if (keepVersion !== undefined && before !== undefined) copy(before, state.made);
    state.made += 1;
    state.changes.push({ envelope, ...(keepVersion === undefined ? {} : { saved: keepVersion }) });
    state.since.changes += 1;
    state.since.bytes += JSON.stringify(envelope).length * 2;
    if (state.since.changes >= RENEW_CHANGES || state.since.bytes >= RENEW_BYTES) {
      copy(live.current.workbook.toJson(), state.made);
    }
    store();
  }

  /** Renews the saved copy when it misses any change: on opening, and on leaving. */
  function renewIfBehind() {
    const state = unsaved.current;
    if (state.since.changes === 0) return;
    copy(live.current.workbook.toJson(), state.made);
    store();
  }

  const changing = useEditorState(workbook, {
    onChange: (change) => {
      if (sync?.state.role === 'device') {
        sync.made(change.envelope, change.applied.reverse);
        return;
      }
      saveChange(change);
      sync?.placedHere(change.envelope);
    },
    // A device keeps no versions: the tab holding the order does.
    wantsBefore: () => sync?.state.role !== 'device' && versions.due(),
  });
  // Shared to view: nothing changes it but others' changes, as a version is shown (Version
  // History's `ReadOnly`).
  const readOnly = shared?.readOnly === true;
  const { selection: inText, sheet: docSheet, mode } = useDocView();
  const viewingDoc = docSheet === changing.sheet && mode === 'Viewing';
  const editor: Editor =
    readOnly || viewingDoc
      ? {
          ...changing,
          apply: () => false,
          undo: () => undefined,
          redo: () => undefined,
          restore: () => undefined,
          canUndo: false,
          canRedo: false,
        }
      : changing;
  const shell = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const input = shell.current?.querySelector<HTMLTextAreaElement>('[aria-label="Cell input"]');
    if (input) input.readOnly = readOnly;
  });
  const { selected } = usePageView();
  const kind = editor.sheets.find((s) => s.id === editor.sheet)?.kind;

  useReportPresence(
    sync?.presence,
    editor,
    kind === 'html' ? selected?.id : undefined,
    // In a document, where its caret is (decision 0029).
    kind === 'doc' && docSheet === editor.sheet ? inText : undefined,
  );
  const live = useRef(editor);
  useLayoutEffect(() => {
    live.current = editor;
    latestEditor.current = editor;
  });
  // On opening and on leaving, before the workbook is freed (its page's effect frees it, after
  // this one's).
  const renewing = useRef(renewIfBehind);
  useLayoutEffect(() => {
    renewing.current = renewIfBehind;
  });
  useLayoutEffect(() => {
    const renewNow = () => renewing.current();
    renewNow();
    return renewNow;
  }, []);

  /** Holding the order: another tab's change, applied as others' are, and saved. */
  function placeOthers(envelope: Envelope) {
    live.current.receive(envelope.ops, () => {
      const before = versions.due() ? workbook.toJson() : undefined;
      const applied = workbook.applyEnvelope(envelope);
      saveChange({ envelope, applied, ...(before === undefined ? {} : { before }) });
      return [applied.changed];
    });
  }

  /** The order is this tab's from now: its own changes not placed yet are, as its own. */
  function lead(base: number, pending: readonly Pending[]) {
    leading.current = { seq: base, made: unsaved.current.made };
    for (const { envelope, reverse } of pending) {
      saveChange({ envelope, applied: { reverse, changed: NOTHING_CHANGED } });
      sync?.placedHere(envelope);
    }
  }

  const syncing = useRef({ placeOthers, lead });
  useLayoutEffect(() => {
    syncing.current = { placeOthers, lead };
  });
  useEffect(() => {
    if (sync === undefined) return;
    return sync.attach({
      shown: {
        receive: (past, change) => live.current.receive(past, change),
        refused: (envelope, cause) => live.current.refused(envelope, cause),
      },
      view: workbook,
      place: (envelope) => syncing.current.placeOthers(envelope),
      lead: (base, pending) => syncing.current.lead(base, pending),
      flushed: () => saves.current,
    });
  }, [sync, workbook]);

  useEffect(() => {
    try {
      applyPendingImport(file.id, live.current);
    } catch (cause) {
      reportTo(live.current, cause);
    }
  }, [file.id]);

  // A workbook opens with its gridlines shown: before its grid is first drawn; its pages at
  // their full width, their code closed.
  useState(resetViewOptions);
  useState(resetPageView);
  useState(() => {
    resetDocView();
    resetFind();
  });
  useState(resetPageData);
  // Closing Version History leaves the version it showed.
  useEffect(() => {
    if (viewing !== undefined && paneId !== VERSION_PANE) stopViewing();
  }, [viewing, paneId]);

  function rename(name: string) {
    if (title.current !== null) title.current.value = name;
    requestedName.current = name;
    setShownName(name);
    saveName(name);
  }

  function saveName(name: string) {
    save('name', () => updateFile(file.id, { name }).then(() => undefined));
  }

  const state = statuses.includes('failed')
    ? 'failed'
    : statuses.includes('saving')
      ? 'saving'
      : 'saved';

  const update = shared?.update === true;
  // A tab is shown as its kind is (decision 0020).
  const tab = openTab(editor);

  return (
    <EditorContext value={editor}>
      <PresenceContext value={sync?.presence}>
        <FileInfoContext
          value={{
            id: file.id,
            name: shownName,
            createdAt: file.createdAt,
            updatedAt,
            status: message,
            rename,
            current: () => live.current.workbook.toJson(),
          }}
        >
          {update && (
            <div role="alert" className="x-update-bar">
              This workbook was changed in a newer version:{' '}
              <button type="button" onClick={() => location.reload()}>
                reload to update
              </button>
            </div>
          )}
          <div
            ref={shell}
            className="editor"
            data-gridlines={gridlines ? undefined : 'hidden'}
            inert={update}
          >
            <header className="sheet-header x-top-bar">
              <a
                className="x-home"
                href={hrefOf({ page: 'workspace' })}
                aria-label="Back to the workspace"
                data-tip="Back to the workspace"
              >
                <img src="/icon.svg" width="24" height="24" alt="Usual Office" />
              </a>
              <input
                ref={title}
                className="sheet-title"
                aria-label="File name"
                defaultValue={file.name}
                onBlur={(e) => {
                  const name = e.currentTarget.value.trim();
                  if (name !== '' && (name !== requestedName.current || fields.name === 'failed')) {
                    requestedName.current = name;
                    setShownName(name);
                    saveName(name);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
              {/* A file on the server: Excel's cloud after the name, with a green tick once every
                change made here has reached it. */}
              {shared?.cloud !== undefined && state !== 'failed' && (
                <span
                  className="x-cloud"
                  data-state={shared.cloud === 'saving' || state === 'saving' ? 'saving' : 'saved'}
                  data-tip={
                    shared.cloud === 'saving' || state === 'saving'
                      ? 'Saving to your account…'
                      : 'Saved to your account'
                  }
                >
                  <Icon
                    icon={
                      shared.cloud === 'saving' || state === 'saving'
                        ? 'cloud-saving'
                        : 'cloud-saved'
                    }
                    size={20}
                  />
                </span>
              )}
              {/* Excel shows nothing while all is saved, and a red note when it is not; screen
                readers and tests read the status either way. */}
              <span
                role="status"
                className="sheet-status x-saved"
                data-state={state}
                data-tip={state === 'failed' ? NOT_SAVED_TIP : undefined}
              >
                {state === 'failed' ? <Icon icon="file:not-saved" size={16} /> : null}
                {message}
              </span>
              <SearchBox />
              <AccountButton afterClose={editor.focusGrid} />
            </header>
            <div className="x-ribbon-slot" inert={viewing !== undefined || readOnly}>
              <tab.Ribbon />
            </div>
            <WorkbookOrVersion
              restore={(version) => {
                // The workbook replaced is kept as a version of its own, as Excel does.
                versions.keepNext();
                editor.restore(version.content);
                stopViewing();
                showToast(
                  `Restored the version of ${dayLabel(version.at)}, ${timeLabel(version.at)}`,
                );
              }}
            >
              <TabBodies />
              <BottomBar status={tab.Status} />
            </WorkbookOrVersion>
            <tab.Over />
            <ChangesHost fileId={file.id} server={file.server} sync={sync} />
            <DialogHost />
            <Toasts />
            <Tooltips />
          </div>
        </FileInfoContext>
      </PresenceContext>
    </EditorContext>
  );
}

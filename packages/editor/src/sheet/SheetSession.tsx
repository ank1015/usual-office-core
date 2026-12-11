import { load } from '@usual-office/core';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react';

import type { Op, Sheets } from '@usual-office/core/sheets';
import type { Session } from '@usual-office/session';
import { tabFiles, type TabFile as FileRecord } from '../workbook/files.ts';
import {
  addSheet,
  duplicateDocument,
  moveDocument,
  removeDocument,
  renameWorkbook,
  setSheetAppearance,
} from '../workbook/tabOps.ts';
import { useEditorInstance, useNavigate } from '../host.tsx';
import { keymapOf } from '../keymap/keymap.ts';
import { sheetKeyCommands } from './shortcuts.ts';
import { type FileInfo, publishFileStatus, type SaveState } from '../editor/fileInfo.ts';
import { saveBlob, fileName } from '../editor/ribbon/download.ts';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { showToast } from '../editor/toast.tsx';
import { EditorStore, useEditorState } from './editor.tsx';
import { SheetBook } from './SheetBook.ts';
import { sheetCsv } from './csv.ts';
import { openPanel } from './panels.ts';
import { useSheetDataLinks } from './links/dataLinks.ts';
import { useLatest } from './useLatest.ts';

/** The workbook's name as the session has it now. */
const nameOf = (session: Session) => session.workbook.book.value.name;

function statusState(status: string): SaveState {
  return status === 'Saving…' ? 'saving' : status === 'Not saved' ? 'failed' : 'saved';
}

export type SheetFrame = {
  store: EditorStore;
  workbook: Sheets;
  sheet: string;
  sheetIds: string[];
  protectedKey: string;
  info: FileInfo;
  requestedName: RefObject<string>;
  nameFailed: boolean;
};

export const SheetSession = memo(function SheetSession({
  session,
  file,
  docs,
  publish,
  titleRef,
}: {
  session: SheetBook;
  file: FileRecord;
  docs: FileRecord[];
  publish: (frame: SheetFrame) => void;
  titleRef: RefObject<HTMLInputElement | null>;
}) {
  const navigate = useNavigate();
  const instance = useEditorInstance();
  useLayoutEffect(() => {
    session.editor = instance;
  }, [session, instance]);
  // Its shortcuts, as commands the editor lists and a host may give other keys.
  useEffect(() => keymapOf(instance).provide('sheet', { commands: sheetKeyCommands }), [instance]);
  const report = useCallback(
    (error: unknown) => showToast(error instanceof Error ? error.message : String(error), instance),
    [instance],
  );
  // Re-render only when remote/structural workbook revisions arrive, NOT on saving->saved flips.
  const getRevision = useCallback(() => session.revision, [session]);
  const revision = useSyncExternalStore(session.subscribe, getRevision);
  const name = docs[0]?.bookName ?? file.bookName;
  const nameStatusRef = useRef<'saving' | 'saved' | 'failed'>('saved');
  const updatedAtRef = useRef(file.updatedAt);
  const requestedName = useRef(name);
  useLayoutEffect(() => {
    if (!file.sheet) return;
    requestedName.current = name;
    if (titleRef.current) titleRef.current.value = name;
  }, [name, file.sheet, titleRef]);
  const book = file.book;
  const workbook = session.session;
  const show = (id: string) => navigate({ page: 'doc', book, id });
  function tabCommand(op: Op) {
    switch (op.type) {
      case 'addSheet':
      case 'pasteSheet':
        void addSheet(
          workbook,
          op.type === 'pasteSheet' ? op.snapshot : undefined,
          op.type === 'addSheet' ? file.id : undefined,
        )
          .then((d) => show(d.id))
          .catch(report);
        return true;
      case 'removeSheet':
        openDialog(
          (close) => (
            <DeleteDialog
              file={file}
              onClose={close}
              onDelete={() => removeDocument(workbook, file.id)}
            />
          ),
          instance,
        );
        return true;
      case 'duplicateSheet':
        void duplicateDocument(workbook, file.id)
          .then((d) => show(d.id))
          .catch(report);
        return true;
      case 'moveSheet': {
        const dest = docs.filter((d) => d.sheet)[op.to];
        if (dest) void moveDocument(workbook, file.id, dest.tab).catch(report);
        return true;
      }
      case 'setSheetColor':
      case 'hideSheet':
      case 'showSheet':
        void setSheetAppearance(workbook, op).catch(report);
        return true;
      default:
        return false;
    }
  }
  const editor = useEditorState(
    session.model,
    {
      onChange: session.edit,
      begin: session.begin,
      workbookId: book,
      tabCommand,
      nameTaken: (candidate) =>
        docs.some((d) => !d.sheet && d.name.toLowerCase() === candidate.toLowerCase()),
      navigate: (sheet) => {
        const tab = docs.find((d) => d.sheet === sheet);
        if (tab && tab.id !== file.id) show(tab.id);
        else if (!tab)
          void session
            .flush()
            .then(() => {
              const added = tabFiles(workbook).find((t) => t.sheet === sheet);
              if (added) show(added.id);
            })
            .catch(report);
      },
    },
    file.sheet,
    revision,
  );
  const latestEditor = useLatest(editor);
  const [store] = useState(() => new EditorStore(editor));
  useLayoutEffect(() => {
    store.set(editor);
  }, [store, editor]);

  useSheetDataLinks(editor, session, book, docs, file.sheet ? file.id : undefined);
  useLayoutEffect(() => {
    session.undo = {
      tabs: (ops, tabs) => latestEditor().recordTabs(ops, tabs),
      forget: () => latestEditor().forgetHistory(),
    };
    return () => {
      session.undo = undefined;
    };
  }, [latestEditor, session]);

  const readStatus = useCallback(() => {
    // A rename whose commit failed is committed with the next change (CHANGE-LOG-012).
    const nameFailed =
      nameStatusRef.current === 'failed' &&
      !(session.status === 'Saved to this device' && nameOf(workbook) === requestedName.current);
    const status =
      nameFailed || session.status === 'Not saved'
        ? 'Not saved'
        : nameStatusRef.current === 'saving'
          ? 'Saving…'
          : session.status;
    return { status, state: statusState(status), nameFailed };
  }, [session, workbook]);

  const syncStatus = useCallback(() => {
    const { status, state, nameFailed } = readStatus();
    publishFileStatus(file.id, {
      status,
      state,
      nameFailed,
      updatedAt: updatedAtRef.current,
      history: session.history,
    });
  }, [file.id, readStatus, session]);

  useLayoutEffect(() => {
    updatedAtRef.current = file.updatedAt;
    syncStatus();
  }, [file.updatedAt, syncStatus]);

  useEffect(() => {
    let was = session.status;
    return session.subscribe(() => {
      if (was !== 'Saved to this device' && session.status === 'Saved to this device') {
        updatedAtRef.current = Date.now();
      }
      was = session.status;
      syncStatus();
    });
  }, [session, syncStatus]);

  // Kept stable across edits, selections, drags, and saving->saved flips.
  const info = useMemo<FileInfo>(
    () => ({
      id: file.id,
      book,
      bookName: name,
      name: file.name,
      docs,
      get history() {
        return session.history;
      },
      createdAt: file.createdAt,
      get updatedAt() {
        return updatedAtRef.current;
      },
      get status() {
        return readStatus().status;
      },
      flush: session.flush,
      rename: (next) => {
        requestedName.current = next;
        nameStatusRef.current = 'saving';
        syncStatus();
        void Promise.resolve()
          .then(() => renameWorkbook(workbook, next))
          .then(
            () => {
              nameStatusRef.current = 'saved';
              syncStatus();
            },
            () => {
              nameStatusRef.current = 'failed';
              syncStatus();
            },
          );
      },
      editName: () => titleRef.current?.focus(),
      current: () => session.model.toJson(),
      remove: async () => {
        await workbook.backend.delete(book);
        navigate({ page: 'workspace' });
      },
      saveNow: () =>
        void session
          .flush()
          .then(() => showToast('Saved', instance))
          .catch(report),
      versionHistory: () =>
        void import('./versions/VersionHistory.tsx').then((m) =>
          m.openVersionHistory(latestEditor(), session),
        ),
      sheetExport: {
        excel: () => {
          void load({ engines: ['io'] })
            .then(() => {
              const { bytes, leftOut } = latestEditor().exportExcel();
              saveBlob(
                new Blob([bytes], {
                  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                }),
                fileName(name, 'xlsx'),
              );
              if (docs.some((d) => !d.sheet)) leftOut.unshift('document tabs');
              if (leftOut.length) showToast('Left out: ' + leftOut.join(', ') + '.', instance);
            })
            .catch(report);
        },
        csv: () =>
          saveBlob(
            new Blob([sheetCsv(latestEditor())], { type: 'text/csv;charset=utf-8' }),
            fileName(file.name, 'csv'),
          ),
        print: () => openPanel(editor.scope, 'print'),
      },
    }),
    [
      file,
      book,
      name,
      docs,
      session,
      workbook,
      titleRef,
      latestEditor,
      readStatus,
      syncStatus,
      navigate,
      editor.scope,
      instance,
      report,
    ],
  );

  const sheetIds = useMemo(() => editor.sheets.map((s) => s.id), [editor.sheets]);
  const protectedKey = useMemo(
    () =>
      editor.sheets
        .filter((s) => s.protection?.enabled)
        .map((s) => s.id)
        .join('\0'),
    [editor.sheets],
  );
  const frame = useMemo<SheetFrame>(
    () => ({
      store,
      workbook: editor.workbook,
      sheet: editor.sheet,
      sheetIds,
      protectedKey,
      info,
      requestedName,
      nameFailed: false,
    }),
    [store, editor.workbook, editor.sheet, sheetIds, protectedKey, info],
  );
  useLayoutEffect(() => {
    publish(frame);
  }, [publish, frame]);
  return null;
});

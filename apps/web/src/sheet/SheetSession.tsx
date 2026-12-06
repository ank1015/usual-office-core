import {
  memo,
  useMemo,
  useState,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import type { Op } from '@usual-office/core/sheets';
import {
  addSheet,
  gridTabHistory,
  listFiles,
  deleteWorkbook,
  duplicateDocument,
  moveDocument,
  removeDocument,
  renameWorkbook,
  setSheetAppearance,
  type FileRecord,
} from '../storage.ts';
import { navigate } from '../route.ts';
import { type FileInfo } from '../editor/fileInfo.ts';
import { saveBlob, fileName } from '../editor/ribbon/download.ts';
import { openDialog } from '../editor/ribbon/hosts.tsx';
import { DeleteDialog } from '../file/DeleteDialog.tsx';
import { showToast } from '../editor/toast.tsx';
import { type Editor, useEditorState } from './editor.tsx';
import { SheetBook } from './SheetBook.ts';
import { sheetCsv } from './csv.ts';
import { openVersionHistory } from './versions/VersionHistory.tsx';
import { openPanel } from './panels.ts';
import { useSheetDataLinks } from './links/dataLinks.ts';

const report = (error: unknown) =>
  showToast(error instanceof Error ? error.message : String(error));

export type SheetFrame = {
  editor: Editor;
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
  useSyncExternalStore(session.subscribe, session.version);
  const name = docs[0]?.bookName ?? file.bookName;
  const [nameStatus, setNameStatus] = useState<'saving' | 'saved' | 'failed'>('saved');
  const requestedName = useRef(name);
  useLayoutEffect(() => {
    if (!file.sheet) return;
    requestedName.current = name;
    if (titleRef.current) titleRef.current.value = name;
  }, [name, file.sheet, titleRef]);
  const book = file.book;
  const show = (id: string) => navigate({ page: 'doc', book, id });
  function tabCommand(op: Op) {
    switch (op.type) {
      case 'addSheet':
      case 'pasteSheet':
        void addSheet(
          book,
          op.type === 'pasteSheet' ? op.snapshot : undefined,
          op.type === 'addSheet' ? file.id : undefined,
        )
          .then((d) => show(d.id))
          .catch(report);
        return true;
      case 'removeSheet':
        openDialog((close) => (
          <DeleteDialog
            file={file}
            onClose={close}
            onDelete={() => removeDocument(book, file.id)}
          />
        ));
        return true;
      case 'duplicateSheet':
        void duplicateDocument(book, file.id)
          .then((d) => show(d.id))
          .catch(report);
        return true;
      case 'moveSheet': {
        const dest = docs.filter((d) => d.sheet)[op.to];
        if (dest) void moveDocument(book, file.id, dest.tab).catch(report);
        return true;
      }
      case 'setSheetColor':
      case 'hideSheet':
      case 'showSheet':
        void setSheetAppearance(book, op).catch(report);
        return true;
      default:
        return false;
    }
  }
  const editor = useEditorState(
    session.model,
    {
      onChange: session.edit,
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
            .then(() => listFiles())
            .then((files) => {
              const added = files.find((t) => t.book === book && t.sheet === sheet);
              if (added) show(added.id);
            })
            .catch(report);
      },
    },
    file.sheet,
    session.revision,
  );
  useSheetDataLinks(editor, session, book, docs, file.sheet ? file.id : undefined);
  useLayoutEffect(() => {
    gridTabHistory.set(book, ({ reverse, before, after, record }) => {
      editor.recordTabs(reverse, { before, after });
      session.refresh(record);
    });
    return () => {
      gridTabHistory.delete(book);
    };
  }, [book, editor, session]);
  const { history } = session;
  const status =
    nameStatus === 'failed' || session.status === 'Not saved'
      ? 'Not saved'
      : nameStatus === 'saving'
        ? 'Saving…'
        : session.status;
  // Kept while what it says is the same, as the editor is: what reads them is drawn again only
  // when they change.
  const info = useMemo<FileInfo>(
    () => ({
      id: file.id,
      book,
      bookName: name,
      name: file.name,
      docs,
      history,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
      status,
      flush: session.flush,
      rename: (next) => {
        requestedName.current = next;
        setNameStatus('saving');
        void renameWorkbook(book, next).then(
          () => setNameStatus('saved'),
          () => setNameStatus('failed'),
        );
      },
      editName: () => titleRef.current?.focus(),
      current: () => session.model.toJson(),
      remove: async () => {
        await deleteWorkbook(book);
        navigate({ page: 'workspace' });
      },
      saveNow: () =>
        void session
          .flush()
          .then(() => showToast('Saved'))
          .catch(report),
      versionHistory: () => openVersionHistory(session),
      sheetExport: {
        excel: () => {
          try {
            const { bytes, leftOut } = editor.exportExcel();
            saveBlob(
              new Blob([bytes], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              }),
              fileName(name, 'xlsx'),
            );
            if (docs.some((d) => !d.sheet)) leftOut.unshift('document tabs');
            if (leftOut.length) showToast('Left out: ' + leftOut.join(', ') + '.');
          } catch (error) {
            report(error);
          }
        },
        csv: () =>
          saveBlob(
            new Blob([sheetCsv(editor)], { type: 'text/csv;charset=utf-8' }),
            fileName(file.name, 'csv'),
          ),
        native: () =>
          saveBlob(
            new Blob([session.model.toJson()], { type: 'application/json' }),
            fileName(name, 'usheet'),
          ),
        print: () => openPanel('print'),
      },
    }),
    [file, book, name, docs, session, history, status, editor, titleRef],
  );
  const nameFailed = nameStatus === 'failed';
  useLayoutEffect(() => {
    publish({ editor, info, requestedName, nameFailed });
  }, [publish, editor, info, nameFailed]);
  return null;
});

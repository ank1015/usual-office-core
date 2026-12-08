import { Document as LocalDocument } from '@usual-office/core';
import { useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { resetDocView } from '../doc/docState.ts';
import { resetFind } from '../doc/findState.ts';
import { setFocusView } from '../doc/focusView.ts';
import { resetDocumentHosts } from '../editor/ribbon/hosts.tsx';
import {
  openFile,
  canvasKind,
  listFiles,
  loadPictureAssets,
  readFile,
  recentWorkbooks,
  watchSaves,
  workbookDocuments,
  pendingSheetSaves,
  sheetsId,
  type FileRecord,
  type StoredDocument,
} from '../storage.ts';
import type { WorkbookUndo } from '../editor/editor.tsx';
import { navigate } from '../route.ts';
import { DocumentScreen } from '../editor/DocumentScreen.tsx';
import { SheetBook } from '../sheet/SheetBook.ts';

type Address = { book: string; id?: string | undefined };
type OpenDocument = { file: StoredDocument; model: LocalDocument };

export function FilePage({ book, id }: Address) {
  const [undo] = useState<WorkbookUndo>(() => new Map());
  const [opened, setOpened] = useState<StoredDocument>();
  const [handles, setHandles] = useState<{
    document: OpenDocument | undefined;
    grids: SheetBook | undefined;
  }>({ document: undefined, grids: undefined });
  const [error, setError] = useState<string>();
  const showingSheet = useRef(false);
  const active = useRef<OpenDocument | undefined>(undefined);
  const grids = useRef<SheetBook | undefined>(undefined);
  const flushBeforeOpenRef = useRef<(() => void) | undefined>(undefined);
  const [docs, setDocs] = useState<FileRecord[]>([]);
  useEffect(() => {
    // Another workbook starts without Focus or Full Screen (DOCS-BOOK-004).
    setFocusView(false);
    const hide = () => {
      if (document.visibilityState === 'hidden') grids.current?.checkpoint();
    };
    const leave = () => grids.current?.checkpoint();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', leave);
      active.current?.model.free();
      active.current = undefined;
      const session = grids.current;
      grids.current = undefined;
      pendingSheetSaves.delete(book);
      if (session)
        void session
          .flush()
          .finally(() => session.model.free())
          .catch(() => undefined);
    };
  }, [book]);
  useEffect(() => {
    let live = true;
    let refreshId = 0;
    const openingFocus = document.activeElement;
    flushBeforeOpenRef.current?.();
    void grids.current?.flush().catch(() => undefined);
    async function reload(initial: boolean, gridChanged = false) {
      const token = ++refreshId;
      const files = workbookDocuments(await listFiles(), book);
      if (!live || token !== refreshId) return;
      const file = files.find((d) => d.id === id && !d.hidden);
      if (!file) {
        const next = id
          ? (!initial || files.some((d) => d.id === id)) &&
            ((showingSheet.current && files.find((d) => d.sheet && !d.hidden)) ||
              files.find((d) => !d.hidden))
          : recentWorkbooks(files)[0];
        navigate(next ? { page: 'doc', book, id: next.id } : { page: 'workspace' });
        return;
      }
      if (
        files.some((d) => d.sheet) &&
        (!grids.current ||
          gridChanged ||
          (file.sheet && !grids.current?.model.sheets().some((s) => s.id === file.sheet)))
      ) {
        const snapshot = await readFile(sheetsId(book));
        if (!live || token !== refreshId) return;
        if (snapshot && !grids.current) {
          grids.current = new SheetBook(snapshot);
          pendingSheetSaves.set(book, grids.current.flush);
        } else if (snapshot) grids.current?.refresh(snapshot);
      }
      const openedFile = initial ? await openFile(book, file.id) : file;
      if (!live || token !== refreshId || !openedFile) return;
      const previous = active.current;
      const replace = !file.sheet && !canvasKind(file.kind) && previous?.file.id !== file.id;
      // Its pictures' bytes, which another tab of the browser may have added since.
      if (replace && !initial) await loadPictureAssets(book);
      if (!live || token !== refreshId) return;
      const model = replace ? LocalDocument.openEditor(openedFile.content) : undefined;
      // Opening a document focuses its text. Keep a later keyboard move in the shared tab list.
      const focus = document.activeElement;
      const tabFocus =
        focus instanceof HTMLElement && focus !== openingFocus && focus.closest('.doc-tabs')
          ? focus
          : undefined;
      flushSync(() => {
        if (model) {
          resetDocView(!!previous);
          resetFind();
          resetDocumentHosts(!!previous);
          active.current = { file: openedFile, model };
        } else if (initial && previous?.file.id === file.id)
          active.current = { ...previous, file: openedFile };
        setHandles({
          document: active.current,
          grids: files.some((d) => d.sheet) ? grids.current : undefined,
        });
        showingSheet.current = !!file.sheet;
        setOpened(openedFile);
        setDocs(files);
      });
      if (replace && tabFocus?.isConnected) tabFocus.focus({ preventScroll: true });
      if (replace) previous?.model.free();
      if (!files.some((d) => d.sheet) && grids.current) {
        const old = grids.current;
        grids.current = undefined;
        pendingSheetSaves.delete(book);
        old.model.free();
      }
    }
    const fail = (e: unknown) => {
      if (live) setError(String(e));
    };
    void reload(true).catch(fail);
    const stop = watchSaves((n) => {
      if (n.book === book || (n.remote && n.file === sheetsId(book)))
        void (async () => {
          if (n.remote) await grids.current?.flush().catch(() => undefined);
          if (live) await reload(false, true);
        })().catch(fail);
    });
    return () => {
      live = false;
      stop();
    };
  }, [book, id]);
  if (error)
    return (
      <main>
        <p role="alert">{error}</p>
        <a href="#/">Back to the workspace</a>
      </main>
    );
  if (!opened) return null;
  const immediate =
    handles.grids &&
    docs.find(
      (d) =>
        d.id === id &&
        d.sheet &&
        !d.hidden &&
        handles.grids?.model.sheets().some((s) => s.id === d.sheet),
    );
  const file = immediate || opened;
  return (
    <DocumentScreen
      file={file}
      contentReady={file.id === id}
      document={handles.document}
      grids={handles.grids}
      docs={docs}
      undo={undo}
      flushBeforeOpenRef={flushBeforeOpenRef}
    />
  );
}

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import type { DocumentBook } from '../doc/DocumentBook.ts';
import { setFocusView } from '../doc/focusView.ts';
import {
  loadCanvasChunk,
  loadDocChunk,
  loadSheetChunk,
  loadSlidesChunk,
} from '../editor/chunks.ts';
import type { DocumentScreen as DocumentScreenComponent } from '../editor/DocumentScreen.tsx';
import type { WorkbookUndo } from '../editor/editor.tsx';
import { navigate } from '../route.ts';
import type { SheetBook } from '../sheet/SheetBook.ts';
import {
  canvasKind,
  listBookFiles,
  listFiles,
  openFile,
  recentWorkbooks,
  watchSaves,
  workbookDocuments,
  type FileRecord,
  type StoredDocument,
} from '../storage.ts';
import { acquire, type OpenWorkbook, release } from '../store/workbook.ts';

type Address = { book: string; id?: string | undefined };
type OpenDocument = { file: StoredDocument; book: DocumentBook };

let screenMod: typeof DocumentScreenComponent | undefined;
let screenPromise: Promise<typeof DocumentScreenComponent> | undefined;
function loadDocumentScreen(): Promise<typeof DocumentScreenComponent> {
  if (screenMod) return Promise.resolve(screenMod);
  screenPromise ??= import('../editor/DocumentScreen.tsx').then((m) => {
    screenMod = m.DocumentScreen;
    return screenMod;
  });
  return screenPromise;
}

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
  // The page's copy of the workbook (spec/changes "The log"), opened while it is shown.
  const workbook = useRef<Promise<OpenWorkbook> | undefined>(undefined);
  const flushBeforeOpenRef = useRef<(() => void) | undefined>(undefined);
  const [docs, setDocs] = useState<FileRecord[]>([]);
  useEffect(() => {
    // Another workbook starts without Focus or Full Screen (DOCS-BOOK-004).
    setFocusView(false);
    // Download the editor chrome shell in parallel with opening the workbook & fetching upstream.
    void loadDocumentScreen();
    const opening = acquire(book);
    workbook.current = opening;
    opening.catch(() => undefined);
    const checkpoint = () => {
      active.current?.book.checkpoint();
      if (grids.current) grids.current.checkpoint();
      else void opening.then((wb) => wb.flush()).catch(() => undefined);
    };
    const hide = () => {
      if (document.visibilityState === 'hidden') checkpoint();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', checkpoint);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', checkpoint);
      const closing = active.current?.book.close();
      closing?.catch(() => undefined);
      active.current = undefined;
      const session = grids.current;
      grids.current = undefined;
      workbook.current = undefined;
      session?.dispose();
      // The last changes committed and folded; then the copy closes and frees the grids.
      void release(book, async () => {
        await session?.fold();
        await closing;
      }).catch(() => undefined);
    };
  }, [book]);
  useEffect(() => {
    let live = true;
    let refreshId = 0;
    let recovered = false;
    const openingFocus = document.activeElement;
    flushBeforeOpenRef.current?.();
    void grids.current?.flush().catch(() => undefined);
    async function reload(initial: boolean) {
      const token = ++refreshId;
      const opening = workbook.current;
      if (!opening) return;
      // A workbook that cannot be opened is none: the workspace is shown instead.
      const wb = await opening.catch(() => undefined);
      if (!wb) {
        if (live && token === refreshId) navigate({ page: 'workspace' });
        return;
      }
      const tabIds = wb.book.value.tabs.map((t) => t.id);
      const files =
        initial && (!id || tabIds.includes(id))
          ? await listBookFiles(book, tabIds)
          : workbookDocuments(await listFiles(), book);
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
      const hasSheets = files.some((d) => d.sheet);
      const isCanvas = canvasKind(file.kind);
      const isSlides = file.kind === 'slides';
      const isDoc = !file.sheet && !isCanvas && !isSlides;
      const screenReady = loadDocumentScreen();
      // Load the needed editor chunk in parallel with opening grids/doc models.
      const sheetReady = hasSheets ? loadSheetChunk() : undefined;
      const canvasReady = isCanvas ? loadCanvasChunk() : isSlides ? loadSlidesChunk() : undefined;
      const docReady = isDoc ? loadDocChunk() : undefined;
      // The grids follow the log by themselves; they are opened once, when there are sheets.
      if (hasSheets && !grids.current) {
        const [loaded, sheetChunk] = await Promise.all([wb.loadGrids(), sheetReady]);
        if (!live) return;
        if (loaded && sheetChunk && !grids.current) {
          grids.current = new sheetChunk.SheetBook(wb, loaded);
        }
        if (token !== refreshId) return;
      } else if (sheetReady) {
        await sheetReady;
        if (!live || token !== refreshId) return;
      }
      if (!recovered) {
        recovered = true;
        // Before a tab opens: a kept change to it is then in the content it opens from.
        await wb.recover().catch(() => undefined);
        if (!live || token !== refreshId) return;
      }
      const openedFile = initial ? await openFile(book, file.id) : file;
      if (!live || token !== refreshId || !openedFile) return;
      const previous = active.current;
      const replace = isDoc && previous?.file.id !== file.id;
      const docChunk = docReady ? await docReady : undefined;
      if (!live || token !== refreshId) return;
      // The document as the log has it, which the copy keeps following (CHANGE-LOG-004).
      const model = replace && docChunk ? await docChunk.DocumentBook.open(wb, file.id) : undefined;
      if (!live || token !== refreshId || (replace && !model)) {
        void model?.close().catch(() => undefined);
        return;
      }
      await Promise.all([screenReady, canvasReady]);
      if (!live || token !== refreshId) {
        void model?.close().catch(() => undefined);
        return;
      }
      // Opening a document focuses its text. Keep a later keyboard move in the shared tab list.
      const focus = document.activeElement;
      const tabFocus =
        focus instanceof HTMLElement && focus !== openingFocus && focus.closest('.doc-tabs')
          ? focus
          : undefined;
      flushSync(() => {
        if (model && docChunk) {
          docChunk.resetDocView(!!previous);
          docChunk.resetFind();
          docChunk.resetDocumentHosts(!!previous);
          active.current = { file: openedFile, book: model };
        } else if (initial && previous?.file.id === file.id)
          active.current = { ...previous, file: openedFile };
        setHandles({
          document: active.current,
          grids: hasSheets ? grids.current : undefined,
        });
        showingSheet.current = !!file.sheet;
        setOpened(openedFile);
        setDocs(files);
      });
      if (replace && tabFocus?.isConnected) tabFocus.focus({ preventScroll: true });
      if (replace) void previous?.book.close().catch(() => undefined);
      if (!hasSheets && grids.current) {
        const old = grids.current;
        grids.current = undefined;
        old.dispose();
        wb.dropGrids();
      }
    }
    const fail = (e: unknown) => {
      if (live) setError(String(e));
    };
    void reload(true).catch(fail);
    const stop = watchSaves((n) => {
      if (n.book === book && live) void reload(false).catch(fail);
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
  if (!opened || !screenMod) return null;
  const Screen = screenMod;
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
    <Screen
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

import { startTransition, useEffect, useRef, useState } from 'react';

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
import { useEditorInstance, useNavigate, useSession } from '../host.tsx';
import type { SheetBook } from '../sheet/SheetBook.ts';
import { canvasKind, tabFiles, workbookTimes, type TabFile } from '../workbook/files.ts';
import { EditorShellSkeleton } from '../ui/Skeleton.tsx';
import { tellChange } from '../extensions/changes.ts';
import { deepActiveElement } from '../shadow.ts';

type OpenDocument = { file: TabFile; book: DocumentBook };

// The tab each workbook last showed on this page, shown when it is opened with none given: the
// person's place, per page by nature.
const lastShown = new Map<string, string>();

// Shared by every editor on the page: the loaded module, the same for all.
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

/** The editor's page for its session's workbook, at the tab `id` (none: the one last shown). */
export function FilePage({ id }: { id?: string | undefined }) {
  const navigate = useNavigate();
  const editor = useEditorInstance();
  const session = useSession();
  const book = session.id;
  const [undo] = useState<WorkbookUndo>(() => new Map());
  const [opened, setOpened] = useState<TabFile>();
  const [handles, setHandles] = useState<{
    document: OpenDocument | undefined;
    grids: SheetBook | undefined;
  }>({ document: undefined, grids: undefined });
  const [error, setError] = useState<string>();
  const showingSheet = useRef(false);
  const active = useRef<OpenDocument | undefined>(undefined);
  const grids = useRef<SheetBook | undefined>(undefined);
  const flushBeforeOpenRef = useRef<(() => void) | undefined>(undefined);
  const [docs, setDocs] = useState<TabFile[]>([]);
  useEffect(() => {
    // Another workbook starts without Focus or Full Screen (DOCS-BOOK-004).
    setFocusView(false, editor);
    // Download the editor chrome shell in parallel with opening the tab.
    void loadDocumentScreen();
    // The workbook's changes, for the host and extensions (`on('change')`).
    const stopChanges = session.on('change', ({ change, own }) => tellChange(editor, change, own));
    // The page is hidden or closing: own changes are committed and what is accepted folded.
    const checkpoint = () => {
      active.current?.book.checkpoint();
      if (grids.current) grids.current.checkpoint();
      else void session.flush().catch(() => undefined);
    };
    const hide = () => {
      if (document.visibilityState === 'hidden') checkpoint();
    };
    const flushIfWaiting = () => {
      if (session.waiting) void session.flush().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', checkpoint);
    window.addEventListener('blur', flushIfWaiting);
    return () => {
      stopChanges();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', checkpoint);
      window.removeEventListener('blur', flushIfWaiting);
      void active.current?.book.close().catch(() => undefined);
      active.current = undefined;
      void grids.current?.close().catch(() => undefined);
      grids.current = undefined;
    };
  }, [editor, session]);
  // Deleted in another page or by another person: Home is shown (DOCS-BOOK-003).
  useEffect(() => {
    let live = true;
    const { backend } = session;
    const stop = backend.watch?.(() => {
      void backend.list().then(
        (all) => {
          if (live && !all.some((w) => w.id === book)) navigate({ page: 'workspace' });
        },
        () => undefined,
      );
    });
    return () => {
      live = false;
      stop?.();
    };
  }, [session, book, navigate]);
  useEffect(() => {
    let live = true;
    let refreshId = 0;
    let recovered = false;
    let retried = false;
    const openingFocus = deepActiveElement();
    flushBeforeOpenRef.current?.();
    void grids.current?.flush().catch(() => undefined);
    async function reload(initial: boolean) {
      const token = ++refreshId;
      const { lastTab } = await workbookTimes(session);
      if (!live || token !== refreshId) return;
      const files = tabFiles(session);
      const file = files.find((d) => d.id === id && !d.hidden);
      if (!file) {
        // The tab last shown here, else the one the backend kept as last shown (DOCS-BOOK-002).
        const last = [lastShown.get(book), lastTab]
          .map((tab) => files.find((d) => d.id === tab && !d.hidden))
          .find((d) => d !== undefined);
        const next = id
          ? (!initial || files.some((d) => d.id === id)) &&
            ((showingSheet.current && files.find((d) => d.sheet && !d.hidden)) ||
              files.find((d) => !d.hidden))
          : (last ?? files.find((d) => !d.hidden));
        navigate(next ? { page: 'doc', book, id: next.id } : { page: 'workspace' });
        return;
      }
      // Opened, or another tab shown: the backend is told after paint.
      const shown = initial || lastShown.get(book) !== file.id;
      lastShown.set(book, file.id);
      const hasSheets = files.some((d) => d.sheet);
      const isSheet = !!file.sheet;
      const isCanvas = canvasKind(file.kind);
      const isSlides = file.kind === 'slides';
      const isDoc = !isSheet && !isCanvas && !isSlides;
      const screenReady = loadDocumentScreen();
      // Only load SheetChunk and the grids when the active tab is a sheet; other tab kinds
      // open the grids when they need them.
      const sheetReady = isSheet ? loadSheetChunk() : undefined;
      const canvasReady = isCanvas ? loadCanvasChunk() : isSlides ? loadSlidesChunk() : undefined;
      const docReady = isDoc ? loadDocChunk() : undefined;
      if (isSheet && !grids.current) {
        const sheetChunk = await sheetReady;
        const loaded = sheetChunk && (await sheetChunk.SheetBook.open(session));
        if (!live || grids.current) {
          void loaded?.close().catch(() => undefined);
          if (!live) return;
        } else grids.current = loaded;
        if (token !== refreshId) return;
      } else if (sheetReady) {
        await sheetReady;
        if (!live || token !== refreshId) return;
      }
      if (!recovered) {
        recovered = true;
        // Before a tab opens: a kept change to it is then in the content it opens from.
        await session.recover().catch(() => undefined);
        if (!live || token !== refreshId) return;
      }
      const openedFile = file;
      const previous = active.current;
      const replace = isDoc && previous?.file.id !== file.id;
      const docChunk = docReady ? await docReady : undefined;
      if (!live || token !== refreshId) return;
      // The document as the log has it, which the copy keeps following (CHANGE-LOG-004).
      const model =
        replace && docChunk ? await docChunk.DocumentBook.open(session, file.id) : undefined;
      if (!live || token !== refreshId) {
        void model?.close().catch(() => undefined);
        return;
      }
      if (replace && !model) {
        // Not in the log yet (a tab just added, whose change is still being committed): once
        // the session's commits settle, once more.
        if (!retried) {
          retried = true;
          await session.flush().catch(() => undefined);
          if (live && token === refreshId) await reload(false);
        }
        return;
      }
      await Promise.all([screenReady, canvasReady]);
      if (!live || token !== refreshId) {
        void model?.close().catch(() => undefined);
        return;
      }
      // Opening a document focuses its text. Keep a later keyboard move in this editor's tab list.
      const focus = deepActiveElement();
      const tabFocus =
        focus instanceof HTMLElement &&
        focus !== openingFocus &&
        focus.closest('.doc-tabs') &&
        editor.root.current?.contains(focus)
          ? focus
          : undefined;
      if (model && docChunk) {
        docChunk.resetDocumentEditor(editor, !!previous);
        active.current = { file: openedFile, book: model };
      } else if (initial && previous?.file.id === file.id) {
        active.current = { ...previous, file: openedFile };
      }
      showingSheet.current = isSheet;
      startTransition(() => {
        setHandles({
          document: active.current,
          grids: hasSheets ? grids.current : undefined,
        });
        setOpened(openedFile);
        setDocs(files);
      });
      // Marks the workbook opened at this tab, after paint, for a backend that keeps when (Home's
      // recent) and which tab (DOCS-BOOK-002).
      if (shown) {
        const bump = () => void session.backend.opened?.(book, file.id).catch(() => undefined);
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(bump);
        else setTimeout(bump, 0);
      }
      if (replace && tabFocus?.isConnected) tabFocus.focus({ preventScroll: true });
      if (replace) void previous?.book.close().catch(() => undefined);
      if (!hasSheets && grids.current) {
        const old = grids.current;
        grids.current = undefined;
        void old.close().catch(() => undefined);
      }
    }
    const fail = (e: unknown) => {
      if (live) setError(String(e));
    };
    void reload(true).catch(fail);
    // A change to the tabs, here or another copy's, shows them again.
    const stop = session.on('change', ({ change }) => {
      if (live && change.parts.some((p) => p.kind === 'book')) void reload(false).catch(fail);
    });
    return () => {
      live = false;
      stop();
    };
  }, [book, id, navigate, editor, session]);
  if (error)
    return (
      <main>
        <p role="alert">{error}</p>
        <button type="button" onClick={() => navigate({ page: 'workspace' })}>
          Back to the workspace
        </button>
      </main>
    );
  if (!opened || !screenMod) return <EditorShellSkeleton />;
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

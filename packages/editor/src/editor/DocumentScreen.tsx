import {
  lazy,
  memo,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { CanvasFrame } from '../canvas/shell/CanvasChunk.tsx';
import type { DocFrameValues, DocStatus } from '../doc/DocChunk.tsx';
import type { DocumentBook } from '../doc/DocumentBook.ts';
import { DocumentTabs } from '../doc/DocumentTabs.tsx';
import { useFocusView } from '../doc/focusView.ts';
import { usePdfOpen } from '../file/pdfState.ts';
import { useEditorHost, useNavigate, usePreferences } from '../host.tsx';
import { Collaborators } from '../presence/marks.tsx';
import { shownTabOf } from '../presence/presence.ts';
import type { SheetFrame } from '../sheet/SheetChunk.tsx';
import type { SlidesFrame } from '../slides/SlidesChunk.tsx';
import type { SheetBook } from '../sheet/SheetBook.ts';
import { EditorStoreContext as SheetStoreContext } from '../sheet/editorContext.ts';
import {
  canvasKind,
  dismissImportNote,
  type TabFile as FileRecord,
  type TabFile as StoredDocument,
} from '../workbook/files.ts';
import { getCanvasChunk, getDocChunk, getSheetChunk, getSlidesChunk } from './chunks.ts';
import type { WorkbookUndo } from './editor.tsx';
import { EditorFocus } from './editorFocus.ts';
import { type FileInfo, FileInfoContext, getFileStatus, useFileStatus } from './fileInfo.ts';
import { type RibbonEnv, RibbonEnvContext } from './ribbon/env.ts';
import { DialogHost } from './ribbon/hosts.tsx';
import { Icon } from './ribbon/Icon.tsx';
import { Tooltips } from './ribbon/Tooltips.tsx';
import { displayChord, shortcutForLabel } from './shortcuts.ts';
import { useKeymap } from '../keymap/keymap.ts';
import { Toasts } from './toast.tsx';
import '../ui/chrome.css';
import '../ui/ribbon-shared.css';
import './editor.css';
import './chrome.css';
import { iconUrl } from '../ui/assets.ts';

const LazyPdfExport = lazy(() =>
  import('../file/exportPdf.tsx').then((m) => ({ default: m.PdfExport })),
);

/** What the visible "Not saved" note's tooltip says, as Excel explains a problem. */
const NOT_SAVED_TIP =
  "Your latest changes couldn't be saved on this device. Keep this tab open: the next change, or entering the name again, tries again.";

/** How many canvas tabs of a workbook stay open while another tab shows (most recent kept). */
const KEPT_CANVASES = 4;

/**
 * The canvas tabs kept open: the shown one and those shown before it in this workbook, so going
 * back to one is instant (its session, frames and view are kept, hidden). In the order they were
 * first opened, which never changes for those kept: moving an iframe in the DOM reloads it.
 */
function useKeptCanvases(file: FileRecord, docs: FileRecord[]): FileRecord[] {
  const [kept, setKept] = useState<{ files: FileRecord[]; used: string[] }>({
    files: [],
    used: [],
  });
  let { files, used } = kept;
  const live = new Set(docs.filter((d) => canvasKind(d.kind) && !d.hidden).map((d) => d.id));
  if (canvasKind(file.kind)) live.add(file.id);
  if (files.some((f) => !live.has(f.id))) {
    files = files.filter((f) => live.has(f.id));
    used = used.filter((id) => live.has(id));
  }
  if (canvasKind(file.kind)) {
    const at = files.findIndex((f) => f.id === file.id);
    if (at === -1) files = [...files, file];
    else if (files[at] !== file) files = files.with(at, file);
    if (used.at(-1) !== file.id) used = [...used.filter((id) => id !== file.id), file.id];
    if (used.length > KEPT_CANVASES) {
      const gone = new Set(used.slice(0, used.length - KEPT_CANVASES));
      used = used.filter((id) => !gone.has(id));
      files = files.filter((f) => !gone.has(f.id));
    }
  }
  if (files !== kept.files || used !== kept.used) setKept({ files, used });
  return files;
}

const noFocus = () => undefined;
const emptySubscription = () => noFocus;
const NO_PROTECTED_SHEETS: string[] = [];

export function DocumentScreen(props: {
  undo: WorkbookUndo;
  file: StoredDocument;
  docs: FileRecord[];
  flushBeforeOpenRef: RefObject<(() => void) | undefined>;
  contentReady: boolean;
  document: { file: StoredDocument; book: DocumentBook } | undefined;
  grids: SheetBook | undefined;
}) {
  const [docFrame, publish] = useState<DocFrameValues>();
  const manageSheet = useRef<string>(undefined);
  const [publishedSheet, publishSheet] = useState<SheetFrame>();
  const pdfOpen = usePdfOpen();
  const sheetChunk = getSheetChunk();
  const host = useEditorHost();
  const canvasChunk = getCanvasChunk();
  const docChunk = getDocChunk();
  const slidesChunk = getSlidesChunk();
  // A tab command can remove a grid before its replacement view is published.
  // Keep the chrome mounted during that handoff; only draw views of live sheets.
  const ids = useSyncExternalStore(
    props.grids?.subscribe ?? emptySubscription,
    props.grids?.currentSheetIds ?? noFocus,
  );
  const sheetFrame =
    publishedSheet &&
    props.grids?.model === publishedSheet.workbook &&
    publishedSheet.sheetIds.every((id) => ids?.has(id))
      ? publishedSheet
      : undefined;
  const titleRef = useRef<HTMLInputElement>(null);
  const focus = useFocusView();
  const sheet = !!props.file.sheet;
  // A canvas tab (CANVAS-IO-001) publishes its own top bar and status bar parts.
  const canvas = canvasKind(props.file.kind);
  const [publishedCanvas, publishCanvas] = useState<CanvasFrame>();
  const keptCanvases = useKeptCanvases(props.file, props.docs);
  const canvasFrame =
    canvas && publishedCanvas?.info.id === props.file.id ? publishedCanvas : undefined;
  // A slides tab (SLIDES-TAB-001) publishes its own too.
  const slides = props.file.kind === 'slides';
  const [publishedSlides, publishSlides] = useState<SlidesFrame>();
  const slidesFrame =
    slides && publishedSlides?.info.id === props.file.id ? publishedSlides : undefined;
  const frame = slides
    ? (slidesFrame ?? docFrame ?? publishedSheet)
    : canvas
      ? (canvasFrame ?? docFrame ?? publishedSheet)
      : sheet
        ? (publishedSheet ?? docFrame)
        : (docFrame ?? publishedSheet);
  const info = canvas
    ? (canvasFrame?.info ?? frame?.info)
    : slides
      ? (slidesFrame?.info ?? frame?.info)
      : frame?.info;
  // What the top bar and the editor's focus use for a tab that publishes its own frame.
  const ownFrame = canvas ? canvasFrame : slides ? slidesFrame : undefined;
  useEffect(() => {
    if (
      manageSheet.current &&
      props.file.sheet === manageSheet.current &&
      sheetFrame?.sheet === manageSheet.current &&
      props.contentReady
    ) {
      sheetChunk?.openProtection(host);
      manageSheet.current = undefined;
    }
  }, [props.file.sheet, props.contentReady, sheetFrame, sheetChunk, host]);

  // The sheet's editor lives in a stable EditorStore so edits/selections never re-render DocumentScreen.
  const sheetStore = useRef(sheetFrame?.store);
  useLayoutEffect(() => {
    sheetStore.current = sheetFrame?.store;
  });
  const focusSheet = useCallback(() => sheetStore.current?.get().focusGrid(), []);
  const protectedKey = sheetFrame?.protectedKey ?? '';
  const protectedSheets = useMemo(
    () => (protectedKey ? protectedKey.split('\0') : NO_PROTECTED_SHEETS),
    [protectedKey],
  );
  const manageProtection = useCallback(
    (id: string) => {
      if (props.file.sheet === id) sheetChunk?.openProtection(host);
      else manageSheet.current = id;
    },
    [props.file.sheet, sheetChunk, host],
  );
  // Sync active editor kind and `sheet-active` onto this editor's root so its dialogs, popovers,
  // and per-editor accent tokens apply without expensive `:has(...)` selectors. Another editor
  // on the page keeps its own.
  const editorKind = sheet ? 'sheet' : canvas ? 'canvas' : slides ? 'slides' : 'doc';
  const { showKind } = host;
  useLayoutEffect(() => {
    showKind(editorKind);
    return () => showKind(undefined);
  }, [showKind, editorKind]);
  // The tab shown, for the presence the editor sends.
  const shownTab = shownTabOf(host);
  useLayoutEffect(() => {
    shownTab.set(props.file.id);
    return () => shownTab.set(undefined);
  }, [shownTab, props.file.id]);

  // The controls' shortcuts as the host's keymap has them: drawn again when it changes.
  const keymap = useKeymap();
  const keys = keymap.version();
  const ribbonEnv = useMemo<RibbonEnv>(
    () =>
      sheet
        ? {
            undo: () => sheetStore.current?.get().undo(),
            redo: () => sheetStore.current?.get().redo(),
            keys,
          }
        : {
            shortcutForLabel: (label: string) => shortcutForLabel(label, keymap),
            displayChord,
            wordMenus: true,
            keys,
          },
    [sheet, keymap, keys],
  );
  const sheetSearch = useMemo(
    () => (sheet && sheetFrame && sheetChunk ? <sheetChunk.SheetSearch /> : undefined),
    [sheet, sheetFrame, sheetChunk],
  );

  const inner = (
    <RibbonEnvContext value={ribbonEnv}>
      <EditorFocus
        value={
          canvas || slides
            ? (ownFrame?.focus ?? noFocus)
            : sheet
              ? sheetFrame
                ? focusSheet
                : noFocus
              : (docFrame?.commands.focusEditor ?? noFocus)
        }
      >
        <SheetStoreContext value={sheet ? (sheetFrame?.store ?? null) : null}>
          <FileInfoContext value={info}>
            <div
              className={
                'editor' +
                (sheet
                  ? ' sheet-active'
                  : canvas
                    ? ' canvas-active'
                    : slides
                      ? ' slides-active'
                      : '')
              }
              data-editor={editorKind}
              data-focus={focus || undefined}
            >
              {frame && (
                <WorkbookHeader
                  info={info ?? frame.info}
                  requestedName={ownFrame?.requestedName ?? frame.requestedName}
                  state={
                    canvas || sheet || slides
                      ? (info ?? frame.info).status === 'Saving…'
                        ? 'saving'
                        : (info ?? frame.info).status === 'Not saved'
                          ? 'failed'
                          : 'saved'
                      : (docFrame?.state ?? 'saved')
                  }
                  nameFailed={!!(ownFrame ?? frame).nameFailed}
                  focus={
                    canvas || slides
                      ? (ownFrame?.focus ?? noFocus)
                      : sheet
                        ? sheetFrame
                          ? focusSheet
                          : noFocus
                        : (docFrame?.editor.focusEditor ?? noFocus)
                  }
                  search={
                    slides
                      ? undefined
                      : canvas
                        ? canvasFrame?.session &&
                          canvasChunk && (
                            <canvasChunk.CanvasSearchBox
                              session={canvasFrame.session}
                              focus={canvasFrame.focus}
                            />
                          )
                        : sheet
                          ? sheetSearch
                          : docFrame && docChunk && <docChunk.SearchBox />
                  }
                  titleRef={titleRef}
                />
              )}
              {props.file.importNote && (
                <ImportNotice key={'notice-' + props.file.id} file={props.file} />
              )}
              {props.grids && sheetChunk && (
                <sheetChunk.SheetSession
                  session={props.grids}
                  docs={props.docs}
                  file={props.file}
                  publish={publishSheet}
                  titleRef={titleRef}
                />
              )}
              {sheet && sheetFrame && sheetChunk ? (
                <sheetChunk.SheetEditor pending={!props.contentReady} />
              ) : null}
              {canvasChunk &&
                keptCanvases.map((kept) => (
                  <canvasChunk.CanvasTab
                    key={kept.id}
                    file={kept}
                    docs={props.docs}
                    publish={publishCanvas}
                    titleRef={titleRef}
                    pending={kept.id === props.file.id && !props.contentReady}
                    active={canvas && kept.id === props.file.id}
                  />
                ))}
              {slides && slidesChunk && (
                <slidesChunk.SlidesTab
                  key={props.file.id}
                  file={props.file}
                  docs={props.docs}
                  publish={publishSlides}
                  titleRef={titleRef}
                />
              )}
              {!sheet && !canvas && !slides && docFrame && docChunk && (
                <div
                  className="x-ribbon-slot"
                  inert={!props.contentReady || docFrame.info.id !== props.file.id}
                  aria-hidden={
                    !props.contentReady || docFrame.info.id !== props.file.id || undefined
                  }
                >
                  <docChunk.DocTabRibbon
                    canUndo={docFrame.editor.canUndo}
                    canRedo={docFrame.editor.canRedo}
                  />
                </div>
              )}
              {!sheet && !canvas && !slides && props.document && docChunk && (
                <docChunk.DocumentSession
                  key={props.document.file.id}
                  {...props}
                  {...props.document}
                  publish={publish}
                  titleRef={titleRef}
                />
              )}
              {frame && (
                <div className="x-status-bar">
                  <div
                    className="model-status x-status-bar doc-status"
                    role="group"
                    aria-label={sheet || canvas || slides ? 'Workbook status' : 'Document status'}
                  >
                    <DocumentTabs
                      structureProtected={props.grids?.model.structureProtected() ?? false}
                      protectedSheets={protectedSheets}
                      manageProtection={manageProtection}
                    />
                    {slides
                      ? slidesFrame?.book &&
                        slidesChunk && (
                          <slidesChunk.SlidesStatus
                            book={slidesFrame.book}
                            view={slidesFrame.view}
                          />
                        )
                      : canvas
                        ? canvasFrame?.session &&
                          canvasChunk && (
                            <canvasChunk.CanvasStatus
                              session={canvasFrame.session}
                              focus={canvasFrame.focus}
                            />
                          )
                        : sheet
                          ? sheetFrame && sheetChunk && <sheetChunk.SheetStatus />
                          : docFrame && docChunk && <docChunk.DocTabStatus />}
                  </div>
                </div>
              )}
              {!sheet && !canvas && !slides && docFrame?.editor.error && (
                <p role="alert">{docFrame.editor.error.message}</p>
              )}
              {canvas && canvasChunk ? (
                <canvasChunk.CanvasErrorBoundary dialog editor={host}>
                  <DialogHost />
                </canvasChunk.CanvasErrorBoundary>
              ) : (
                <DialogHost />
              )}
              {pdfOpen && (
                <Suspense fallback={null}>
                  <LazyPdfExport current={props.file.id} workbook={props.grids?.model} />
                </Suspense>
              )}
              <Toasts />
              <Tooltips />
            </div>
          </FileInfoContext>
        </SheetStoreContext>
      </EditorFocus>
    </RibbonEnvContext>
  );

  if (docChunk) {
    return (
      <docChunk.SessionContexts
        session={(sheet && sheetFrame) || canvas || slides ? undefined : docFrame}
      >
        {inner}
      </docChunk.SessionContexts>
    );
  }
  return inner;
}

function ImportNotice({ file }: { file: FileRecord }) {
  const preferences = usePreferences();
  const [importNote, setImportNote] = useState(file.importNote);
  if (!importNote) return null;
  return (
    <aside className="doc-import-bar" aria-label="Import information">
      <span role="alert">{importNote}</span>
      <button
        aria-label="Dismiss import information"
        onClick={() => {
          dismissImportNote(file.id, preferences);
          setImportNote(undefined);
        }}
      >
        ×
      </button>
    </aside>
  );
}

const HeaderStatus = memo(function HeaderStatus({
  info,
  fallbackState,
}: {
  info: FileInfo;
  fallbackState: DocStatus;
}) {
  const live = useFileStatus(info.id);
  const state = live?.state ?? fallbackState;
  const text = live?.status ?? info.status;
  return (
    <span
      role="status"
      className="editor-status x-saved"
      data-state={state}
      data-tip={state === 'failed' ? NOT_SAVED_TIP : undefined}
    >
      {state === 'failed' ? <Icon icon="file:not-saved" size={16} /> : null}
      {text}
    </span>
  );
});

const WorkbookHeader = memo(function WorkbookHeader({
  info,
  requestedName,
  state,
  nameFailed,
  focus,
  titleRef,
  search,
}: {
  info: FileInfo;
  requestedName: RefObject<string>;
  state: DocStatus;
  nameFailed: boolean;
  focus: () => void;
  search: ReactNode;
  titleRef: RefObject<HTMLInputElement | null>;
}) {
  const cancelRename = useRef(false);
  const navigate = useNavigate();
  return (
    <header className="editor-header x-top-bar">
      {/* The host's way out of the workbook (`onClose`). */}
      <button
        type="button"
        className="x-home"
        onClick={() => navigate({ page: 'workspace' })}
        aria-label="Back to the workspace"
        data-tip="Back to the workspace"
      >
        <img src={iconUrl} width="24" height="24" alt="Usual Office" />
      </button>
      <input
        ref={titleRef}
        className="editor-title"
        aria-label="File name"
        defaultValue={info.bookName}
        onFocus={(e) => e.currentTarget.select()}
        onClick={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          if (cancelRename.current) {
            cancelRename.current = false;
            e.currentTarget.value = requestedName.current;
            return;
          }
          const name = e.currentTarget.value.trim();
          e.currentTarget.value = name || requestedName.current;
          const failed = getFileStatus(info.id)?.nameFailed ?? nameFailed;
          if (name !== '' && (name !== requestedName.current || failed)) {
            info.rename(name);
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const key = e.key.toLowerCase();
          if (key === 'a' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.select();
          } else if (key === 'enter' || key === 'escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelRename.current = key === 'escape';
            e.currentTarget.blur();
            focus();
          }
        }}
      />
      <HeaderStatus info={info} fallbackState={state} />
      {search}
      <Collaborators />
    </header>
  );
});

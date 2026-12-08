import { openProtection } from '../sheet/protection/ManageProtection.tsx';
import { DocumentTabs } from '../doc/DocumentTabs.tsx';
import { SheetSession, type SheetFrame } from '../sheet/SheetSession.tsx';
import type { SheetBook } from '../sheet/SheetBook.ts';
import { PdfExport } from '../file/exportPdf.tsx';
import { SheetEditor } from '../sheet/SheetEditor.tsx';
import { EditorContext as SheetContext } from '../sheet/editor.tsx';
import { Tooltips as SheetTips } from '../sheet/ribbon/Tooltips.tsx';
import { StatusBar as SheetStatus } from '../sheet/bottom/StatusBar.tsx';
import { SearchBox as SheetSearch } from '../sheet/ribbon/SearchBox.tsx';
import { CanvasTab, type CanvasFrame } from '../canvas/shell/CanvasTab.tsx';
import { CanvasErrorBoundary } from '../canvas/shell/CanvasErrorBoundary.tsx';
import { CanvasStatus } from '../canvas/shell/CanvasStatus.tsx';
import { CanvasSearchBox } from '../canvas/shell/SearchBox.tsx';
import { type Document as LocalDocument } from '@usual-office/core';
import {
  memo,
  type ReactNode,
  type RefObject,
  useMemo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useState,
  useRef,
} from 'react';
import { DocTabBody, DocTabRibbon, DocTabStatus } from '../doc/DocTab.tsx';
import { useFocusView } from '../doc/focusView.ts';
import { selectBand } from '../doc/table/commands.ts';
import { useDocView } from '../doc/docState.ts';
import { paragraphOf, withEdit } from '../doc/changes/history.ts';
import { hrefOf, navigate, useRoute } from '../route.ts';
import {
  checkpointSave,
  canvasKind,
  deleteWorkbook,
  type FileRecord,
  dismissImportNote,
  saveDocument,
  type StoredDocument,
  type HistoryEntry,
  renameWorkbook,
} from '../storage.ts';
import { currentAuthor } from './comments/author.ts';
import {
  EditorCommandContext,
  type Editor,
  type EditorCommands,
  type WorkbookUndo,
  EditorContext,
  useEditorState,
} from './editor.tsx';
import { EditorFocus } from './editorFocus.ts';
import { FileInfoContext, type FileInfo } from './fileInfo.ts';
import { DialogHost } from './ribbon/hosts.tsx';
import { Icon } from './ribbon/Icon.tsx';
import { SearchBox } from './ribbon/SearchBox.tsx';
import { Tooltips } from './ribbon/Tooltips.tsx';
import { Toasts, showToast } from './toast.tsx';
import './editor.css';
import './ribbon/ribbon.css';
import './chrome.css';
type Status = 'saved' | 'saving' | 'failed';
type SaveField = 'name' | 'content';
type ContentWrite = {
  content: string;
  history: HistoryEntry[];
  updatedAt: number;
  checkpointed: boolean;
};
/** While the page is being hidden or closed: a write that needs no read callback to start. */
function checkpoint(id: string, write: ContentWrite) {
  if (write.checkpointed) return undefined;
  const written = checkpointSave(id, write.content, write.history, write.updatedAt);
  write.checkpointed = written !== undefined;
  return written;
}

/** What the visible "Not saved" note's tooltip says, as Excel explains a problem. */
const NOT_SAVED_TIP =
  "Your latest changes couldn't be saved on this device. Keep this tab open: the next change, or entering the name again, tries again.";

type SessionProps = {
  undo: WorkbookUndo;
  file: StoredDocument;
  model: LocalDocument;
  docs: FileRecord[];
  flushBeforeOpenRef: RefObject<(() => void) | undefined>;
};

type SessionValues = { editor: Editor; commands: EditorCommands; info: FileInfo };
type FrameValues = SessionValues & {
  requestedName: RefObject<string>;
  nameFailed: boolean;
  state: Status;
};

function SessionContexts({
  session,
  children,
}: {
  session?: SessionValues | undefined;
  children: ReactNode;
}) {
  return (
    <EditorFocus value={session?.commands.focusEditor ?? noFocus}>
      <EditorCommandContext value={session?.commands ?? null}>
        <EditorContext value={session?.editor ?? null}>
          <FileInfoContext value={session?.info}>{children}</FileInfoContext>
        </EditorContext>
      </EditorCommandContext>
    </EditorFocus>
  );
}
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

export function DocumentScreen(
  props: Omit<SessionProps, 'model'> & {
    contentReady: boolean;
    document: { file: StoredDocument; model: LocalDocument } | undefined;
    grids: SheetBook | undefined;
  },
) {
  const [docFrame, publish] = useState<FrameValues>();
  const manageSheet = useRef<string>(undefined);
  const [publishedSheet, publishSheet] = useState<SheetFrame>();
  // A tab command can remove a grid before its replacement view is published.
  // Keep the chrome mounted during that handoff; only draw views of live sheets.
  const ids = useSyncExternalStore(
    props.grids?.subscribe ?? emptySubscription,
    props.grids?.currentSheetIds ?? noFocus,
  );
  const sheetFrame =
    publishedSheet &&
    props.grids?.model === publishedSheet.editor.workbook &&
    publishedSheet.editor.sheets.every((s) => ids?.has(s.id))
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
  const frame = canvas
    ? (canvasFrame ?? docFrame ?? publishedSheet)
    : sheet
      ? (publishedSheet ?? docFrame)
      : (docFrame ?? publishedSheet);
  const info = canvas ? (canvasFrame?.info ?? frame?.info) : frame?.info;
  useEffect(() => {
    if (
      manageSheet.current &&
      props.file.sheet === manageSheet.current &&
      sheetFrame?.editor.sheet === manageSheet.current &&
      props.contentReady
    ) {
      openProtection();
      manageSheet.current = undefined;
    }
  }, [props.file.sheet, props.contentReady, sheetFrame]);
  return (
    <SessionContexts session={(sheet && sheetFrame) || canvas ? undefined : docFrame}>
      <EditorFocus
        value={
          canvas
            ? (canvasFrame?.focus ?? noFocus)
            : sheet
              ? (sheetFrame?.editor.focusGrid ?? noFocus)
              : (docFrame?.commands.focusEditor ?? noFocus)
        }
      >
        <SheetContext value={sheet ? (sheetFrame?.editor ?? null) : null}>
          <FileInfoContext value={info}>
            <div
              className={'editor' + (sheet ? ' sheet-active' : canvas ? ' canvas-active' : '')}
              data-focus={focus || undefined}
            >
              {frame && (
                <WorkbookHeader
                  info={info ?? frame.info}
                  requestedName={canvasFrame?.requestedName ?? frame.requestedName}
                  state={
                    canvas || sheet
                      ? (info ?? frame.info).status === 'Saving…'
                        ? 'saving'
                        : (info ?? frame.info).status === 'Not saved'
                          ? 'failed'
                          : 'saved'
                      : (docFrame?.state ?? 'saved')
                  }
                  nameFailed={!!(canvasFrame ?? frame).nameFailed}
                  focus={
                    canvas
                      ? (canvasFrame?.focus ?? noFocus)
                      : sheet
                        ? (sheetFrame?.editor.focusGrid ?? noFocus)
                        : (docFrame?.editor.focusEditor ?? noFocus)
                  }
                  search={
                    canvas
                      ? canvasFrame && (
                          <CanvasSearchBox
                            session={canvasFrame.session}
                            focus={canvasFrame.focus}
                          />
                        )
                      : sheet
                        ? sheetFrame && <SheetSearch />
                        : docFrame && <SearchBox />
                  }
                  titleRef={titleRef}
                />
              )}
              {props.file.importNote && (
                <ImportNotice key={'notice-' + props.file.id} file={props.file} />
              )}
              {props.grids && (
                <SheetSession
                  session={props.grids}
                  docs={props.docs}
                  file={props.file}
                  publish={publishSheet}
                  titleRef={titleRef}
                />
              )}
              {sheet && sheetFrame ? <SheetEditor pending={!props.contentReady} /> : null}
              {keptCanvases.map((kept) => (
                <CanvasTab
                  key={kept.id}
                  file={kept}
                  docs={props.docs}
                  publish={publishCanvas}
                  titleRef={titleRef}
                  pending={kept.id === props.file.id && !props.contentReady}
                  active={canvas && kept.id === props.file.id}
                />
              ))}
              {!sheet && !canvas && docFrame && (
                <div
                  className="x-ribbon-slot"
                  inert={!props.contentReady || docFrame.info.id !== props.file.id}
                  aria-hidden={
                    !props.contentReady || docFrame.info.id !== props.file.id || undefined
                  }
                >
                  <DocTabRibbon
                    canUndo={docFrame.editor.canUndo}
                    canRedo={docFrame.editor.canRedo}
                  />
                </div>
              )}
              {!sheet && !canvas && props.document && (
                <DocumentSession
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
                    aria-label={sheet || canvas ? 'Workbook status' : 'Document status'}
                  >
                    <DocumentTabs
                      structureProtected={props.grids?.model.structureProtected() ?? false}
                      protectedSheets={
                        sheetFrame?.editor.sheets
                          .filter((s) => s.protection?.enabled)
                          .map((s) => s.id) ?? []
                      }
                      manageProtection={(id) => {
                        if (props.file.sheet === id) openProtection();
                        else manageSheet.current = id;
                      }}
                    />
                    {canvas
                      ? canvasFrame && (
                          <CanvasStatus session={canvasFrame.session} focus={canvasFrame.focus} />
                        )
                      : sheet
                        ? sheetFrame && <SheetStatus />
                        : docFrame && <DocTabStatus />}
                  </div>
                </div>
              )}
              {!sheet && !canvas && docFrame?.editor.error && (
                <p role="alert">{docFrame.editor.error.message}</p>
              )}
              {canvas ? (
                <CanvasErrorBoundary dialog>
                  <DialogHost />
                </CanvasErrorBoundary>
              ) : (
                <DialogHost />
              )}
              <PdfExport current={props.file.id} workbook={props.grids?.model} />
              <Toasts />
              {sheet ? <SheetTips /> : <Tooltips />}
            </div>
          </FileInfoContext>
        </SheetContext>
      </EditorFocus>
    </SessionContexts>
  );
}

const DocumentSession = memo(function DocumentSession({
  file,
  model,
  docs,
  undo,
  titleRef,
  publish,
  contentReady,
  flushBeforeOpenRef,
}: SessionProps & {
  contentReady: boolean;
  titleRef: RefObject<HTMLInputElement | null>;
  publish: (values: FrameValues) => void;
}) {
  const requestedName = useRef(file.bookName);
  // What the File menu shows of the file: its name and when it last changed.
  const [updatedAt, setUpdatedAt] = useState(file.updatedAt);
  const [fields, setFields] = useState<Record<SaveField, Status>>({
    name: 'saved',
    content: 'saved',
  });
  const storedName = docs[0]?.bookName ?? file.bookName;
  useLayoutEffect(() => {
    requestedName.current = storedName;
    if (titleRef.current) titleRef.current.value = storedName;
  }, [storedName, titleRef]);
  const unsaved = useRef<ContentWrite | undefined>(undefined);
  const pending = useRef<((closing?: boolean) => void) | undefined>(undefined);
  // The scheduled save: cancels whichever of its two triggers has not fired.
  const timer = useRef<(() => void) | undefined>(undefined);
  // A content write is in IndexedDB; edits meanwhile wait for it, then share one write.
  const writing = useRef(0);
  const flush = useCallback(
    (closing = false) => {
      timer.current?.();
      timer.current = undefined;
      const write = pending.current;
      pending.current = undefined;
      if (write) write(closing);
      // The save in progress reports its own result; this only makes sure it lands.
      else if (closing && unsaved.current)
        void checkpoint(file.id, unsaved.current)?.catch(() => undefined);
    },
    [file.id],
  );
  useLayoutEffect(() => {
    flushBeforeOpenRef.current = flush;
    const visibility = () => {
      if (document.visibilityState === 'hidden') flush(true);
    };
    const leave = () => flush(true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leave);
      flushBeforeOpenRef.current = undefined;
      // In-app navigation can read first and merge the latest workbook metadata.
      flush();
    };
  }, [flush, flushBeforeOpenRef]);

  const latest = useRef<Partial<Record<SaveField, Promise<void>>>>({});
  const statuses = Object.values(fields);
  const state = statuses.includes('failed')
    ? 'failed'
    : statuses.includes('saving')
      ? 'saving'
      : 'saved';
  const message =
    state === 'failed' ? 'Not saved' : state === 'saving' ? 'Saving…' : 'Saved to this device';

  // IndexedDB orders transactions on the documents store by the order they start.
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
    const saving = write().then(
      () => finish('saved'),
      () => finish('failed'),
    );
    latest.current[field] = saving;
  }

  const [entries, setEntries] = useState<HistoryEntry[]>(file.history ?? []);
  const history = useRef(entries);
  const [previous] = useState(() => undo.get(file.id));
  const changing = useEditorState(
    model,
    file.id,
    previous?.content === file.content ? previous.history : undefined,
    (action, at, ops) => {
      const next = withEdit(history.current, {
        at,
        action,
        paragraph: paragraphOf(ops),
        author: currentAuthor(),
      });
      history.current = next;
      setEntries(next);
      if (!pending.current) {
        delete latest.current.content;
        setFields((old) => (old.content === 'saving' ? old : { ...old, content: 'saving' }));
        pending.current = (closing) => writeContent(closing);
        if (writing.current === 0) schedule();
      }
    },
  );
  const { steps } = changing;
  useLayoutEffect(
    () => () => {
      if (steps.current.undos.length || steps.current.redos.length)
        undo.set(file.id, { content: model.toJson(), history: steps.current });
      else undo.delete(file.id);
    },
    [file.id, model, undo, steps],
  );
  /**
   * Save once this edit's frame has painted, so a crash loses at most about one write. A hidden
   * tab paints no frames, so a timer stands in for it.
   */
  function schedule() {
    if (timer.current) return;
    let frame = 0,
      after: ReturnType<typeof setTimeout> | undefined;
    const late = setTimeout(() => flush(), 100);
    frame = requestAnimationFrame(() => {
      after = setTimeout(() => flush());
    });
    timer.current = () => {
      cancelAnimationFrame(frame);
      clearTimeout(after);
      clearTimeout(late);
    };
  }
  function writeContent(closing = false, onSaved?: () => void) {
    save(
      'content',
      async () => {
        const snapshot = {
          content: model.toJson(),
          history: history.current,
          updatedAt: Date.now(),
          checkpointed: false,
        };
        unsaved.current = snapshot;
        writing.current += 1;
        try {
          await ((closing ? checkpoint(file.id, snapshot) : undefined) ??
            saveDocument(file.id, snapshot.content, snapshot.history, snapshot.updatedAt));
        } finally {
          writing.current -= 1;
          if (unsaved.current === snapshot) unsaved.current = undefined;
          // Edits made while this was being written.
          if (pending.current && writing.current === 0) schedule();
        }
      },
      onSaved,
    );
  }
  const { keyboard } = changing;
  const focusEditor = useCallback(() => keyboard.current?.(), [keyboard]);
  const mode = useDocView((v) => v.mode);
  const route = useRoute();
  const at = route.page === 'doc' && route.id === file.id ? route.at : undefined;
  const body = useDocView((v) => (at ? v.body : undefined));
  const parts = useDocView((v) => (at ? v.parts : undefined));
  const finder = useDocView((v) => (at ? v.finder : undefined));
  const openId = useDocView((v) => (at ? v.documentId : undefined));
  const visited = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!at) {
      visited.current = undefined;
      return;
    }
    if (at === visited.current || !body || !parts || openId !== file.id) return;
    const target = model.resolveAnchor(at);
    if (target) {
      visited.current = at;
      parts.go(target.range.from);
      finder?.select({ anchor: target.range.from, focus: target.range.to });
    } else {
      const grid = body.tables.get(at),
        first = grid?.cells[0];
      if (grid && first) {
        visited.current = at;
        const selection = selectBand(grid, first, 'Table');
        parts.go(selection.anchor);
        finder?.select(selection);
      }
    }
  }, [at, file.id, model, body, parts, finder, openId]);
  const editor =
    mode === 'Viewing'
      ? {
          ...changing,
          apply: ((input, options) =>
            options?.automatic === true && changing.apply(input, options)) as typeof changing.apply,
          undo: () => undefined,
          redo: () => undefined,
          canUndo: false,
          canRedo: false,
        }
      : changing;
  const apply = useRef(editor.apply);
  useLayoutEffect(() => {
    apply.current = editor.apply;
  }, [editor.apply]);
  const { setError } = editor;
  const commands = useMemo<EditorCommands>(
    () => ({
      model,
      documentId: file.id,
      focusEditor,
      setError,
      apply: (ops, options) => apply.current(ops, options),
    }),
    [model, file.id, focusEditor, setError],
  );
  function rename(name: string) {
    if (titleRef.current !== null) titleRef.current.value = name;
    requestedName.current = name;

    save('name', () => renameWorkbook(file.book, name).then(() => undefined));
  }

  const info: FileInfo = {
    id: file.id,
    history: entries,
    book: file.book,
    bookName: storedName,
    docs,
    flush: async () => {
      flush();
      await Promise.all(Object.values(latest.current));
    },
    name: docs.find((d) => d.id === file.id)?.name ?? file.name,
    createdAt: file.createdAt,
    updatedAt,
    status: message,
    rename,
    editName: () => titleRef.current?.focus(),
    remove: async () => {
      flush();
      await Promise.all(Object.values(latest.current));
      await deleteWorkbook(file.book);
      unsaved.current = undefined;
      navigate({ page: 'workspace' });
    },
    current: () => model.toJson(),
    saveNow: () => {
      if (mode === 'Viewing') return;
      titleRef.current?.blur();
      pending.current = () => writeContent(false, () => showToast('Saved'));
      flush();
    },
  };
  const session = { editor, commands, info };
  // The body and the persistent controls receive the same session before the browser paints.
  useLayoutEffect(() => {
    publish({ ...session, requestedName, nameFailed: fields.name === 'failed', state });
  });
  return (
    <SessionContexts session={session}>
      <DocTabBody pending={!contentReady} />
    </SessionContexts>
  );
});

function ImportNotice({ file }: { file: FileRecord }) {
  const [importNote, setImportNote] = useState(file.importNote);
  if (!importNote) return null;
  return (
    <aside className="doc-import-bar" aria-label="Import information">
      <span role="alert">{importNote}</span>
      <button
        aria-label="Dismiss import information"
        onClick={() => {
          void dismissImportNote(file.id).then(
            () => setImportNote(undefined),
            (error) => showToast(String(error)),
          );
        }}
      >
        ×
      </button>
    </aside>
  );
}

function WorkbookHeader({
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
  state: Status;
  nameFailed: boolean;
  focus: () => void;
  search: ReactNode;
  titleRef: RefObject<HTMLInputElement | null>;
}) {
  const cancelRename = useRef(false);
  return (
    <header className="editor-header x-top-bar">
      <a
        className="x-home"
        href={hrefOf({ page: 'workspace' })}
        aria-label="Back to the workspace"
        data-tip="Back to the workspace"
      >
        <img src="/icon.svg" width="24" height="24" alt="Usual Office" />
      </a>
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
          if (name !== '' && (name !== requestedName.current || nameFailed)) {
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
      <span
        role="status"
        className="editor-status x-saved"
        data-state={state}
        data-tip={state === 'failed' ? NOT_SAVED_TIP : undefined}
      >
        {state === 'failed' ? <Icon icon="file:not-saved" size={16} /> : null}
        {info.status}
      </span>
      {search}
    </header>
  );
}

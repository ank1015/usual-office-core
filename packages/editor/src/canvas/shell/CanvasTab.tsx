// A canvas tab of a workbook (CANVAS-IO-001): opens the canvas from the editor's session of the
// workbook into a canvas session whose changes are committed to it, follows other pages' changes,
// folds the content after paint and when the page is hidden or left (canvasBook.ts), and gives
// the workbook screen what its top bar and status bar show.
import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';

import { closeDialog } from '../../editor/ribbon/hosts.tsx';
import { type FileInfo, publishFileStatus, type SaveState } from '../../editor/fileInfo.ts';
import { showToast } from '../../editor/toast.tsx';
import { useEditorInstance, useNavigate, useOptionalEditorHost, useSession } from '../../host.tsx';
import type { TabFile } from '../../workbook/files.ts';
import { renameWorkbook } from '../../workbook/tabOps.ts';
import { useCanvasWorkbook } from '../assets/workbook.ts';
import { frameHost } from '../frames/host.ts';
import { openExport, openPrintPage } from '../io/register.tsx';
import { registerParts } from '../register.ts';
import { setIoContext } from '../io/context.ts';
import type { CanvasSession } from '../session.ts';
import { PendingMenubar } from './Menubar.tsx';
import { CanvasEditor } from './CanvasEditor.tsx';
import { CanvasErrorBoundary } from './CanvasErrorBoundary.tsx';
import { CanvasBook, type SaveStatus } from './canvasBook.ts';
import { CanvasSkeleton } from '../../ui/Skeleton.tsx';
import { useCanvasSelection } from '../presence.tsx';

/** What the workbook screen shows of the canvas tab: the top bar's and status bar's parts. */
export type CanvasFrame = {
  /** Undefined while the tab's canvas opens: the top bar and tabs show before it. */
  session: CanvasSession | undefined;
  info: FileInfo;
  requestedName: RefObject<string>;
  nameFailed: boolean;
  focus: () => void;
};

// The parts' commands, panes and runtime, before any canvas renders: registering notifies what
// shows the commands (the menubar), which must not happen while a component renders.
registerParts();

/** A closing session's settle, begun while its frames were mounted. */
// By session: each editor's canvas tab has its own.
const settling = new WeakMap<CanvasSession, Promise<void>>();

const statusText = (s: SaveState) =>
  s === 'failed' ? 'Not saved' : s === 'saving' ? 'Saving…' : 'Saved to this device';

/** The tab's open session; `keep` while a dev-only close is pending (see the open effect). */
type Opened = { book: CanvasBook; keep?: (() => void) | undefined; release: () => void };

/** Per workbook session: each tab's last mount, until its canvas is let go. A tab left while its
 * canvas opens, then shown again, opens it after the first open has closed: one canvas book
 * edits a tab at a time, and its closing commits and folds first. */
const turns = new WeakMap<object, Map<string, Promise<void>>>();
function turnsOf(workbook: object): Map<string, Promise<void>> {
  let map = turns.get(workbook);
  if (!map) turns.set(workbook, (map = new Map()));
  return map;
}

export const CanvasTab = memo(function CanvasTab({
  file,
  docs,
  publish,
  titleRef,
  pending,
  active = true,
}: {
  file: TabFile;
  docs: TabFile[];
  publish: (frame: CanvasFrame | undefined) => void;
  titleRef: RefObject<HTMLInputElement | null>;
  pending: boolean;
  /**
   * Whether the tab is the one shown. A canvas left for another tab of the workbook stays open,
   * hidden (React's Activity): its session, frames and view are there when it is shown again.
   */
  active?: boolean;
}) {
  // The editor's session of the workbook: the host's, which the tab never closes.
  const workbook = useSession();
  const [book, setBook] = useState<CanvasBook>();
  const session: CanvasSession | undefined = book?.session;
  const navigate = useNavigate();
  const host = useOptionalEditorHost();
  useLayoutEffect(() => {
    if (!session) return;
    session.navigate = navigate;
    session.host = host;
    // The host's mode bounds the canvas's.
    const allowed = session.modes;
    const first = allowed[0];
    if (first && !allowed.includes(session.view.mode)) session.setMode(first);
  }, [session, navigate, host]);
  const [error, setError] = useState<string>();
  const nameStatusRef = useRef<SaveStatus>('saved');
  const updatedAtRef = useRef(file.updatedAt);
  const name = docs[0]?.bookName ?? file.bookName;
  const requestedName = useRef(name);
  useLayoutEffect(() => {
    if (!active) return;
    requestedName.current = name;
    if (titleRef.current) titleRef.current.value = name;
  }, [name, titleRef, active]);

  const readState = useCallback((): SaveState => {
    const bookStatus = book?.status ?? 'saved';
    if (bookStatus === 'failed' || nameStatusRef.current === 'failed') return 'failed';
    if (bookStatus === 'saving' || nameStatusRef.current === 'saving') return 'saving';
    return 'saved';
  }, [book]);

  const syncStatus = useCallback(() => {
    const state = readState();
    publishFileStatus(file.id, {
      state,
      status: statusText(state),
      nameFailed: nameStatusRef.current === 'failed',
      updatedAt: updatedAtRef.current,
      history: [],
    });
  }, [file.id, readState]);

  useLayoutEffect(() => {
    updatedAtRef.current = file.updatedAt;
    syncStatus();
  }, [file.updatedAt, syncStatus]);

  useEffect(() => {
    if (!book) return;
    let was = book.status;
    syncStatus();
    return book.subscribe(() => {
      if (was !== 'saved' && book.status === 'saved') updatedAtRef.current = Date.now();
      was = book.status;
      syncStatus();
    });
  }, [book, syncStatus]);

  // The tab's name as it is now, for the file features' names (CANVAS-IO-003, -006).
  const tabName = useRef(file.name);
  useLayoutEffect(() => {
    tabName.current = file.name;
  }, [file.name]);

  // Open the canvas once per tab. Fast Refresh (dev) runs this effect's cleanup and then the
  // effect again when a module the tab imports is updated: the session is kept for that.
  const open = useRef<Opened>(undefined);
  useEffect(() => {
    const close = (entry: Opened) => {
      const closing = entry.book.session;
      // The frames' pending work lands first: what they settle while still mounted (below),
      // then the last commits they send as their iframes go (the text typed last); then the
      // commit and fold, and only then does the tab let go of the canvas.
      const go = () => {
        if (open.current === entry) open.current = undefined;
        void (settling.get(closing) ?? closing.settle())
          .then(() => frameHost(closing).drained())
          .catch(() => undefined)
          .then(() => entry.book.close())
          .catch(() => undefined)
          .then(entry.release);
      };
      if (!import.meta.hot) return go();
      // Dev: an effect run again at once (Fast Refresh) takes the session back.
      const timer = setTimeout(go);
      entry.keep = () => {
        clearTimeout(timer);
        entry.keep = undefined;
      };
    };
    const kept = open.current;
    if (kept?.keep) {
      kept.keep();
      // What a module run again forgot (io/context.ts's map).
      setIoContext(kept.book.session, { tabName: () => tabName.current });
      return () => close(kept);
    }
    let live = true;
    const tabTurns = turnsOf(workbook);
    const before = tabTurns.get(file.id);
    let release!: () => void;
    const mine = new Promise<void>((resolve) => (release = resolve)).then(() => {
      if (tabTurns.get(file.id) === mine) tabTurns.delete(file.id);
    });
    tabTurns.set(file.id, mine);
    void (before ?? Promise.resolve())
      .then(() => (live ? CanvasBook.open(workbook, file.id, { report: showToast }) : undefined))
      .then(
        (opened) => {
          if (!live || !opened) {
            void (opened?.close() ?? Promise.resolve()).catch(() => undefined).then(release);
            if (live) setError('This canvas could not be opened.');
            return;
          }
          open.current = { book: opened, release };
          setIoContext(opened.session, { tabName: () => tabName.current });
          setBook(opened);
          // Dev only: the open session, for driving the engine from the console like an agent.
          if (import.meta.env.DEV) Object.assign(window, { __uoCanvas: opened.session });
        },
        (e: unknown) => {
          release();
          if (live) setError(e instanceof Error ? e.message : String(e));
        },
      );
    return () => {
      live = false;
      if (open.current) close(open.current);
    };
    // Opened once per tab: later changes come through the workbook's session.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id, workbook]);

  // Leaving the tab (or hiding it): settle while the frames are still in the DOM, then save, as
  // a kept canvas is not closed. A layout effect's cleanup runs before React removes the frames'
  // iframes; the passive one above runs after.
  useLayoutEffect(() => {
    if (!book || !session || !active) return;
    return () => {
      const settled = session.settle();
      settling.set(session, settled);
      void settled
        .catch(() => undefined)
        .then(() => book.flush())
        .catch(() => undefined);
      // A dialog opened on this canvas reads its session: it goes with it.
      closeDialog(session.editor);
    };
  }, [book, session, active]);

  // Hidden or closed pages commit and fold at once; then again once the frames have sent what
  // they still hold (the text typed last), which comes down their ports after this.
  useEffect(() => {
    if (!book || !session) return;
    const save = () => {
      book.checkpoint();
      void frameHost(session)
        .settle()
        .then(() => book.checkpoint())
        .catch(() => undefined);
    };
    const hide = () => {
      if (document.visibilityState === 'hidden') save();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', save);
    window.addEventListener('beforeunload', save);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', save);
      window.removeEventListener('beforeunload', save);
    };
  }, [book, session]);

  // The workbook's other tabs: libraries (CANVAS-COMP-029) and link sources.
  useCanvasWorkbook(session, workbook, file, docs);

  const focusStage = useRef<() => void>(() => undefined);
  const focus = useCallback(() => focusStage.current(), []);
  const rename = useCallback(
    (next: string) => {
      requestedName.current = next;
      // Committed with the workbook's other changes: its status is the book's.
      try {
        renameWorkbook(workbook, next);
        nameStatusRef.current = 'saved';
      } catch {
        nameStatusRef.current = 'failed';
      }
      syncStatus();
    },
    [workbook, syncStatus],
  );
  // Before the canvas opens, the top bar's file commands act on the workbook alone.
  const info = useMemo<FileInfo>(
    () =>
      !book || !session
        ? {
            id: file.id,
            book: file.book,
            bookName: name,
            name: file.name,
            docs,
            history: [],
            createdAt: file.createdAt,
            get updatedAt() {
              return updatedAtRef.current;
            },
            get status() {
              return statusText(readState());
            },
            flush: async () => undefined,
            rename,
            editName: () => titleRef.current?.focus(),
            // Nothing of the canvas is read before it opens.
            current: () => '',
            remove: async () => {
              await workbook.backend.delete(workbook.id);
              navigate({ page: 'workspace' });
            },
            saveNow: () => titleRef.current?.blur(),
          }
        : {
            id: file.id,
            book: file.book,
            bookName: name,
            name: file.name,
            docs,
            history: [],
            createdAt: file.createdAt,
            get updatedAt() {
              return updatedAtRef.current;
            },
            get status() {
              return statusText(readState());
            },
            flush: () => book.flush(),
            rename,
            editName: () => titleRef.current?.focus(),
            canvasExport: {
              open: (format) => openExport(session, format),
              print: () => openPrintPage(session),
            },
            // A video still loading has no bytes to write: the file is then written without them.
            current: () => {
              try {
                return session.canvas.toJsonWithAssets();
              } catch {
                return session.canvas.toJson({ assetData: false });
              }
            },
            remove: async () => {
              await book.flush().catch(() => undefined);
              await workbook.backend.delete(workbook.id);
              navigate({ page: 'workspace' });
            },
            saveNow: () => {
              titleRef.current?.blur();
              void book.flush().then(
                () => showToast('Saved', session.editor),
                () => undefined,
              );
            },
          },
    [book, session, workbook, file, name, docs, titleRef, rename, readState, navigate],
  );
  useLayoutEffect(() => {
    if (!active) return;
    publish({ session, info, requestedName, nameFailed: false, focus });
  }, [publish, session, info, focus, active]);
  useLayoutEffect(() => (active ? () => publish(undefined) : undefined), [publish, active]);
  const editor = useEditorInstance();
  useCanvasSelection(session, editor, file.id, active);

  return (
    <Activity mode={active ? 'visible' : 'hidden'}>
      {error ? (
        <p role="alert" className="cv-error">
          {error}
        </p>
      ) : !session ? (
        <div className="cv-editor" aria-busy="true">
          <PendingMenubar page={file.kind === 'html'} />
          <CanvasSkeleton />
        </div>
      ) : (
        <CanvasErrorBoundary>
          <CanvasEditor session={session} file={file} pending={pending} focusRef={focusStage} />
        </CanvasErrorBoundary>
      )}
    </Activity>
  );
});

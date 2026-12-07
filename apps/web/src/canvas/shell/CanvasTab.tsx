// A canvas tab of a workbook (CANVAS-IO-001): opens the stored canvas into a session, saves it
// after paint and when the page is hidden or left, follows saves from other browser tabs, and
// gives the workbook screen what its top bar and status bar show.
import { Canvas } from '@usual-office/core/canvas';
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

import { currentAuthor } from '../../editor/comments/author.ts';
import { closeDialog } from '../../editor/ribbon/hosts.tsx';
import type { FileInfo } from '../../editor/fileInfo.ts';
import { showToast } from '../../editor/toast.tsx';
import { navigate } from '../../route.ts';
import {
  checkpointCanvas,
  deleteWorkbook,
  readCanvasAssets,
  readFile,
  renameWorkbook,
  saveCanvas,
  watchSaves,
  type FileRecord,
} from '../../storage.ts';
import { useCanvasWorkbook } from '../assets/workbook.ts';
import { frameHost } from '../frames/host.ts';
import { openExport } from '../io/register.tsx';
import { printPage } from '../io/PrintPreview.tsx';
import { registerParts } from '../register.ts';
import { setIoContext } from '../io/context.ts';
import { CanvasSession, localAuthor } from '../session.ts';
import { CanvasEditor } from './CanvasEditor.tsx';
import { CanvasErrorBoundary } from './CanvasErrorBoundary.tsx';
import type { SaveStatus } from './canvasSaver.ts';
import { CanvasSync } from './canvasSync.ts';

/** What the workbook screen shows of the canvas tab: the top bar's and status bar's parts. */
export type CanvasFrame = {
  session: CanvasSession;
  info: FileInfo;
  requestedName: RefObject<string>;
  nameFailed: boolean;
  focus: () => void;
};

// The parts' commands, panes and runtime, before any canvas renders: registering notifies what
// shows the commands (the menubar), which must not happen while a component renders.
registerParts();

/** A closing session's settle, begun while its frames were mounted. */
const settling = new WeakMap<CanvasSession, Promise<void>>();

/** The tab's open session; `keep` while a dev-only close is pending (see the open effect). */
type Opened = { session: CanvasSession; keep?: (() => void) | undefined };

async function openCanvas(id: string, content: string): Promise<Canvas> {
  const assets = await readCanvasAssets(id);
  return Canvas.fromJson(content, assets);
}

export const CanvasTab = memo(function CanvasTab({
  file,
  docs,
  publish,
  titleRef,
  pending,
  active = true,
}: {
  file: FileRecord;
  docs: FileRecord[];
  publish: (frame: CanvasFrame | undefined) => void;
  titleRef: RefObject<HTMLInputElement | null>;
  pending: boolean;
  /**
   * Whether the tab is the one shown. A canvas left for another tab of the workbook stays open,
   * hidden (React's Activity): its session, frames and view are there when it is shown again.
   */
  active?: boolean;
}) {
  const [session, setSession] = useState<CanvasSession>();
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [nameStatus, setNameStatus] = useState<SaveStatus>('saved');
  const name = docs[0]?.bookName ?? file.bookName;
  const requestedName = useRef(name);
  useLayoutEffect(() => {
    if (!active) return;
    requestedName.current = name;
    if (titleRef.current) titleRef.current.value = name;
  }, [name, titleRef, active]);

  // The save and other browser tabs' saves (canvasSync.ts): after paint, at most one write in
  // flight, flushed when hidden, left or asked, retried with a growing pause when it fails. One
  // per tab (the tab is keyed by file): state, not a memo, which Fast Refresh (dev) makes again.
  const [saver] = useState(
    () =>
      new CanvasSync(
        file.content,
        {
          save: (s) =>
            saveCanvas(file.id, s.content, s.assets, s.bytesOf, Date.now(), {
              base: s.base,
              removed: s.removed,
            }),
          checkpoint: (s) => checkpointCanvas(file.id, s.content, s.assets, s.bytesOf, Date.now()),
          read: () => readFile(file.id).then((record) => record?.content),
          open: (content) => openCanvas(file.id, content),
        },
        { status: setStatus, report: showToast },
      ),
  );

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
      const closing = entry.session;
      // The frames' pending work lands first: what they settle while still mounted (below),
      // then the last commits they send as their iframes go (the text typed last); then the
      // save, and only then does the tab let go of the session.
      const go = () => {
        if (open.current === entry) open.current = undefined;
        void (settling.get(closing) ?? closing.settle())
          .then(() => frameHost(closing).drained())
          .then(() => saver.flush())
          .catch(() => undefined)
          .finally(() => {
            saver.attach(undefined);
            closing.dispose();
          });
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
      setIoContext(kept.session, { tabName: () => tabName.current });
      return () => close(kept);
    }
    let live = true;
    void openCanvas(file.id, file.content)
      .then((canvas) => {
        if (!live) {
          canvas.free();
          return;
        }
        const opened = new CanvasSession(canvas, {
          author: localAuthor(currentAuthor()),
          changed: () => saver.changed(),
          report: showToast,
        });
        open.current = { session: opened };
        setIoContext(opened, { tabName: () => tabName.current });
        saver.attach(opened);
        setSession(opened);
        // Dev only: the open session, for driving the engine from the console like an agent.
        if (import.meta.env.DEV) Object.assign(window, { __uoCanvas: opened });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      if (open.current) close(open.current);
    };
    // Opened once per tab: later content comes through `reload`.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id, saver]);

  // Leaving the tab (or hiding it): settle while the frames are still in the DOM, then save, as
  // a kept canvas is not closed. A layout effect's cleanup runs before React removes the frames'
  // iframes; the passive one above runs after.
  useLayoutEffect(() => {
    if (!session || !active) return;
    return () => {
      const settled = session.settle();
      settling.set(session, settled);
      void settled
        .catch(() => undefined)
        .then(() => saver.flush())
        .catch(() => undefined);
      // A dialog opened on this canvas reads its session: it goes with it.
      closeDialog();
    };
  }, [session, active, saver]);

  // Hidden or closed pages save at once; then again once the frames have sent what they still
  // hold (the text typed last), which comes down their ports after this.
  useEffect(() => {
    const save = () => {
      saver.closing();
      if (session)
        void frameHost(session)
          .settle()
          .then(() => saver.closing())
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
  }, [saver, session]);

  // Saved in another browser tab: read it again, keeping this tab's unsaved edits
  // (CANVAS-IO-001, canvasSync.ts). Names, places and colours need no reload.
  useEffect(() => {
    if (!session) return;
    return watchSaves((notice) => {
      if (!notice.remote || notice.file !== file.id) return;
      // Deleted elsewhere: nothing more is saved or retried.
      if (notice.deleted) saver.stop();
      else if (notice.content) void saver.pull().catch(() => undefined);
    });
  }, [session, file.id, saver]);

  // The workbook's other tabs: libraries (CANVAS-COMP-029) and link sources.
  useCanvasWorkbook(session, file, docs);

  const stateText =
    status === 'failed' || nameStatus === 'failed'
      ? 'Not saved'
      : status === 'saving' || nameStatus === 'saving'
        ? 'Saving…'
        : 'Saved to this device';
  const focusStage = useRef<() => void>(() => undefined);
  const focus = useCallback(() => focusStage.current(), []);
  const info = useMemo<FileInfo | undefined>(
    () =>
      session && {
        id: file.id,
        book: file.book,
        bookName: name,
        name: file.name,
        docs,
        history: [],
        createdAt: file.createdAt,
        updatedAt: file.updatedAt,
        status: stateText,
        flush: () => saver.flush(),
        rename: (next) => {
          requestedName.current = next;
          setNameStatus('saving');
          void renameWorkbook(file.book, next).then(
            () => setNameStatus('saved'),
            () => setNameStatus('failed'),
          );
        },
        editName: () => titleRef.current?.focus(),
        canvasExport: {
          open: (format) => openExport(session, format),
          print: () => printPage(session),
        },
        current: () => session.canvas.toJson(),
        remove: async () => {
          await saver.flush().catch(() => undefined);
          await deleteWorkbook(file.book);
          navigate({ page: 'workspace' });
        },
        saveNow: () => {
          titleRef.current?.blur();
          void saver.flush().then(
            () => showToast('Saved'),
            () => undefined,
          );
        },
      },
    [session, file, name, docs, stateText, saver, titleRef],
  );
  const nameFailed = nameStatus === 'failed';
  useLayoutEffect(() => {
    if (!session || !info || !active) return;
    publish({ session, info, requestedName, nameFailed, focus });
  }, [publish, session, info, nameFailed, focus, active]);
  useLayoutEffect(() => (active ? () => publish(undefined) : undefined), [publish, active]);

  return (
    <Activity mode={active ? 'visible' : 'hidden'}>
      {error ? (
        <p role="alert" className="cv-error">
          {error}
        </p>
      ) : !session ? (
        <div className="cv-body" aria-busy="true" />
      ) : (
        <CanvasErrorBoundary>
          <CanvasEditor session={session} file={file} pending={pending} focusRef={focusStage} />
        </CanvasErrorBoundary>
      )}
    </Activity>
  );
});

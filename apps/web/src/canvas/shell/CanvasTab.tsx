// A canvas tab of a workbook (CANVAS-IO-001): opens the stored canvas into a session, saves it
// after paint and when the page is hidden or left, follows saves from other browser tabs, and
// gives the workbook screen what its top bar and status bar show.
import { Canvas } from '@usual-office/core/canvas';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { currentAuthor } from '../../editor/comments/author.ts';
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
import { openExport } from '../io/register.tsx';
import { printPage } from '../io/PrintPreview.tsx';
import { registerParts } from '../register.ts';
import { CanvasSession, localAuthor } from '../session.ts';
import { CanvasEditor } from './CanvasEditor.tsx';
import { CanvasSaver, type SaveStatus } from './canvasSaver.ts';

/** What the workbook screen shows of the canvas tab: the top bar's and status bar's parts. */
export type CanvasFrame = {
  session: CanvasSession;
  info: FileInfo;
  requestedName: RefObject<string>;
  nameFailed: boolean;
  focus: () => void;
};

/** A closing session's settle, begun while its frames were mounted. */
const settling = new WeakMap<CanvasSession, Promise<void>>();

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
}: {
  file: FileRecord;
  docs: FileRecord[];
  publish: (frame: CanvasFrame | undefined) => void;
  titleRef: RefObject<HTMLInputElement | null>;
  pending: boolean;
}) {
  registerParts();
  const [session, setSession] = useState<CanvasSession>();
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [nameStatus, setNameStatus] = useState<SaveStatus>('saved');
  const name = docs[0]?.bookName ?? file.bookName;
  const requestedName = useRef(name);
  useLayoutEffect(() => {
    requestedName.current = name;
    if (titleRef.current) titleRef.current.value = name;
  }, [name, titleRef]);

  // The save: after paint, at most one write in flight, flushed when hidden, left or asked;
  // retried with a growing pause when it fails (canvasSaver.ts).
  const saver = useMemo(
    () =>
      new CanvasSaver(
        (s: CanvasSession) => {
          const canvas = s.canvas;
          return {
            content: canvas.toJson({ assetData: false }),
            assets: canvas.assets().map((a) => a.id),
            bytesOf: (asset: string) => canvas.assetBytes(asset),
          };
        },
        {
          write: ({ content, assets, bytesOf }) => saveCanvas(file.id, content, assets, bytesOf),
          checkpoint: ({ content, assets, bytesOf }) =>
            checkpointCanvas(file.id, content, assets, bytesOf, Date.now()),
          status: setStatus,
          report: showToast,
        },
      ),
    [file.id],
  );

  // Open the canvas once per tab.
  useEffect(() => {
    let live = true;
    let opened: CanvasSession | undefined;
    void openCanvas(file.id, file.content)
      .then((canvas) => {
        if (!live) {
          canvas.free();
          return;
        }
        opened = new CanvasSession(canvas, {
          author: localAuthor(currentAuthor()),
          changed: () => saver.changed(),
          report: showToast,
        });
        saver.attach(opened);
        setSession(opened);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      if (opened) {
        const closing = opened;
        // The frames' pending work lands first (started while they were still mounted, below),
        // then the save, and only then does the tab let go of the session.
        void (settling.get(closing) ?? closing.settle())
          .then(() => saver.flush())
          .catch(() => undefined)
          .finally(() => {
            saver.attach(undefined);
            closing.dispose();
          });
      }
    };
    // Opened once per tab: later content comes through `reload`.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id, saver]);

  // Leaving the tab: settle while the frames are still in the DOM. A layout effect's cleanup
  // runs before React removes the frames' iframes; the passive one above runs after.
  useLayoutEffect(() => {
    if (!session) return;
    return () => {
      settling.set(session, session.settle());
    };
  }, [session]);

  // Hidden or closed pages save at once.
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') saver.closing();
    };
    const leave = () => saver.closing();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', leave);
    };
  }, [saver]);

  // Saved in another browser tab: save ours first, then read it again (CANVAS-IO-001).
  useEffect(() => {
    if (!session) return;
    let live = true;
    const stop = watchSaves((notice) => {
      if (!notice.remote || notice.file !== file.id) return;
      // Deleted elsewhere: nothing more is saved or retried.
      if (notice.deleted) {
        saver.stop();
        return;
      }
      void (async () => {
        if (saver.dirty) await saver.flush();
        const record = await readFile(file.id);
        if (!live || !record) return;
        const canvas = await openCanvas(file.id, record.content);
        if (!live) {
          canvas.free();
          return;
        }
        session.reload(canvas);
      })().catch(() => undefined);
    });
    return () => {
      live = false;
      stop();
    };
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
    if (!session || !info) return;
    publish({ session, info, requestedName, nameFailed, focus: () => focusStage.current() });
  }, [publish, session, info, nameFailed]);
  useLayoutEffect(() => () => publish(undefined), [publish]);

  if (error)
    return (
      <p role="alert" className="cv-error">
        {error}
      </p>
    );
  if (!session) return <div className="cv-body" aria-busy="true" />;
  return <CanvasEditor session={session} file={file} pending={pending} focusRef={focusStage} />;
});

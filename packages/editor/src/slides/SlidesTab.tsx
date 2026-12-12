// A slides tab of a workbook (SLIDES-TAB-001, -002): opens the deck from the editor's session of
// the workbook into a book whose gestures are committed to it, follows other pages' changes, folds the deck
// into the workbook's content, and gives the workbook screen what its top bar and status bar show.
import {
  lazy,
  memo,
  Suspense,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { type FileInfo, getFileStatus, publishFileStatus } from '../editor/fileInfo.ts';
import { showToast } from '../editor/toast.tsx';
import { useEditorHost, useNavigate, useSession } from '../host.tsx';
import type { TabFile } from '../workbook/files.ts';
import { renameWorkbook } from '../workbook/tabOps.ts';
import { downloadPowerPoint } from './newSlides.ts';
import { SlidesBook, type SaveStatus } from './slidesBook.ts';
import { PresentingContext } from './presenting.ts';
import { showView } from './views/mode.ts';

function statusText(state: SaveStatus): string {
  return state === 'failed' ? 'Not saved' : state === 'saving' ? 'Saving…' : 'Saved to this device';
}

function combinedState(bookStatus: SaveStatus, nameStatus: SaveStatus): SaveStatus {
  if (bookStatus === 'failed' || nameStatus === 'failed') return 'failed';
  if (bookStatus === 'saving' || nameStatus === 'saving') return 'saving';
  return 'saved';
}
import { slidesExports } from './export/exports.tsx';
import { SlidesEditor } from './SlidesEditor.tsx';
import { useHistoryShown } from './versions/history.ts';
import { SlidesView } from './view.ts';
import { useBuiltIn } from '../extensions/registry.ts';
import { SlidesSkeleton } from '../ui/Skeleton.tsx';

const LazySlidesVersionHistory = lazy(() =>
  import('./versions/VersionHistory.tsx').then((m) => ({ default: m.VersionHistory })),
);

function SlidesBody({
  book,
  view,
  file,
  focusRef,
}: {
  book: SlidesBook;
  view: SlidesView;
  file: { id: string; book: string; name: string; updatedAt: number };
  focusRef: RefObject<() => void>;
}) {
  const history = useHistoryShown(book);
  const versions = useBuiltIn('usual-office.version-history') && book.workbook.keepsVersions;
  if (history && versions) {
    return (
      <Suspense fallback={null}>
        <LazySlidesVersionHistory book={book} file={file} close={() => book.setHistory(false)} />
      </Suspense>
    );
  }
  return <SlidesEditor book={book} view={view} focusRef={focusRef} />;
}

/** What the workbook screen shows of the slides tab. */
export type SlidesFrame = {
  /** Undefined while the deck opens. */
  book: SlidesBook | undefined;
  view: SlidesView;
  info: FileInfo;
  requestedName: RefObject<string>;
  nameFailed: boolean;
  focus: () => void;
};

export const SlidesTab = memo(function SlidesTab({
  file,
  docs,
  publish,
  titleRef,
}: {
  file: TabFile;
  docs: TabFile[];
  publish: (frame: SlidesFrame | undefined) => void;
  titleRef: RefObject<HTMLInputElement | null>;
}) {
  const navigate = useNavigate();
  const host = useEditorHost();
  // The editor's session of the workbook: the host's, which the tab never closes.
  const workbook = useSession();
  const [book, setBook] = useState<SlidesBook>();
  const [view] = useState(() => new SlidesView());
  // The editor's route: the slide to open first, read when the deck opens.
  const route = useRef(host.route);
  useLayoutEffect(() => {
    view.setHost(host);
    route.current = host.route;
  }, [view, host]);
  useLayoutEffect(() => {
    book?.showIn(host);
    book?.setViewOnly(host.mode !== 'edit');
  }, [book, host]);
  const [error, setError] = useState<string>();
  const nameStatusRef = useRef<SaveStatus>('saved');
  const updatedAtRef = useRef(file.updatedAt);
  const name = docs[0]?.bookName ?? file.bookName;
  const requestedName = useRef(name);
  useLayoutEffect(() => {
    requestedName.current = name;
    if (titleRef.current) titleRef.current.value = name;
  }, [name, titleRef]);

  const syncStatus = useCallback(() => {
    const state = combinedState(book?.status ?? 'saved', nameStatusRef.current);
    publishFileStatus(file.id, {
      state,
      status: statusText(state),
      nameFailed: nameStatusRef.current === 'failed',
      updatedAt: updatedAtRef.current,
      history: [],
    });
  }, [book, file.id]);

  useLayoutEffect(() => {
    syncStatus();
  }, [syncStatus]);
  useEffect(() => {
    if (!book) return;
    let was = book.status;
    return book.subscribe(() => {
      if (was !== 'saved' && book.status === 'saved') updatedAtRef.current = Date.now();
      was = book.status;
      syncStatus();
    });
  }, [book, syncStatus]);

  // Open the deck once per tab; let it go when the tab goes.
  useEffect(() => {
    let live = true;
    let opened: SlidesBook | undefined;
    void SlidesBook.open(workbook, file.id).then(
      (b) => {
        if (!live || !b) {
          void b?.close().catch(() => undefined);
          if (live && !b) setError('This presentation could not be opened.');
          return;
        }
        opened = b;
        const wanted = route.current;
        const slides = b.deck.summary().slides;
        const first = slides.find((s) => s.id === wanted.slide)?.id ?? slides[0]?.id;
        if (first) view.show(first);
        setBook(b);
        // Dev only: the open deck, for driving the engine from the console like an agent.
        if (import.meta.env.DEV) Object.assign(window, { __uoSlides: b });
      },
      (e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      live = false;
      if (opened) void opened.close().catch(() => undefined);
    };
    // Opened once per tab: later changes come through the workbook's session.
  }, [file.id, workbook, view]);

  // A `SlideShow`: the show starts once the deck is open, and its end is the host's.
  const presenting = useContext(PresentingContext);
  const onEnd = useRef(presenting?.onEnd);
  useLayoutEffect(() => {
    onEnd.current = presenting?.onEnd;
  });
  const presented = presenting !== undefined;
  const from = presenting?.from;
  useEffect(() => {
    if (!book || !presented) return;
    const slides = book.deck.summary().slides;
    const first = slides.find((s) => s.id === from) ?? slides.find((s) => !s.hidden) ?? slides[0];
    if (first) view.show(first.id);
    showView(book, view, 'show');
    let showing = true;
    return view.subscribe(() => {
      const now = view.state.mode === 'show';
      if (showing && !now) onEnd.current?.();
      showing = now;
    });
  }, [book, view, presented, from]);

  // Hidden or closed pages commit and fold at once.
  useEffect(() => {
    if (!book) return;
    const hide = () => {
      if (document.visibilityState === 'hidden') book.checkpoint();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', book.checkpoint);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', book.checkpoint);
    };
  }, [book]);

  // The address follows the slide shown, without adding to the history (SLIDES-TAB-004).
  useEffect(
    () =>
      view.subscribe(() => {
        const shown = route.current;
        const slide = view.state.slide;
        if (shown.id !== file.id || !slide || shown.slide === slide) return;
        navigate({ ...shown, slide }, { replace: true });
      }),
    [view, file.id, navigate],
  );

  const focusEditor = useRef<() => void>(() => undefined);
  const focus = useCallback(() => focusEditor.current(), []);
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
  const info = useMemo<FileInfo>(
    () => ({
      id: file.id,
      book: file.book,
      bookName: name,
      name: file.name,
      docs,
      history: [],
      createdAt: file.createdAt,
      get updatedAt() {
        return getFileStatus(file.id)?.updatedAt ?? updatedAtRef.current;
      },
      get status() {
        return getFileStatus(file.id)?.status ?? statusText(book?.status ?? 'saved');
      },
      flush: () => book?.flush() ?? Promise.resolve(),
      rename,
      editName: () => titleRef.current?.focus(),
      // File › Version History (SLIDES-TAB-002): what is saved first, so the list is whole. A
      // backend that keeps no versions has none to show.
      ...(book &&
        workbook.keepsVersions && {
          versionHistory: () => void book.flush().finally(() => book.setHistory(true)),
        }),
      ...(book && {
        slidesExport: slidesExports(
          book,
          () => file.name,
          () => void downloadPowerPoint(book.deck, file.name),
        ),
      }),
      // Nothing of the deck is read before it opens.
      current: () => book?.deck.toJsonWithAssets() ?? '',
      remove: async () => {
        await book?.flush().catch(() => undefined);
        await workbook.backend.delete(workbook.id);
        navigate({ page: 'workspace' });
      },
      saveNow: () => {
        titleRef.current?.blur();
        void book?.flush().then(
          () => showToast('Saved', host),
          () => undefined,
        );
      },
    }),
    [book, workbook, file, name, docs, rename, titleRef, navigate, host],
  );
  const frame = useMemo<SlidesFrame>(
    () => ({ book, view, info, requestedName, nameFailed: false, focus }),
    [book, view, info, focus],
  );
  useLayoutEffect(() => {
    publish(frame);
  }, [publish, frame]);
  useLayoutEffect(() => () => publish(undefined), [publish]);

  if (error)
    return (
      <p role="alert" className="sl-error">
        {error}
      </p>
    );
  if (!book)
    return (
      <div className="sl-editor" aria-busy="true">
        <SlidesSkeleton />
      </div>
    );
  return <SlidesBody book={book} view={view} file={file} focusRef={focusEditor} />;
});

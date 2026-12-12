import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import {
  EditorShellSkeleton,
  googleFonts,
  hrefOf,
  localPreferences,
  WorkbookEditor,
  type EditorServices,
} from '@usual-office/editor';
import { HomeShellSkeleton } from '@usual-office/editor';
import { openWorkbook, type Session } from '@usual-office/session';
import { pageKeep } from '@usual-office/session/indexeddb';

import { deviceAuthor, keepAuthorName } from './author.ts';
import { navigate, useRoute } from './route.ts';
import type { StartOptions } from './start.tsx';

const Workspace = lazy(() =>
  import('@usual-office/editor/workspace').then((m) => ({ default: m.Workspace })),
);

const open = (book: string, id?: string) =>
  navigate({ page: 'doc', book, ...(id !== undefined && { id }) });
const href = (book: string) => hrefOf({ page: 'doc', book });
// The app offers Google Fonts; a person can still turn their download off in File > Options.
// The person's preferences (zoom, recent items, what Copy holds) are kept in this browser.
const preferences = localPreferences();
const services: EditorServices = { fonts: googleFonts(), preferences };
// Own changes made in a burst are committed together: at most this long after the first.
const BATCH = { wait: 150, max: 500 };
// Changes not yet accepted are kept by the page until they are, and recovered when it reopens.
const keep = pageKeep();

export function App(options: StartOptions) {
  const route = useRoute();
  // Opened again (a new key) when the log folded away what the copy had not followed.
  const [opened, setOpened] = useState(0);
  const { backend } = options;
  const watchUpgrade = useCallback(
    (listener: () => void) => backend.onUpgradeBlocked?.(listener) ?? (() => undefined),
    [backend],
  );
  const blocked = useSyncExternalStore(watchUpgrade, () => backend.upgradeBlocked ?? false);
  return (
    <>
      {blocked && (
        <p role="alert" className="app-alert">
          Close other Usual Office tabs and installed app windows, or reload them, to finish
          updating. This page will continue automatically.
        </p>
      )}
      {route.page === 'workspace' ? (
        <Suspense fallback={<HomeShellSkeleton />}>
          <Workspace
            backend={backend}
            author={deviceAuthor()}
            preferences={preferences}
            blocked={blocked}
            open={open}
            href={href}
          />
        </Suspense>
      ) : (
        <OpenWorkbook
          key={`${route.book}\n${opened}`}
          book={route.book}
          options={options}
          behind={() => setOpened((n) => n + 1)}
        >
          {(session) => (
            <WorkbookEditor
              session={session}
              tab={tabOf(route)}
              services={services}
              onTabChange={(address, going) => navigate({ page: 'doc', ...address }, going)}
              onOpenWorkbook={(book, address) => navigate({ page: 'doc', ...address, book })}
              onClose={() => navigate({ page: 'workspace' })}
            />
          )}
        </OpenWorkbook>
      )}
    </>
  );
}

/**
 * The workbook open while it is shown: opened from the backend (after `ready`), and closed when
 * another is shown. `behind`: the log folded away what it had not followed. One that cannot be
 * opened is none: Home is shown instead.
 */
function OpenWorkbook({
  book,
  options,
  behind,
  children,
}: {
  book: string;
  options: StartOptions;
  behind: () => void;
  children: (session: Session) => ReactNode;
}) {
  const [session, setSession] = useState<Session>();
  const told = useRef(behind);
  useLayoutEffect(() => {
    told.current = behind;
  });
  useEffect(() => {
    let live = true;
    let opened: Session | undefined;
    let stop: (() => void) | undefined;
    void (async () => {
      await options.ready;
      const next = await openWorkbook({
        backend: options.backend,
        id: book,
        author: deviceAuthor(),
        lazy: true,
        keep,
        batch: BATCH,
        ...(options.move && { move: options.move }),
      });
      if (!live) {
        void next.close();
        return;
      }
      opened = next;
      const stopStatus = next.on('status', (status) => {
        if (status === 'behind') told.current();
      });
      const stopName = keepAuthorName(next);
      stop = () => {
        stopStatus();
        stopName();
      };
      setSession(next);
    })().catch(() => {
      if (live) navigate({ page: 'workspace' }, { replace: true });
    });
    return () => {
      live = false;
      stop?.();
      setSession(undefined);
      void opened?.close().catch(() => undefined);
    };
  }, [book, options]);
  return session ? children(session) : <EditorShellSkeleton />;
}

function tabOf(route: Extract<ReturnType<typeof useRoute>, { page: 'doc' }>) {
  const { page: _page, book: _book, ...tab } = route;
  return tab;
}

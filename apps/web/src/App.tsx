import { lazy, Suspense, useSyncExternalStore } from 'react';

import { googleFonts, hrefOf, WorkbookEditor, type EditorServices } from '@usual-office/editor';
import { HomeShellSkeleton } from '@usual-office/editor';
import { isUpgradeBlocked, subscribeToUpgrade } from '@usual-office/session/indexeddb';

import { navigate, useRoute } from './route.ts';

const Workspace = lazy(() =>
  import('@usual-office/editor/workspace').then((m) => ({ default: m.Workspace })),
);

const open = (book: string, id?: string) =>
  navigate({ page: 'doc', book, ...(id !== undefined && { id }) });
const href = (book: string) => hrefOf({ page: 'doc', book });
// The app offers Google Fonts; a person can still turn their download off in File > Options.
const services: EditorServices = { fonts: googleFonts() };

export function App() {
  const route = useRoute();
  const blocked = useSyncExternalStore(subscribeToUpgrade, isUpgradeBlocked);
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
          <Workspace blocked={blocked} open={open} href={href} />
        </Suspense>
      ) : (
        // Keyed, so that a workbook owns the undo stacks for its open session.
        <WorkbookEditor
          key={route.book}
          book={route.book}
          tab={tabOf(route)}
          services={services}
          onTabChange={(address, going) => navigate({ page: 'doc', ...address }, going)}
          onOpenWorkbook={(book, address) => navigate({ page: 'doc', ...address, book })}
          onClose={() => navigate({ page: 'workspace' })}
        />
      )}
    </>
  );
}

function tabOf(route: Extract<ReturnType<typeof useRoute>, { page: 'doc' }>) {
  const { page: _page, book: _book, ...tab } = route;
  return tab;
}

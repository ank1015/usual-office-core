import { lazy, Suspense, useSyncExternalStore } from 'react';

import { useRoute } from './route.ts';
import { isUpgradeBlocked, subscribeToUpgrade } from '@usual-office/session/indexeddb';
import { EditorShellSkeleton, HomeShellSkeleton } from './ui/Skeleton.tsx';

const Workspace = lazy(() =>
  import('./workspace/Workspace.tsx').then((m) => ({ default: m.Workspace })),
);
const FilePage = lazy(() => import('./file/FilePage.tsx').then((m) => ({ default: m.FilePage })));

export function App() {
  const route = useRoute();
  const blocked = useSyncExternalStore(subscribeToUpgrade, isUpgradeBlocked);
  return (
    <>
      {blocked && (
        <p role="alert" className="error">
          Close other Usual Office tabs and installed app windows, or reload them, to finish
          updating. This page will continue automatically.
        </p>
      )}
      {route.page === 'workspace' ? (
        <Suspense fallback={<HomeShellSkeleton />}>
          <Workspace blocked={blocked} />
        </Suspense>
      ) : (
        <Suspense fallback={<EditorShellSkeleton />}>
          {/* Keyed, so that a workbook owns the undo stacks for its open session. */}
          <FilePage key={route.book} book={route.book} id={route.id} />
        </Suspense>
      )}
    </>
  );
}

import { lazy, Suspense, useSyncExternalStore } from 'react';

import { FilePage } from './file/FilePage.tsx';
import { useRoute } from './route.ts';
import { isUpgradeBlocked, subscribeToUpgrade } from './storage.ts';

const Workspace = lazy(() =>
  import('./workspace/Workspace.tsx').then((m) => ({ default: m.Workspace })),
);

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
        <Suspense fallback={null}>
          <Workspace blocked={blocked} />
        </Suspense>
      ) : (
        // Keyed, so that a workbook owns the undo stacks for its open session.
        <FilePage key={route.book} book={route.book} id={route.id} />
      )}
    </>
  );
}

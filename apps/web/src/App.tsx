import { useSyncExternalStore } from 'react';

import { FilePage } from './file/FilePage.tsx';
import { RenderView } from './render/RenderView.tsx';
import { useRoute } from './route.ts';
import { LinkPage } from './share/LinkPage.tsx';
import { isUpgradeBlocked, subscribeToUpgrade } from './storage.ts';
import { Workspace } from './workspace/Workspace.tsx';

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
        <Workspace blocked={blocked} />
      ) : route.page === 'link' ? (
        <LinkPage key={route.token} token={route.token} />
      ) : route.page === 'render' ? (
        <RenderView key={route.key} renderKey={route.key} />
      ) : (
        // Keyed, so that opening another file starts its editor afresh.
        <FilePage key={route.id} id={route.id} />
      )}
    </>
  );
}

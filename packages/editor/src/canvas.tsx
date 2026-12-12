// `@usual-office/editor/canvas`: A canvas on its own: a workbook's canvas tab with no tab bar,
// and `CanvasView`, the tab read-only as it prints.
import { lazy, Suspense, useMemo } from 'react';

import type { CanvasViewProps } from './view/CanvasView.tsx';
import { ViewRoot, ViewStatus } from './view/ViewRoot.tsx';
import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type { CanvasViewProps };

export type CanvasEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A canvas tab of a workbook, edited on its own. */
export function CanvasEditor({ tab, chrome, ...props }: CanvasEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

// What draws the tab loads when a viewer is first shown, not with the module that names it.
const CanvasViewPages = lazy(() =>
  import('./view/CanvasView.tsx').then((m) => ({ default: m.CanvasViewPages })),
);

/** A canvas tab's page as it prints, read-only: each visible frame on a page of its own. It reads the tab from the session and follows its changes; it changes nothing. */
export function CanvasView({ session, tab, label, className, ...shown }: CanvasViewProps) {
  return (
    <ViewRoot kind="canvas" session={session} tab={tab} label={label} className={className}>
      <Suspense fallback={<ViewStatus done={false} />}>
        <CanvasViewPages session={session} tab={tab} {...shown} />
      </Suspense>
    </ViewRoot>
  );
}

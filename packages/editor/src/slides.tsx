// `@usual-office/editor/slides`: A presentation on its own: a workbook's slides tab with no tab
// bar, and `SlidesView`, the tab read-only as it prints.
import { lazy, Suspense, useMemo } from 'react';

import type { SlidesViewProps } from './view/SlidesView.tsx';
import { ViewRoot, ViewStatus } from './view/ViewRoot.tsx';
import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type { SlidesViewProps };

export type SlidesEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A slides tab of a workbook, edited on its own. */
export function SlidesEditor({ tab, chrome, ...props }: SlidesEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

// What draws the tab loads when a viewer is first shown, not with the module that names it.
const SlidesViewPages = lazy(() =>
  import('./view/SlidesView.tsx').then((m) => ({ default: m.SlidesViewPages })),
);

/** A slides tab of a workbook as it prints, read-only: its slides, for previews and thumbnails. It reads the tab from the session and follows its changes; it changes nothing. */
export function SlidesView({ session, tab, label, className, ...shown }: SlidesViewProps) {
  return (
    <ViewRoot kind="slides" session={session} tab={tab} label={label} className={className}>
      <Suspense fallback={<ViewStatus done={false} />}>
        <SlidesViewPages session={session} tab={tab} {...shown} />
      </Suspense>
    </ViewRoot>
  );
}

// `@usual-office/editor/slides`: A presentation on its own: a workbook's slides tab with no tab
// bar, and `SlidesView`, the tab read-only as it prints.
import { lazy, Suspense, useMemo } from 'react';

import { PresentingContext, type Presenting } from './slides/presenting.ts';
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

export type SlideShowProps = Omit<SlidesEditorProps, 'mode' | 'chrome'> & Presenting;

/**
 * A slides tab of a workbook as a slide show: full screen where the browser lets it, from the
 * slide `from` (default: the first not hidden), moved through by clicks and keys. `onEnd` is
 * called when the person ends it (Escape, past the end page, or leaving full screen); what is
 * shown then is the host's to choose. It changes nothing in the workbook.
 */
export function SlideShow({ from, onEnd, ...props }: SlideShowProps) {
  const presenting = useMemo(() => ({ from, onEnd }), [from, onEnd]);
  return (
    <PresentingContext value={presenting}>
      <SlidesEditor
        {...props}
        mode="view"
        chrome={{ header: false, ribbon: 'none', tabBar: false, fileMenu: false, statusBar: false }}
      />
    </PresentingContext>
  );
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

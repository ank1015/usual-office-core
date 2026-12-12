// `@usual-office/editor/docs`: A document on its own: a workbook's document tab with no tab bar,
// and `DocumentView`, the tab read-only as it prints.
import { lazy, Suspense, useMemo } from 'react';

import type { DocumentViewProps } from './view/DocumentView.tsx';
import { ViewRoot, ViewStatus } from './view/ViewRoot.tsx';
import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type { DocumentViewProps };

export type DocumentEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A document tab of a workbook, edited on its own. */
export function DocumentEditor({ tab, chrome, ...props }: DocumentEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

// What draws the tab loads when a viewer is first shown, not with the module that names it.
const DocumentViewPages = lazy(() =>
  import('./view/DocumentView.tsx').then((m) => ({ default: m.DocumentViewPages })),
);

/** A document tab of a workbook as it prints, read-only: for previews, thumbnails and print. It reads the tab from the session and follows its changes; it changes nothing. */
export function DocumentView({ session, tab, label, className, ...shown }: DocumentViewProps) {
  return (
    <ViewRoot kind="doc" session={session} tab={tab} label={label} className={className}>
      <Suspense fallback={<ViewStatus done={false} />}>
        <DocumentViewPages session={session} tab={tab} {...shown} />
      </Suspense>
    </ViewRoot>
  );
}

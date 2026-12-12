// `@usual-office/editor/sheets`: A spreadsheet on its own: a workbook's sheet tab with no tab bar,
// and `SheetView`, the tab read-only as it prints.
import { lazy, Suspense, useMemo } from 'react';

import type { SheetViewProps } from './view/SheetView.tsx';
import { ViewRoot, ViewStatus } from './view/ViewRoot.tsx';
import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type { SheetViewProps };

export type SheetEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A sheet tab of a workbook, edited on its own. */
export function SheetEditor({ tab, chrome, ...props }: SheetEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

// What draws the tab loads when a viewer is first shown, not with the module that names it.
const SheetViewPages = lazy(() =>
  import('./view/SheetView.tsx').then((m) => ({ default: m.SheetViewPages })),
);

/** A sheet tab of a workbook as it prints, read-only: its printed pages, for previews and print. It reads the tab from the session and follows its changes; it changes nothing. */
export function SheetView({ session, tab, label, className, ...shown }: SheetViewProps) {
  return (
    <ViewRoot kind="sheet" session={session} tab={tab} label={label} className={className}>
      <Suspense fallback={<ViewStatus done={false} />}>
        <SheetViewPages session={session} tab={tab} {...shown} />
      </Suspense>
    </ViewRoot>
  );
}

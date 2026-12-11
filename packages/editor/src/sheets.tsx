// `@usual-office/editor/sheets`: A spreadsheet on its own: a workbook's sheet tab with no tab bar.
import { useMemo } from 'react';

import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type SheetEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A sheet tab of a workbook, edited on its own. */
export function SheetEditor({ tab, chrome, ...props }: SheetEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

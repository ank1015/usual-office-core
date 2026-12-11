// `@usual-office/editor/docs`: A document on its own: a workbook's document tab with no tab bar.
import { useMemo } from 'react';

import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type DocumentEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A document tab of a workbook, edited on its own. */
export function DocumentEditor({ tab, chrome, ...props }: DocumentEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

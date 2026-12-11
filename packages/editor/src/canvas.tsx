// `@usual-office/editor/canvas`: A canvas on its own: a workbook's canvas tab with no tab bar.
import { useMemo } from 'react';

import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type CanvasEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A canvas tab of a workbook, edited on its own. */
export function CanvasEditor({ tab, chrome, ...props }: CanvasEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

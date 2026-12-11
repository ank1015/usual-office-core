// `@usual-office/editor/slides`: A presentation on its own: a workbook's slides tab with no tab bar.
import { useMemo } from 'react';

import { WorkbookEditor, type WorkbookEditorProps } from './WorkbookEditor.tsx';

export type SlidesEditorProps = Omit<WorkbookEditorProps, 'tab'> & { tab: string };

/** A slides tab of a workbook, edited on its own. */
export function SlidesEditor({ tab, chrome, ...props }: SlidesEditorProps) {
  const address = useMemo(() => ({ id: tab }), [tab]);
  return <WorkbookEditor {...props} tab={address} chrome={{ tabBar: false, ...chrome }} />;
}

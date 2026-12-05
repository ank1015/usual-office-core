import { type Editor, useEditor } from '../editor.tsx';
import { type FileInfo, useFileInfo } from '../fileInfo.ts';
import { showChanges } from '../history/request.ts';
import { openVersionHistory } from '../versions/VersionHistory.tsx';
import { type MenuEntry, SplitButton } from './controls.tsx';
import { reportTo } from './FileMenu.tsx';

const showWorkbookChanges = () => showChanges({ scope: 'workbook' });

function changesEntries(editor: Editor, file: FileInfo | undefined): MenuEntry[] {
  return [
    {
      label: 'Show Changes',
      icon: 'review:show-changes',
      keywords: ['changes', 'activity', 'who changed', 'edits'],
      run: showWorkbookChanges,
    },
    {
      label: 'Version History',
      icon: 'review:version-history',
      disabled: file === undefined,
      run: () => {
        if (file !== undefined)
          openVersionHistory({
            fileId: file.id,
            current: file.current,
            report: (cause) => reportTo(editor, cause),
          });
      },
    },
  ];
}

export function ChangesAndHistory() {
  const editor = useEditor();
  const file = useFileInfo();
  return (
    <SplitButton
      label="Changes and History"
      icon="review:changes-history"
      text
      onClick={showWorkbookChanges}
      menu={() => changesEntries(editor, file)}
    />
  );
}

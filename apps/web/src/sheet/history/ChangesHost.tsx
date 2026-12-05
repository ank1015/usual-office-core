// Answers the request to show changes (`request.ts`: Review → Show Changes, a cell's menu) by
// opening the Changes pane, and says where the open file is for it and Version History
// (`openFile.ts`). Rendered once, in the editor.

import { useEffect, useLayoutEffect } from 'react';

import type { ServerLink } from '../../storage.ts';
import type { Sync } from '../../sync/session.ts';
import { useEditor } from '../editor.tsx';
import { useFileInfo } from '../fileInfo.ts';
import { reportTo } from '../ribbon/FileMenu.tsx';
import { closePane, openPane, usePaneId } from '../ribbon/hosts.tsx';
import { openVersionHistory } from '../versions/VersionHistory.tsx';
import { ChangesPane } from './ChangesPane.tsx';
import { setOpenFile } from './openFile.ts';
import { type ChangesFilter, useChangesRequest } from './request.ts';

export const CHANGES_PANE = 'changes';

/** The request last answered: a file opened after it does not answer it again. */
let answered = 0;

export function ChangesHost({
  fileId,
  server,
  sync,
}: {
  fileId: string;
  server: ServerLink | undefined;
  sync: Sync | undefined;
}) {
  const serverId = server?.id;
  useLayoutEffect(() => setOpenFile({ fileId, serverId, sync }), [fileId, serverId, sync]);
  const request = useChangesRequest();
  const paneId = usePaneId();
  const editor = useEditor();
  const file = useFileInfo();

  useEffect(() => {
    if (request === undefined || request.n === answered || file === undefined) return;
    answered = request.n;
    openChanges(request.filter, request.n, () =>
      openVersionHistory({
        fileId: file.id,
        current: file.current,
        report: (cause) => reportTo(editor, cause),
      }),
    );
  }, [request, file, editor]);

  // Asked to close (`closeChanges`), the pane closes.
  useEffect(() => {
    if (request === undefined && paneId === CHANGES_PANE) closePane();
  }, [request, paneId]);

  return null;
}

function openChanges(filter: ChangesFilter, n: number, versions: () => void) {
  openPane({
    id: CHANGES_PANE,
    title: 'Changes',
    // Asked again, with another filter: the pane starts afresh with it.
    render: () => <ChangesPane key={n} initial={filter} n={n} />,
    menu: () => [{ label: 'Version History', icon: 'layout:version-history', run: versions }],
  });
}
